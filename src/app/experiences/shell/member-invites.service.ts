import { Injectable, computed, inject, signal } from '@angular/core';
import { SupabaseService } from '../../core/supabase.service';
import { AuthService } from '../../core/auth.service';
import { clearOnUserChange } from '../../core/user-scoped';
import { colorForId, initialsForName, presentableName } from '../../dashboard/experience';
import { FriendUser } from '../../friends/friends';
import { BlocksService } from '../../friends/blocks.service';

/** An invite addressed to me, as the dashboard renders it. Field names come
 *  from list_my_experience_invites, which exists because experiences are
 *  member-readable only — the invitee can't select the row for its name. */
export interface MyExperienceInvite {
  inviteId: string;
  experienceId: string;
  experienceName: string;
  /** The inviter's id — what the block filter keys on (AS-10). */
  invitedBy: string;
  invitedByName: string;
  createdAt: Date;
}

/** A pending invite on an experience, as the invite modal renders it. */
export interface PendingMemberInvite {
  inviteId: string;
  invitee: FriendUser;
}

interface MyInviteRow {
  invite_id: string;
  experience_id: string;
  experience_name: string;
  invited_by: string;
  invited_by_name: string;
  created_at: string;
}

interface PendingInviteRow {
  id: string;
  invitee_id: string;
  invitee: { id: string; display_name: string } | null;
}

@Injectable({ providedIn: 'root' })
export class MemberInvitesService {
  private readonly supabase = inject(SupabaseService);
  private readonly authService = inject(AuthService);
  private readonly blocks = inject(BlocksService);

  private readonly _myInvites = signal<MyExperienceInvite[]>([]);
  /**
   * Invites minus blocked inviters (AS-10) — an invite from a blocked user is
   * the "new interaction" blocking exists to stop. The row survives
   * underneath, so unblocking reveals a still-pending invite rather than
   * having silently destroyed it.
   */
  readonly myInvites = computed(() => {
    const blocked = this.blocks.blockedIds();
    if (blocked.size === 0) {
      return this._myInvites();
    }
    return this._myInvites().filter((invite) => !blocked.has(invite.invitedBy));
  });

  private readonly _loadFailed = signal(false);
  /**
   * Lets the dashboard tell "nobody has invited you" apart from "couldn't ask"
   * — the F-033 class, and F-219 specifically. A silently empty list here is a
   * missed invitation, which is a user who never joins.
   */
  readonly loadFailed = this._loadFailed.asReadonly();

  constructor() {
    void this.loadMyInvites();
    clearOnUserChange(() => {
      this._loadFailed.set(false);
      void this.loadMyInvites();
    });
  }

  async loadMyInvites(): Promise<void> {
    if (!this.authService.userId()) {
      this._myInvites.set([]);
      return;
    }

    const { data, error } = await this.supabase.client.rpc('list_my_experience_invites');
    if (error || !data) {
      this._loadFailed.set(true);
      return;
    }

    this._loadFailed.set(false);
    this._myInvites.set(
      (data as MyInviteRow[]).map((row) => ({
        inviteId: row.invite_id,
        experienceId: row.experience_id,
        experienceName: row.experience_name,
        invitedBy: row.invited_by,
        // `list_my_experience_invites` is SECURITY DEFINER and crosses a
        // membership boundary to deliver this name, so it is the last site
        // that should hand over an address (F-235).
        invitedByName: presentableName(row.invited_by_name),
        createdAt: new Date(row.created_at),
      })),
    );
  }

  /** Accepts an invite and returns the joined experience's id for navigation. */
  async accept(inviteId: string): Promise<string> {
    const { data, error } = await this.supabase.client.rpc('accept_experience_invite', {
      p_invite_id: inviteId,
    });

    if (error || !data) {
      // The raw error, so the caller's describer can name the demo account's
      // refusal (2026-08-27) — a wrapped Error would hide the code.
      throw error ?? new Error("Couldn't accept the invitation. Try again.");
    }

    await this.loadMyInvites();
    return data as string;
  }

  async decline(inviteId: string): Promise<void> {
    const { error } = await this.supabase.client.from('experience_member_invites').delete().eq('id', inviteId);

    if (error) {
      throw error;
    }

    await this.loadMyInvites();
  }

  /** Pending invites on one experience, for the invite modal's "Invited" list.
   *  The embed disambiguates by FK name because the table carries two
   *  references to profiles (invitee_id and invited_by). */
  async pendingForExperience(experienceId: string): Promise<PendingMemberInvite[]> {
    const { data, error } = await this.supabase.client
      .from('experience_member_invites')
      .select('id, invitee_id, invitee:profiles!experience_member_invites_invitee_id_fkey ( id, display_name )')
      .eq('experience_id', experienceId);

    if (error || !data) {
      throw new Error("Couldn't load pending invitations.");
    }

    return (data as unknown as PendingInviteRow[]).map((row) => {
      // One call, one name, so the label and its initials cannot disagree
      // about whether the address was masked (F-235).
      const name = row.invitee ? presentableName(row.invitee.display_name) : null;
      return {
        inviteId: row.id,
        invitee: {
          id: row.invitee_id,
          displayName: name ?? 'Unknown user',
          initials: name ? initialsForName(name) : '?',
          color: colorForId(row.invitee_id),
        },
      };
    });
  }

  async invite(experienceId: string, inviteeId: string): Promise<void> {
    const userId = this.authService.userId();
    if (!userId) {
      throw new Error('Not signed in');
    }

    const { error } = await this.supabase.client.from('experience_member_invites').insert({
      experience_id: experienceId,
      invitee_id: inviteeId,
      invited_by: userId,
    });

    if (error) {
      throw error;
    }
  }

  async revoke(inviteId: string): Promise<void> {
    const { error } = await this.supabase.client.from('experience_member_invites').delete().eq('id', inviteId);

    if (error) {
      throw error;
    }
  }
}
