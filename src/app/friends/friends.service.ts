import { Injectable, inject, signal } from '@angular/core';
import { SupabaseService } from '../core/supabase.service';
import { AuthService } from '../core/auth.service';
import { clearOnUserChange } from '../core/user-scoped';
import { colorForId, initialsForName } from '../dashboard/experience';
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
  return {
    id: profile.id,
    displayName: profile.display_name,
    initials: initialsForName(profile.display_name),
    color: colorForId(profile.id),
  };
}

@Injectable({ providedIn: 'root' })
export class FriendsService {
  private readonly supabase = inject(SupabaseService);
  private readonly authService = inject(AuthService);

  private readonly _friends = signal<FriendSummary[]>([]);
  private readonly _incomingRequests = signal<FriendRequestSummary[]>([]);
  private readonly _outgoingRequests = signal<FriendRequestSummary[]>([]);
  readonly friends = this._friends.asReadonly();
  readonly incomingRequests = this._incomingRequests.asReadonly();
  readonly outgoingRequests = this._outgoingRequests.asReadonly();

  constructor() {
    this.load();

    // load() already clears all three signals when there is no user, so a
    // sign-out is covered by calling it — but only a *change* should trigger
    // that, which is what this adds (F-153).
    clearOnUserChange(() => void this.load());
  }

  async load(): Promise<void> {
    const userId = this.authService.userId();
    if (!userId) {
      this._friends.set([]);
      this._incomingRequests.set([]);
      this._outgoingRequests.set([]);
      return;
    }

    const { data, error } = await this.supabase.client
      .from('friendships')
      .select('id, user_id_1, user_id_2, status, requested_by, created_at, responded_at')
      .or(`user_id_1.eq.${userId},user_id_2.eq.${userId}`);

    if (error || !data) {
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
      throw new Error("Couldn't send friend request. Try again.");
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
      throw new Error("Couldn't accept friend request. Try again.");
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
      throw new Error("Couldn't complete that action. Try again.");
    }

    await this.load();
  }
}
