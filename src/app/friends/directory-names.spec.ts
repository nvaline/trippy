import { BlocksService } from './blocks.service';
import { blocksServiceStub } from '../../testing/store-stubs';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { FriendsService } from './friends.service';
import { MemberInvitesService } from '../experiences/shell/member-invites.service';
import { AuthService } from '../core/auth.service';
import { SupabaseService } from '../core/supabase.service';

/**
 * No screen renders a `display_name` that is a whole email address (F-235).
 *
 * `profiles` is readable by every authenticated user, and `display_name` used
 * to fall back to the raw address — so the directory handed any signed-in
 * account a set of real addresses. The **fix** is the migration that stopped
 * `handle_new_user` writing them and rewrote the rows that already had them;
 * `presentableName()` was already correct and was applied at exactly one of
 * four render paths.
 *
 * These specs cover the other three. They are defence in depth and should be
 * read that way: a row the app did not create — a direct API signup sending its
 * own metadata — can still arrive with an address in it, and masking in the
 * browser happens after the value has crossed the wire. What they buy is that
 * no *screen* prints an address, which is the part a user sees.
 *
 * The invite path is the one worth the most: `list_my_experience_invites` is
 * SECURITY DEFINER and crosses a membership boundary to deliver the inviter's
 * name to someone who is not yet a member.
 */
describe('no screen renders an email address (F-235)', () => {
  const settle = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };

  describe('the friends graph', () => {
    /** One accepted friendship, whose counterparty's profile is `name`. */
    function build(name: string): FriendsService {
      const friendships: Record<string, unknown> = {};
      Object.assign(friendships, {
        select: () => friendships,
        or: () => friendships,
        then: (resolve: (v: unknown) => unknown) =>
          resolve({
            data: [
              {
                id: 'f1',
                user_id_1: 'me',
                user_id_2: 'them',
                status: 'accepted',
                requested_by: 'me',
                created_at: '2026-08-01T00:00:00Z',
                responded_at: '2026-08-01T00:00:00Z',
              },
            ],
            error: null,
          }),
      });

      const profiles: Record<string, unknown> = {};
      Object.assign(profiles, {
        select: () => profiles,
        in: () => profiles,
        then: (resolve: (v: unknown) => unknown) =>
          resolve({ data: [{ id: 'them', display_name: name, avatar_url: null }], error: null }),
      });

      TestBed.configureTestingModule({
        providers: [
        { provide: BlocksService, useValue: blocksServiceStub() },
          FriendsService,
          {
            provide: SupabaseService,
            useValue: {
              rowGoneAt: signal(0),
              client: { from: (table: string) => (table === 'profiles' ? profiles : friendships) },
            },
          },
          { provide: AuthService, useValue: { userId: () => 'me' } },
        ],
      });
      return TestBed.inject(FriendsService);
    }

    it('shows a friend named by their address as the local part', async () => {
      const service = build('dana@example.com');
      await settle();

      expect(service.friends()[0].user.displayName).toBe('dana');
    });

    it('takes the initials from the masked name, not the address', async () => {
      // These two disagreeing is the specific bug: a label reading "dana" beside
      // an avatar reading "DA" is right, beside one built from the raw string is
      // the address leaking through a second channel.
      const service = build('dana@example.com');
      await settle();

      expect(service.friends()[0].user.initials).toBe('DA');
    });

    it('leaves an ordinary name completely alone', async () => {
      const service = build('Ada Lovelace');
      await settle();

      expect(service.friends()[0].user.displayName).toBe('Ada Lovelace');
      // `initialsForName` takes the first two characters, not one per word.
      expect(service.friends()[0].user.initials).toBe('AD');
    });
  });

  describe('the dashboard invitation card', () => {
    function build(invitedByName: string): MemberInvitesService {
      TestBed.configureTestingModule({
        providers: [
        { provide: BlocksService, useValue: blocksServiceStub() },
          MemberInvitesService,
          {
            provide: SupabaseService,
            useValue: {
              client: {
                rpc: () =>
                  Promise.resolve({
                    data: [
                      {
                        invite_id: 'i1',
                        experience_id: 'e1',
                        experience_name: 'Tahoe Trip 2026',
                        invited_by: 'inviter-id',
                        invited_by_name: invitedByName,
                        created_at: '2026-08-05T12:00:00Z',
                      },
                    ],
                    error: null,
                  }),
              },
            },
          },
          { provide: AuthService, useValue: { userId: () => 'me', session: signal(null) } },
        ],
      });
      return TestBed.inject(MemberInvitesService);
    }

    it('does not hand the inviter’s address to someone who is not yet a member', async () => {
      const service = build('dana@example.com');
      await settle();

      expect(service.myInvites()[0].invitedByName).toBe('dana');
    });

    it('leaves an ordinary inviter name alone', async () => {
      const service = build('Dana Scully');
      await settle();

      expect(service.myInvites()[0].invitedByName).toBe('Dana Scully');
    });
  });
});
