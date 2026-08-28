import { Injectable, computed, inject, signal } from '@angular/core';
import { SupabaseService } from './supabase.service';
import { AuthService } from './auth.service';
import { DemoService } from './demo.service';
import { clearOnUserChange } from './user-scoped';
import { BlocksService } from '../friends/blocks.service';
import { RefreshGate } from '../experiences/shared/refresh-gate';

/** One notification, as the dashboard renders it. */
export interface AppNotification {
  id: string;
  body: string;
  /** Null once the experience it referred to has been deleted — which is the
   *  common case, since "this experience was deleted" is a notification. */
  experienceId: string | null;
  /** Who caused it; null for system events and (deliberately) reports. */
  actorId: string | null;
  readAt: Date | null;
  createdAt: Date;
}

interface NotificationRow {
  id: string;
  body: string;
  experience_id: string | null;
  actor_id: string | null;
  read_at: string | null;
  created_at: string;
}

/** The newest N. The Activity screen names this number when it hits it. */
export const NOTIFICATION_LIMIT = 50;

/**
 * The user's notifications (F-143).
 *
 * Rows are written only by security-definer triggers — an experience being
 * deleted, or an itinerary item you were attending being removed. There is no
 * insert policy at all, so nothing here ever creates one; this service reads,
 * marks read, and dismisses.
 *
 * Root-provided and user-scoped like the other caches: notifications are
 * per-recipient, and a signed-out or switched user must not keep the previous
 * one's list on screen.
 */
@Injectable({ providedIn: 'root' })
export class NotificationsService {
  private readonly supabase = inject(SupabaseService);
  private readonly authService = inject(AuthService);
  private readonly demo = inject(DemoService);
  private readonly blocks = inject(BlocksService);

  /** Every loaded row, blocked actors included — private, the AS-10 seam. */
  private readonly _notifications = signal<AppNotification[]>([]);

  /**
   * What the dashboard renders: loaded rows minus blocked actors. The push
   * sender applies the same rule server-side (suppressed_block); this is the
   * in-app half, possible only since actor_id exists (WP-A2). A null actor —
   * system events, reports — always passes.
   */
  readonly notifications = computed(() => {
    const blocked = this.blocks.blockedIds();
    if (blocked.size === 0) {
      return this._notifications();
    }
    return this._notifications().filter((n) => !n.actorId || !blocked.has(n.actorId));
  });

  private readonly _loadFailed = signal(false);
  /** Lets the UI tell "nothing to show" apart from "couldn't ask" — the F-033 class. */
  readonly loadFailed = this._loadFailed.asReadonly();

  readonly unreadCount = computed(() => this.notifications().filter((n) => n.readAt === null).length);

  /**
   * Gated like every other dataset (F-113's pattern, arriving late here):
   * this service used to load once per session, so a notification landing
   * mid-session showed nowhere until a full reload — invisible until push
   * gave notifications a second surface that WOULD update (WP-A2), at which
   * point the lock screen would out-date the open app.
   */
  private readonly refreshGate = new RefreshGate(() => void this.load());

  constructor() {
    void this.load();
    clearOnUserChange(() => {
      this._notifications.set([]);
      this._loadFailed.set(false);
      void this.load();
    });
  }

  /** Called on dashboard entry. Gated, so navigation is not a fetch storm. */
  refresh(): void {
    this.refreshGate.run();
  }

  async load(): Promise<void> {
    if (!this.authService.userId()) {
      this._notifications.set([]);
      return;
    }

    const { data, error } = await this.supabase.client
      .from('notifications')
      .select('id, body, experience_id, actor_id, read_at, created_at')
      .order('created_at', { ascending: false })
      // Capped, because this used to fetch EVERY notification the account had
      // ever received and Activity is where that history piles up. The screen
      // says when it is showing a capped list rather than stopping silently at
      // fifty, which would read as "that is everything".
      .limit(NOTIFICATION_LIMIT);

    if (error || !data) {
      this._loadFailed.set(true);
      return;
    }

    this._loadFailed.set(false);
    this._notifications.set(data.map((row: NotificationRow) => this.toNotification(row)));
    this.refreshGate.markLoaded();
  }

  private toNotification(row: NotificationRow): AppNotification {
    return {
      id: row.id,
      body: row.body,
      experienceId: row.experience_id,
      actorId: row.actor_id,
      readAt: row.read_at ? new Date(row.read_at) : null,
      createdAt: new Date(row.created_at),
    };
  }

  /**
   * Marks one read. `read_at` is the only column the client holds an update
   * grant for, so naming any other here would fail at the privilege layer
   * rather than silently succeed (F-054).
   */
  async markRead(id: string): Promise<void> {
    const target = this._notifications().find((n) => n.id === id);
    if (!target || target.readAt !== null) {
      return;
    }

    const readAt = new Date();
    // Optimistic: this is a cosmetic state change, and reverting it on failure
    // would be a more confusing outcome than a bold row that quietly settles
    // on the next load.
    this.patch(id, { readAt });

    // Demo mode: read state lives in this tab only. Opening a notification is
    // not something to refuse — it is reading — so the write is simply not
    // sent, and the next visitor's demo starts with the same unread rows.
    if (this.demo.isDemo()) {
      return;
    }

    const { error } = await this.supabase.client
      .from('notifications')
      .update({ read_at: readAt.toISOString() })
      .eq('id', id);

    if (error) {
      this.patch(id, { readAt: null });
    }
  }

  async markAllRead(): Promise<void> {
    await Promise.all(this._notifications().filter((n) => n.readAt === null).map((n) => this.markRead(n.id)));
  }

  /**
   * Dismisses one, permanently. Deleting rather than hiding: there is no
   * second life for a dismissed notification and nothing reports on them.
   *
   * Removed from the list only after the delete lands. A zero-row delete and a
   * successful one are both 204, but here they mean the same thing — the row
   * is not there — so the read-back the write paths elsewhere need is not
   * needed; an *error*, though, means it is still present and hiding it would
   * be a lie.
   */
  async dismiss(id: string): Promise<boolean> {
    // Demo mode: same as markRead — this tab only, nothing sent.
    if (this.demo.isDemo()) {
      this._notifications.update((list) => list.filter((n) => n.id !== id));
      return true;
    }
    const { error } = await this.supabase.client.from('notifications').delete().eq('id', id);
    if (error) {
      return false;
    }

    this._notifications.update((list) => list.filter((n) => n.id !== id));
    return true;
  }

  private patch(id: string, changes: Partial<AppNotification>): void {
    this._notifications.update((list) => list.map((n) => (n.id === id ? { ...n, ...changes } : n)));
  }
}
