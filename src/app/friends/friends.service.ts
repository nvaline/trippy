import { Injectable, computed, inject, signal } from '@angular/core';
import { SupabaseService } from '../core/supabase.service';
import { AuthService } from '../core/auth.service';
import { clearOnUserChange } from '../core/user-scoped';
import { BlocksService } from './blocks.service';
import { RefreshGate } from '../experiences/shared/refresh-gate';
import { colorForId, initialsForName, presentableName } from '../dashboard/experience';
import {
  FriendRequestSummary,
  FriendSummary,
  FriendUser,
  Relationship,
  UserSearchResult,
} from './friends';

interface FriendshipRow {
  id: string;
  user_id_1: string;
  user_id_2: string;
  status: 'pending' | 'accepted';
  requested_by: string;
  created_at: string;
  responded_at: string | null;
}

interface ProfileRow {
  id: string;
  display_name: string;
  avatar_url: string | null;
}

function toFriendUser(profile: ProfileRow | undefined, fallbackId: string): FriendUser {
  if (!profile) {
    return { id: fallbackId, displayName: 'Unknown user', initials: '?', color: 'bg-gray-400' };
  }
  // Defence in depth, not the fix (F-235). The fix is that `handle_new_user`
  // no longer writes an address into display_name and the existing rows were
  // rewritten; this covers a row the app did not create — a direct API signup
  // sending its own metadata — and it costs one call.
  const name = presentableName(profile.display_name);
  return {
    id: profile.id,
    displayName: name,
    initials: initialsForName(name),
    color: colorForId(profile.id),
  };
}

@Injectable({ providedIn: 'root' })
export class FriendsService {
  private readonly supabase = inject(SupabaseService);
  private readonly authService = inject(AuthService);
  private readonly blocks = inject(BlocksService);

  private readonly _friends = signal<FriendSummary[]>([]);
  private readonly _incomingRequests = signal<FriendRequestSummary[]>([]);
  private readonly _outgoingRequests = signal<FriendRequestSummary[]>([]);
  /**
   * The friends list is deliberately NOT block-filtered: block ≠ unfriend
   * (independent by design), and a hidden row would make the friendship
   * itself unmanageable — you could never remove someone you can't see.
   */
  readonly friends = this._friends.asReadonly();
  /**
   * Incoming requests minus blocked senders (AS-10): a friend request from a
   * blocked user is exactly the "new interaction" blocking exists to stop.
   * The row survives underneath — unblocking makes a pending request visible
   * again rather than having silently destroyed it.
   */
  readonly incomingRequests = computed(() => {
    const blocked = this.blocks.blockedIds();
    if (blocked.size === 0) {
      return this._incomingRequests();
    }
    return this._incomingRequests().filter((request) => !blocked.has(request.user.id));
  });
  readonly outgoingRequests = this._outgoingRequests.asReadonly();

  /**
   * True while the first fetch is in flight, so the page can tell "still
   * asking" from "asked, got nothing" — without it the empty state renders
   * during every cold load, before any data has arrived.
   */
  private readonly _loading = signal(false);
  readonly loading = this._loading.asReadonly();

  /**
   * True when the fetch errored, which is a different thing from having no
   * friends and must not render as one.
   *
   * This service was the outlier to a convention every other surface follows
   * (F-154). `load()` returned silently on error, leaving all three lists empty,
   * and the page said **"No friends yet — search above to send your first friend
   * request."** to someone whose request simply failed. That is F-033's class,
   * which `experience-load-state.component.ts` exists to prevent, and F-052 was
   * the same shape one method over in `searchUsers` — fixed there by throwing,
   * and left here.
   */
  private readonly _loadFailed = signal(false);
  readonly loadFailed = this._loadFailed.asReadonly();

  /**
   * Re-reads on page entry, at most once every 2s.
   *
   * The other half of F-154: nothing ever re-read this. `load()` ran once at
   * construction, and the service is `providedIn: 'root'`, so a friend request
   * accepted on another device — or by this user in another tab — never appeared
   * until a full reload. Every experience-scoped store already solves this with
   * `RefreshGate` (F-113); Friends was simply never given one.
   */
  private readonly refreshGate = new RefreshGate(() => void this.load());

  constructor() {
    void this.load();

    // load() already clears all three signals when there is no user, so a
    // sign-out is covered by calling it — but only a *change* should trigger
    // that, which is what this adds (F-153).
    clearOnUserChange(() => void this.load());
  }

  /** Called on page entry. Gated, so navigating back and forth is not a fetch storm. */
  refresh(): void {
    this.refreshGate.run();
  }

  async load(): Promise<void> {
    const userId = this.authService.userId();
    if (!userId) {
      this._friends.set([]);
      this._incomingRequests.set([]);
      this._outgoingRequests.set([]);
      this._loadFailed.set(false);
      return;
    }

    this._loading.set(true);
    try {
      await this.loadFriendships(userId);
    } finally {
      this._loading.set(false);
      this.refreshGate.markLoaded();
    }
  }

  private async loadFriendships(userId: string): Promise<void> {
    const { data, error } = await this.supabase.client
      .from('friendships')
      .select('id, user_id_1, user_id_2, status, requested_by, created_at, responded_at')
      .or(`user_id_1.eq.${userId},user_id_2.eq.${userId}`);

    if (error || !data) {
      // Deliberately leaves the previous lists in place rather than clearing
      // them: a failed *refresh* should not empty a page that was correct a
      // moment ago. The flag is what tells the page not to trust them.
      this._loadFailed.set(true);
      return;
    }

    const rows = data as FriendshipRow[];
    const otherIds = Array.from(
      new Set(rows.map((row) => (row.user_id_1 === userId ? row.user_id_2 : row.user_id_1))),
    );

    const profilesById = new Map<string, ProfileRow>();
    if (otherIds.length > 0) {
      const { data: profiles } = await this.supabase.client
        .from('profiles')
        .select('id, display_name, avatar_url')
        .in('id', otherIds);

      for (const profile of (profiles as ProfileRow[] | null) ?? []) {
        profilesById.set(profile.id, profile);
      }
    }

    const friends: FriendSummary[] = [];
    const incoming: FriendRequestSummary[] = [];
    const outgoing: FriendRequestSummary[] = [];

    for (const row of rows) {
      const otherId = row.user_id_1 === userId ? row.user_id_2 : row.user_id_1;
      const user = toFriendUser(profilesById.get(otherId), otherId);

      if (row.status === 'accepted') {
        friends.push({ friendshipId: row.id, user, since: new Date(row.responded_at ?? row.created_at) });
      } else if (row.requested_by === userId) {
        outgoing.push({ friendshipId: row.id, user, createdAt: new Date(row.created_at) });
      } else {
        incoming.push({ friendshipId: row.id, user, createdAt: new Date(row.created_at) });
      }
    }

    this._friends.set(friends);
    this._incomingRequests.set(incoming);
    this._outgoingRequests.set(outgoing);
    this._loadFailed.set(false);
  }

  async searchUsers(query: string): Promise<UserSearchResult[]> {
    const { data, error } = await this.supabase.client.rpc('search_users', { p_query: query });

    // Throw rather than return [] on failure: an empty array renders as
    // "No users found.", which tells the searcher their friend isn't
    // registered when the truth is the lookup never ran.
    if (error) {
      throw error;
    }
    if (!data) {
      return [];
    }

    return (data as ProfileRow[]).map((profile) => ({
      ...toFriendUser(profile, profile.id),
      relationship: this.relationshipFor(profile.id),
    }));
  }

  private relationshipFor(userId: string): Relationship {
    if (this._friends().some((f) => f.user.id === userId)) {
      return 'friends';
    }
    if (this._outgoingRequests().some((r) => r.user.id === userId)) {
      return 'pending-outgoing';
    }
    if (this._incomingRequests().some((r) => r.user.id === userId)) {
      return 'pending-incoming';
    }
    return 'none';
  }

  async sendRequest(targetUserId: string): Promise<void> {
    const userId = this.authService.userId();
    if (!userId) {
      throw new Error('Not signed in');
    }

    const { error } = await this.supabase.client.from('friendships').insert({
      user_id_1: userId,
      user_id_2: targetUserId,
      requested_by: userId,
    });

    if (error) {
      // The raw error, so the caller's describer can name the demo account's
      // refusal (2026-08-27) — a wrapped Error would hide the code.
      throw error;
    }

    await this.load();
  }

  async acceptRequest(friendshipId: string): Promise<void> {
    // Via RPC, not a direct update: friendships has no UPDATE policy, because
    // a row-level one can't stop the recipient rewriting the pair columns while
    // they're at it. See accept_friend_request in supabase/schema.sql.
    const { error } = await this.supabase.client.rpc('accept_friend_request', {
      p_friendship_id: friendshipId,
    });

    if (error) {
      throw error;
    }

    await this.load();
  }

  async declineRequest(friendshipId: string): Promise<void> {
    await this.deleteFriendship(friendshipId);
  }

  async cancelRequest(friendshipId: string): Promise<void> {
    await this.deleteFriendship(friendshipId);
  }

  async removeFriend(friendshipId: string): Promise<void> {
    await this.deleteFriendship(friendshipId);
  }

  private async deleteFriendship(friendshipId: string): Promise<void> {
    const { error } = await this.supabase.client.from('friendships').delete().eq('id', friendshipId);

    if (error) {
      throw error;
    }

    await this.load();
  }
}
