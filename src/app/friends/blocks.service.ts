import { Injectable, computed, inject, signal } from '@angular/core';
import { SupabaseService } from '../core/supabase.service';
import { AuthService } from '../core/auth.service';
import { clearOnUserChange } from '../core/user-scoped';
import { RefreshGate } from '../experiences/shared/refresh-gate';
import { colorForId, initialsForName, presentableName } from '../dashboard/experience';

/** Someone the signed-in user has blocked, as the profile's Blocked list renders them. */
export interface BlockedUser {
  id: string;
  displayName: string;
  initials: string;
  color: string;
  blockedAt: Date;
}

/**
 * The signed-in user's block list (store roadmap AS-10 — Apple guideline
 * 1.2's unconditional requirement, and real product for a group with one bad
 * actor).
 *
 * What a block means is deliberately narrow, and the content stores are where
 * it takes effect: expressive content from a blocked user — chat messages,
 * photos, comments, ideas — is filtered out of view at the stores' computed
 * seams, and new interactions (friend requests, experience invites) stop
 * appearing. Functional shared state stays visible on purpose: itinerary
 * events, shopping items and above all expenses, because hiding a blocked
 * member's splits would corrupt what every other member owes. The schema
 * comment on `user_blocks` records the full tradeoff, including why this is
 * client-side filtering rather than an RLS rewrite.
 *
 * Root-provided and shaped exactly like FriendsService: one load per
 * signed-in user, a gated refresh for page entries, mutations that re-read
 * rather than patch, and a failed refresh that keeps the previous list — a
 * block list that silently emptied on a network blip would unhide everything
 * it exists to hide.
 */
@Injectable({ providedIn: 'root' })
export class BlocksService {
  private readonly supabase = inject(SupabaseService);
  private readonly authService = inject(AuthService);

  private readonly _blocked = signal<BlockedUser[]>([]);
  /** Everyone the current user has blocked, newest first — the profile list. */
  readonly blocked = this._blocked.asReadonly();

  /** The filter set the content stores consult. Derived, so one source of truth. */
  readonly blockedIds = computed<ReadonlySet<string>>(() => new Set(this._blocked().map((user) => user.id)));

  private readonly _loading = signal(false);
  readonly loading = this._loading.asReadonly();

  private readonly _loadFailed = signal(false);
  readonly loadFailed = this._loadFailed.asReadonly();

  private readonly refreshGate = new RefreshGate(() => void this.load());

  constructor() {
    void this.load();
    clearOnUserChange(() => {
      // The next user's first load is a FIRST load — quiet would show the
      // previous account's block list during the fetch (F-153's shape).
      this.everLoaded = false;
      void this.load();
    });
  }

  /** Called on page entry. Gated, so navigating back and forth is not a fetch storm. */
  refresh(): void {
    this.refreshGate.run();
  }

  isBlocked(userId: string): boolean {
    return this.blockedIds().has(userId);
  }

  /**
   * The loud/quiet contract (the expenses store's): `loading` means "fetching
   * with nothing trustworthy to show". A re-read — the profile page's gated
   * refresh, the sheet's open — keeps the list on screen instead of flipping
   * it to "Loading…"; loud only for the first load of a user, or after a
   * failed one.
   */
  private everLoaded = false;

  async load(): Promise<void> {
    const userId = this.authService.userId();
    if (!userId) {
      this._blocked.set([]);
      this._loadFailed.set(false);
      // Signed out: whoever signs in next gets a loud first load.
      this.everLoaded = false;
      return;
    }

    if (!this.everLoaded || this._loadFailed()) {
      this._loading.set(true);
    }
    try {
      // The profiles embed resolves names with no shared experience required:
      // the profiles select policy is using(true) with a column grant, which
      // is exactly what lets a Blocked list name someone who has since left
      // every trip you shared.
      const { data, error } = await this.supabase.client
        .from('user_blocks')
        .select('blocked_id, created_at, profiles!user_blocks_blocked_id_fkey ( id, display_name )')
        .order('created_at', { ascending: false });

      if (error || !data) {
        // A failed refresh keeps the previous list. Clearing it would unhide
        // every blocked user's content over a network blip — the one failure
        // direction this service must not have.
        this._loadFailed.set(true);
        return;
      }

      this._loadFailed.set(false);
      this._blocked.set(
        data
          .filter((row): row is typeof row & { profiles: NonNullable<typeof row.profiles> } => !!row.profiles)
          .map((row) => {
            const displayName = presentableName(row.profiles.display_name);
            return {
              id: row.profiles.id,
              displayName,
              initials: initialsForName(displayName),
              color: colorForId(row.profiles.id),
              blockedAt: new Date(row.created_at),
            };
          }),
      );
    } finally {
      this._loading.set(false);
      this.everLoaded = true;
      this.refreshGate.markLoaded();
    }
  }

  /**
   * Block someone. Re-reads rather than patching — the FriendsService
   * discipline. Throws the RAW Supabase error, not a prose wrapper: the
   * callers own the message policy (describeWriteError, F-287), and a
   * wrapped string would strip the code they route on.
   */
  async block(userId: string): Promise<void> {
    const { error } = await this.supabase.client.from('user_blocks').insert({ blocked_id: userId });
    // A duplicate (already blocked, e.g. from two surfaces) is the state the
    // caller wanted; only report the rest.
    if (error && error.code !== '23505') {
      throw error;
    }
    await this.load();
  }

  async unblock(userId: string): Promise<void> {
    const { error } = await this.supabase.client.from('user_blocks').delete().eq('blocked_id', userId);
    if (error) {
      throw error;
    }
    await this.load();
  }
}
