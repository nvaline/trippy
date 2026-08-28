import { Injectable, OnDestroy, computed, inject, signal } from '@angular/core';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { AuthService } from '../../core/auth.service';
import { SupabaseService } from '../../core/supabase.service';
import { ChatMessage } from '../../dashboard/experience';
import { ExperienceContext } from '../shell/experience-context';
import { fetchPage } from '../shared/page-query';
import { describeWriteError } from '../../core/supabase-error';
import { BlocksService } from '../../friends/blocks.service';
import { ReactionEmoji } from '../../core/db-enums';
import { ReactionRow, ReactionTally, summarizeReactions } from '../photo/reaction-summary';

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
  travel_plan_id: string | null;
}

/**
 * A stored reaction, `ReactionRow`-shaped (so `summarizeReactions()` needs no
 * chat-specific variant) plus its own `id`. The id is carried because a
 * realtime DELETE payload gives only the replica identity — id, not
 * message_id — so removing the right entry means matching on it, not on
 * (message_id, emoji, user_id).
 */
interface ChatReactionRow extends ReactionRow {
  id: string;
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

  /**
   * True while the composer's message field is focused — the shared channel
   * between the chat tab and the experience shell's bottom nav (design
   * 11a/11b). Lives here rather than on a new service because this store is
   * already provided at the shell level for the realtime channel's sake, so
   * both the tab (which sets it) and the shell (which reads it to hide the
   * nav) can already inject the exact same instance.
   */
  readonly composerFocused = signal(false);

  /**
   * Reactions for every currently-loaded message, keyed by message id. Raw
   * rows only — nothing here filters by block, unlike `messages` above: a
   * blocked author's own messages are already hidden entirely, so their
   * reactions on someone else's message would be an odd thing to hide
   * separately, and the six-emoji count would silently disagree with what a
   * non-blocking member sees on the same bubble.
   */
  private readonly reactionRows = signal<Map<string, ChatReactionRow[]>>(new Map());

  /** What a bubble renders — six tallies, `mine` reflecting the signed-in user. */
  reactionsFor(messageId: string): ReactionTally[] {
    return summarizeReactions(this.reactionRows().get(messageId) ?? [], this.authService.userId());
  }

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
    'id, body, author_id, created_at, deleted_at, deleted_by, itinerary_item_id, itinerary_item_deleted_by, itinerary_item_deleted_at, travel_plan_id';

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
    void this.loadReactionsFor(page.rows.map((row) => row.id));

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
      void this.loadReactionsFor(page.rows.map((row) => row.id));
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
      travelPlanId: row.travel_plan_id,
      deletedById: row.deleted_by,
      deletedAt: row.deleted_at ? new Date(row.deleted_at) : null,
    };
  }

  /**
   * One-time bulk load for a set of messages — the initial page and each
   * "load earlier" page. Not re-run on a timer or a poll: once a message's
   * reactions are loaded, the two realtime bindings above keep them current
   * for the rest of the session, the same division of labour the message
   * list itself uses (fetch once, then trust the channel).
   */
  private async loadReactionsFor(messageIds: string[]): Promise<void> {
    if (messageIds.length === 0) {
      return;
    }

    const { data, error } = await this.supabase.client
      .from('chat_message_reactions')
      .select('id, message_id, emoji, user_id')
      .in('message_id', messageIds);

    if (error || !data) {
      // No error surface of its own, matching loadReactions() on the photo
      // side: an empty reaction row is still a usable one, and a failed read
      // here shouldn't put an error above a conversation the user came to
      // read. The realtime bindings still work even if this fetch failed.
      return;
    }

    this.reactionRows.update((byMessage) => {
      const next = new Map(byMessage);
      for (const row of data) {
        const existing = next.get(row.message_id) ?? [];
        if (existing.some((r) => r.id === row.id)) {
          continue;
        }
        next.set(row.message_id, [...existing, { id: row.id, emoji: row.emoji, user_id: row.user_id }]);
      }
      return next;
    });
  }

  /**
   * Adds the reaction, or removes it if it is already mine. Not optimistic,
   * matching sendMessage()'s own philosophy: nothing is written to local
   * state here directly — the insert/delete lands, and the realtime INSERT/
   * DELETE binding above updates this tab the same way it updates every
   * other member's, so there is exactly one code path to get right rather
   * than a local guess that must later agree with the server's answer.
   */
  /** `"messageId:emoji"` of the reaction currently being toggled, or null. */
  readonly togglingReaction = signal<string | null>(null);

  async toggleReaction(messageId: string, emoji: ReactionEmoji): Promise<void> {
    const userId = this.authService.userId();
    const key = `${messageId}:${emoji}`;
    if (!userId || this.togglingReaction() === key) {
      return;
    }

    const mine = (this.reactionRows().get(messageId) ?? []).some(
      (r) => r.emoji === emoji && r.user_id === userId,
    );

    this.togglingReaction.set(key);
    try {
      const { error } = mine
        ? await this.supabase.client
            .from('chat_message_reactions')
            .delete()
            .eq('message_id', messageId)
            .eq('user_id', userId)
            .eq('emoji', emoji)
        : await this.supabase.client
            .from('chat_message_reactions')
            .insert({ message_id: messageId, user_id: userId, emoji });

      if (error) {
        this.chatError.set(describeWriteError(error, "Couldn't save that reaction. Try again."));
      }
    } finally {
      this.togglingReaction.set(null);
    }
  }

  /**
   * Posts an existing itinerary item into chat as a card, from the composer's
   * "share an event" action. Deliberately a direct insert, not an RPC: the
   * INSERT policy on chat_messages already permits any member to link an
   * existing item (`author_id = auth.uid()`, no constraint on
   * itinerary_item_id), and the sync/tombstone triggers were written with
   * this in mind — sync_chat_with_itinerary_item()'s own WHERE clause already
   * excludes `author_id is not null` rows ("a member's own message that
   * links to the item is theirs, not ours to rewrite"), and the delete
   * tombstone trigger has no author filter at all. `body` is a placeholder
   * only, to satisfy chat_messages_body_present_unless_deleted — the card
   * renders from the resolved ItineraryItem, never from this text.
   */
  async shareItineraryItem(itemId: string, itemTitle: string): Promise<boolean> {
    const userId = this.authService.userId();
    if (!this.experience || !userId) {
      return false;
    }

    const { error } = await this.supabase.client.from('chat_messages').insert({
      experience_id: this.experience.id,
      author_id: userId,
      body: `shared "${itemTitle}" from the itinerary`,
      itinerary_item_id: itemId,
    });

    if (error) {
      this.chatError.set(describeWriteError(error, "Couldn't share that event. Try again."));
      return false;
    }

    return true;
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
      .on(
        // No `filter` here: chat_message_reactions carries no experience_id
        // of its own to filter on, only message_id. RLS already scopes what
        // this channel can be sent (the schema's own comment on the
        // chat_messages publication entry says so), so an event for a
        // message we have never loaded is simply discarded below rather
        // than fetched — cheap at this app's message volume, and avoids a
        // denormalized column that would exist only to narrow a
        // subscription hint, not a security boundary.
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'chat_message_reactions' },
        (payload) => {
          const row = payload.new as { id: string; message_id: string; emoji: string; user_id: string };
          if (!this.allMessages().some((m) => m.id === row.message_id)) {
            return;
          }
          this.reactionRows.update((byMessage) => {
            const existing = byMessage.get(row.message_id) ?? [];
            // De-duped by id: the toggle's own optimistic-free path and this
            // event both land for the person who just reacted, but only once
            // the row's real id is known does either write agree with the
            // other — matching by (emoji, user_id) would also collide with a
            // stale row from a fast unreact-then-react.
            if (existing.some((r) => r.id === row.id)) {
              return byMessage;
            }
            const next = new Map(byMessage);
            next.set(row.message_id, [...existing, { id: row.id, emoji: row.emoji, user_id: row.user_id }]);
            return next;
          });
        },
      )
      .on(
        'postgres_changes',
        { event: 'DELETE', schema: 'public', table: 'chat_message_reactions' },
        (payload) => {
          // DELETE payloads carry only the replica identity — id here, not
          // message_id — so removal has to search every message's list
          // rather than key straight in. Cheap: reactions per message are a
          // handful at most.
          const deletedId = (payload.old as { id?: string }).id;
          if (!deletedId) {
            return;
          }
          this.reactionRows.update((byMessage) => {
            let changed = false;
            const next = new Map(byMessage);
            for (const [messageId, rows] of next) {
              const filtered = rows.filter((r) => r.id !== deletedId);
              if (filtered.length !== rows.length) {
                next.set(messageId, filtered);
                changed = true;
              }
            }
            return changed ? next : byMessage;
          });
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
