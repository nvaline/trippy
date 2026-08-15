import { Injectable, OnDestroy, computed, inject, signal } from '@angular/core';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { AuthService } from '../core/auth.service';
import { SupabaseService } from '../core/supabase.service';
import { ChatMessage } from '../dashboard/experience';
import { ExperienceContext } from './experience-context';
import { fetchPage } from './page-query';
import { describeWriteError } from '../core/supabase-error';
import { BlocksService } from '../friends/blocks.service';

interface ChatMessageRow {
  id: string;
  // Nullable since F-146 — a tombstone has no body. Deliberately not blanked to
  // '' server-side: the generated types make this `string | null`, so every
  // render site became a compile error rather than an empty bubble.
  body: string | null;
  author_id: string | null;
  created_at: string;
  deleted_at: string | null;
  deleted_by: string | null;
  itinerary_item_id: string | null;
  itinerary_item_deleted_by: string | null;
  itinerary_item_deleted_at: string | null;
}

/**
 * The one ordering both the fetch and the realtime channel must agree on.
 *
 * Ties break on `id` so the result is *stable*: `createdAt` is a JS `Date`,
 * which is millisecond-precision, while Postgres stores microseconds — so two
 * messages can collide here that the server considers ordered. Without a
 * tiebreak those two would be free to swap between renders, which is a worse
 * bug than the one F-117 reported. The client is then self-consistent, and the
 * residual disagreement with the server is sub-millisecond, i.e. invisible to
 * anyone reading two messages posted in the same millisecond.
 */
function byCreatedAt(a: ChatMessage, b: ChatMessage): number {
  return a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id);
}

/**
 * The experience's running chat thread, and the only realtime subscription in
 * the app — which is why this is the one store on the page that needs an
 * ngOnDestroy.
 *
 * Provided at ExperienceDetailComponent level rather than on the chat tab, so
 * the channel stays joined while you're looking at another tab. Providing it on
 * the tab would tear the subscription down and re-fetch history on every tab
 * switch.
 */
@Injectable()
export class ExperienceChatStore implements OnDestroy {
  private readonly supabase = inject(SupabaseService);
  private readonly authService = inject(AuthService);
  private readonly context = inject(ExperienceContext);
  private readonly blocks = inject(BlocksService);

  private get experience() {
    return this.context.experience;
  }

  constructor() {
    if (this.experience) {
      // Subscribe before fetching, not after: a message inserted between the
      // select executing on the server and the channel finishing its join
      // would otherwise be in neither the snapshot nor the stream, and simply
      // never appear. loadChatMessages merges rather than overwrites, so an
      // insert delivered while the fetch is still in flight survives too.
      this.subscribeToChatMessages();
      this.loadChatMessages();
    }
  }

  ngOnDestroy(): void {
    if (this.chatChannel) {
      // removeChannel, not unsubscribe: unsubscribe alone leaves the join push,
      // push buffer and bindings alive on a channel nothing observes anymore.
      void this.supabase.client.removeChannel(this.chatChannel);
      this.chatChannel = null;
    }
  }

  /**
   * Every loaded message, blocked authors included. Private so the block
   * filter below is the only way out — a template reading the raw signal
   * would quietly unhide what blocking exists to hide.
   */
  private readonly allMessages = signal<ChatMessage[]>([]);

  /**
   * What the thread renders: the loaded messages minus blocked authors
   * (AS-10). A computed rather than filtered-at-map so a block landing
   * mid-session removes their messages from an open thread instantly — and
   * so realtime arrivals from a blocked author are filtered by the same line
   * that filters fetches. System messages (`author: null`) always pass:
   * "the event was deleted" is the trip speaking, not a person.
   */
  readonly messages = computed(() => {
    const blocked = this.blocks.blockedIds();
    if (blocked.size === 0) {
      return this.allMessages();
    }
    return this.allMessages().filter((message) => !message.authorId || !blocked.has(message.authorId));
  });

  readonly chatError = signal<string | null>(null);

  /** Whether messages older than the oldest currently loaded exist (F-163). */
  readonly hasOlder = signal(false);
  /** True while a "load earlier" fetch is in flight, to bar a double-load. */
  readonly loadingOlder = signal(false);

  /**
   * The raw DB `created_at` of the oldest loaded message — the cursor for
   * paging further back. Kept as the string Postgres returned rather than
   * derived from a `ChatMessage.createdAt` Date, whose millisecond precision
   * would skip or double-count a row against Postgres's microseconds.
   */
  private oldestCreatedAt: string | null = null;

  private chatChannel: RealtimeChannel | null = null;

  private readonly CHAT_SELECT =
    'id, body, author_id, created_at, deleted_at, deleted_by, itinerary_item_id, itinerary_item_deleted_by, itinerary_item_deleted_at';

  /**
   * Loads the newest page of the conversation. Runs on construction and again
   * on every reconnect (F-111's backfill).
   *
   * The older-boundary state (`hasOlder`, `oldestCreatedAt`) is set only on the
   * *first* successful load — detected by an empty message list beforehand. A
   * reconnect backfill fetches the newest window and must not touch that
   * boundary: it knows nothing about how far back the user has since paged, so
   * re-deriving `hasOlder` from a newest-only window would wrongly re-enable
   * "load earlier" after someone had already reached the top.
   *
   * The reconnect gap this leaves: if more than PAGE_SIZE messages arrive
   * during one disconnect, the backfill's newest page misses the middle until
   * a manual "load earlier". That is a long drop on a very active chat, and
   * cheaper to accept than to reconcile.
   */
  private async loadChatMessages(): Promise<void> {
    if (!this.experience) {
      return;
    }

    const wasEmpty = this.allMessages().length === 0;

    const page = await fetchPage((limit) =>
      this.supabase.client
        .from('chat_messages')
        .select(this.CHAT_SELECT)
        .eq('experience_id', this.experience!.id)
        .order('created_at', { ascending: false })
        .limit(limit),
    );

    if (!page) {
      this.chatError.set("Couldn't load the conversation. Reload to try again.");
      return;
    }

    this.chatError.set(null);
    this.mergeRows(page.rows);

    if (wasEmpty) {
      this.hasOlder.set(page.hasOlder);
      // rows are newest-first, so the last is the oldest of the window.
      this.oldestCreatedAt = page.rows.at(-1)?.created_at ?? null;
    }
  }

  /**
   * Pages further back, prepending older messages. The component compensates
   * scroll so the view holds position rather than jumping.
   */
  async loadOlderMessages(): Promise<void> {
    if (!this.experience || !this.hasOlder() || this.loadingOlder() || !this.oldestCreatedAt) {
      return;
    }

    this.loadingOlder.set(true);
    try {
      const cursor = this.oldestCreatedAt;
      const page = await fetchPage((limit) =>
        this.supabase.client
          .from('chat_messages')
          .select(this.CHAT_SELECT)
          .eq('experience_id', this.experience!.id)
          .lt('created_at', cursor)
          .order('created_at', { ascending: false })
          .limit(limit),
      );

      if (!page) {
        return;
      }

      this.mergeRows(page.rows);
      this.hasOlder.set(page.hasOlder);
      this.oldestCreatedAt = page.rows.at(-1)?.created_at ?? this.oldestCreatedAt;
    } finally {
      this.loadingOlder.set(false);
    }
  }

  private mergeRows(rows: ChatMessageRow[]): void {
    const fetched: ChatMessage[] = rows.map((row) => this.toMessage(row));

    // Merge, don't overwrite: anything the realtime channel delivered while
    // this fetch was in flight, or any older page already loaded, would be
    // thrown away by a plain .set(). Fetched rows win on id collision since
    // they carry resolved deletion metadata the realtime payload may predate.
    this.allMessages.update((existing) => {
      const byId = new Map(existing.map((message) => [message.id, message]));
      for (const message of fetched) {
        byId.set(message.id, message);
      }
      return [...byId.values()].sort(byCreatedAt);
    });
  }

  // Ids only, no resolution (F-294): this ran while the roster could still be
  // mid-refresh, and a member resolved here was frozen into the row for the
  // store's whole life — which, provided at the detail-component level, spans
  // every tab switch. The chat tab resolves at render through the context.
  private toMessage(row: ChatMessageRow): ChatMessage {
    return {
      id: row.id,
      authorId: row.author_id,
      text: row.body,
      createdAt: new Date(row.created_at),
      itineraryItemId: row.itinerary_item_id,
      itineraryItemDeletedById: row.itinerary_item_deleted_by,
      itineraryItemDeletedAt: row.itinerary_item_deleted_at ? new Date(row.itinerary_item_deleted_at) : null,
      deletedById: row.deleted_by,
      deletedAt: row.deleted_at ? new Date(row.deleted_at) : null,
    };
  }

  private subscribeToChatMessages(): void {
    if (!this.experience) {
      return;
    }

    this.chatChannel = this.supabase.client
      .channel(`chat:${this.experience.id}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'chat_messages',
          filter: `experience_id=eq.${this.experience.id}`,
        },
        (payload) => {
          const row = payload.new as ChatMessageRow;
          // This used to append without sorting, on the reasoning that "realtime
          // only ever delivers newer messages, so a plain append is correct".
          // It is not: delivery order is not commit order, and two messages
          // committing close together arrive in whichever order the channel
          // hands them over — measured **5 ms apart** (F-117). The fetch sorts
          // by created_at, so the live thread and the same thread after a reload
          // disagreed, and the one that looked wrong was the live one.
          //
          // Re-sorting on insert rather than appending. It still never lowers
          // the older boundary `hasOlder` tracks, because sorting cannot add a
          // message older than the window — only reposition one already in it.
          this.allMessages.update((messages) =>
            messages.some((m) => m.id === row.id)
              ? messages
              : [...messages, this.toMessage(row)].sort(byCreatedAt),
          );
        },
      )
      .on(
        // Fires when notify_chat_of_new_itinerary_item's tombstone trigger marks
        // a message's referenced event as deleted, so an already-open chat tab
        // (this tab or another member's) reflects it without a reload.
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'chat_messages',
          filter: `experience_id=eq.${this.experience.id}`,
        },
        (payload) => {
          const row = payload.new as ChatMessageRow;
          // Re-map the whole row rather than picking fields. This handler used
          // to copy only the two itinerary-tombstone columns, which was correct
          // when a trigger was the only thing that ever updated a chat message
          // — and became a silent bug the moment deletion landed (F-146): the
          // delete arrived over this exact channel and was dropped on the
          // floor, so every OTHER open tab kept showing the text until reload.
          // The failure is invisible to the person deleting, which is what
          // makes it worth stating here.
          this.allMessages.update((messages) =>
            messages.map((m) => (m.id === row.id ? this.toMessage(row) : m)),
          );
        },
      )
      .subscribe((status) => {
        // Backfill on every join, not just the first. A dropped socket — a
        // laptop lid, a wifi handoff, a phone waking up — delivers nothing that
        // arrived while it was down, and the channel comes back reporting
        // `joined` with no error, so neither the user nor the store can tell
        // the transcript has a hole in it (F-111). loadChatMessages merges by
        // id, so this is a no-op on the first join and the repair on the rest.
        //
        // F-008 fixed the same class of gap on the initial-fetch path; this is
        // the reconnect path that fix didn't reach.
        if (status === 'SUBSCRIBED') {
          void this.loadChatMessages();
        }
      });
  }

  async sendMessage(text: string): Promise<boolean> {
    const trimmed = text.trim();
    const userId = this.authService.userId();
    if (!trimmed || !this.experience || !userId) {
      return false;
    }

    this.chatError.set(null);
    const { error } = await this.supabase.client
      .from('chat_messages')
      .insert({ experience_id: this.experience.id, author_id: userId, body: trimmed });

    if (error) {
      // Through describeWriteError (F-155): a message over the length cap, a
      // deleted experience, or an expired session each get their specific
      // explanation instead of a "Try again" that cannot work.
      this.chatError.set(describeWriteError(error, "Couldn't send your message. Try again."));
      return false;
    }

    return true;
  }

  /**
   * Deletes a message (F-146). Soft: the row survives as a tombstone, its body
   * moves to an archive, and the thread renders "Message deleted".
   *
   * Through an RPC because there is no UPDATE or DELETE policy on the table at
   * all — `delete_chat_message` is the only write path, and it owns the archive
   * insert and the blanking as one operation. It authorises the author *or* the
   * trip's creator, so this is also what the organiser uses on a reported
   * message (F-271).
   *
   * No optimistic update: the realtime UPDATE this triggers comes back through
   * the same channel every other member is on, so the local thread is updated
   * by the same path as theirs. One code path, one behaviour to get right.
   */
  async deleteMessage(messageId: string): Promise<boolean> {
    this.chatError.set(null);
    const { error } = await this.supabase.client.rpc('delete_chat_message', {
      p_message_id: messageId,
    });

    if (error) {
      // The server refuses with one message for every reason — not yours, not a
      // member any more, already deleted, a system message — deliberately, so
      // it reveals nothing. The likeliest by far is that someone else got there
      // first, so say the recoverable thing.
      this.chatError.set("Couldn't delete that message. It may already be gone — try reloading.");
      return false;
    }

    return true;
  }

}
