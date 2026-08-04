import { Injectable, OnDestroy, inject, signal } from '@angular/core';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { AuthService } from '../core/auth.service';
import { SupabaseService } from '../core/supabase.service';
import { ChatMessage } from '../dashboard/experience';
import { ExperienceContext } from './experience-context';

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

  private get experience() {
    return this.context.experience;
  }

  private resolveAuthorOrNull(authorId: string | null) {
    return this.context.resolveAuthorOrNull(authorId);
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

  readonly messages = signal<ChatMessage[]>([]);
  readonly chatError = signal<string | null>(null);
  private chatChannel: RealtimeChannel | null = null;

  private async loadChatMessages(): Promise<void> {
    if (!this.experience) {
      return;
    }

    const { data, error } = await this.supabase.client
      .from('chat_messages')
      .select('id, body, author_id, created_at, itinerary_item_id, itinerary_item_deleted_by, itinerary_item_deleted_at')
      .eq('experience_id', this.experience.id)
      .order('created_at', { ascending: true });

    if (error || !data) {
      this.chatError.set("Couldn't load the conversation. Reload to try again.");
      return;
    }

    this.chatError.set(null);

    const fetched: ChatMessage[] = data.map((row) => ({
      id: row.id,
      author: this.resolveAuthorOrNull(row.author_id),
      text: row.body,
      createdAt: new Date(row.created_at),
      itineraryItemId: row.itinerary_item_id,
      itineraryItemDeletedBy: this.resolveAuthorOrNull(row.itinerary_item_deleted_by),
      itineraryItemDeletedAt: row.itinerary_item_deleted_at ? new Date(row.itinerary_item_deleted_at) : null,
    }));

    // Merge, don't overwrite: anything the realtime channel delivered while
    // this fetch was in flight is newer than the snapshot and would be thrown
    // away by a plain .set(). Fetched rows win on id collision since they carry
    // resolved deletion metadata the realtime payload may predate.
    this.messages.update((existing) => {
      const byId = new Map(existing.map((message) => [message.id, message]));
      for (const message of fetched) {
        byId.set(message.id, message);
      }
      return [...byId.values()].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    });
  }

  private subscribeToChatMessages(): void {
    if (!this.experience) {
      return;
    }

    interface ChatMessageRow {
      id: string;
      body: string;
      author_id: string | null;
      created_at: string;
      itinerary_item_id: string | null;
      itinerary_item_deleted_by: string | null;
      itinerary_item_deleted_at: string | null;
    };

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
          this.messages.update((messages) =>
            messages.some((m) => m.id === row.id)
              ? messages
              : [
                  ...messages,
                  {
                    id: row.id,
                    author: this.resolveAuthorOrNull(row.author_id),
                    text: row.body,
                    createdAt: new Date(row.created_at),
                    itineraryItemId: row.itinerary_item_id,
                    itineraryItemDeletedBy: this.resolveAuthorOrNull(row.itinerary_item_deleted_by),
                    itineraryItemDeletedAt: row.itinerary_item_deleted_at ? new Date(row.itinerary_item_deleted_at) : null,
                  },
                ],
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
          this.messages.update((messages) =>
            messages.map((m) =>
              m.id === row.id
                ? {
                    ...m,
                    itineraryItemDeletedBy: this.resolveAuthorOrNull(row.itinerary_item_deleted_by),
                    itineraryItemDeletedAt: row.itinerary_item_deleted_at ? new Date(row.itinerary_item_deleted_at) : null,
                  }
                : m,
            ),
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
      this.chatError.set("Couldn't send your message. Try again.");
      return false;
    }

    return true;
  }

}
