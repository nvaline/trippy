import { BlocksService } from './blocks.service';
import { blocksServiceStub } from '../../testing/store-stubs';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { FriendsService } from './friends.service';
import { AuthService } from '../core/auth.service';
import { SupabaseService } from '../core/supabase.service';
import { REFRESH_MIN_INTERVAL_MS } from '../experiences/shared/refresh-gate';

/**
 * `FriendsService` was the outlier to both of the app's state conventions
 * (F-154), and each half had already been filed as a bug somewhere else.
 *
 * **A failed load rendered as "no friends."** `load()` returned silently on
 * error, leaving all three lists empty, and the page told someone with a
 * dropped connection *"No friends yet — search above to send your first friend
 * request."* That is F-033's class, which `experience-load-state.component.ts`
 * exists to prevent — and F-052 was the identical shape one method over in
 * `searchUsers`, fixed there by throwing and left here.
 *
 * **Nothing ever re-read it.** `load()` ran once at construction, and the
 * service is `providedIn: 'root'`, so a friend request accepted on another
 * device never appeared until a full page reload. That is F-113's class, which
 * every experience-scoped store already solves with `RefreshGate`.
 */
describe('FriendsService — load states and refresh (F-154)', () => {
  let service: FriendsService;
  let selects: number;
  /** What the friendships query returns next. */
  let failNext: boolean;
  let rows: unknown[];

  function supabaseStub() {
    const friendships: Record<string, unknown> = {};
    Object.assign(friendships, {
      select: () => friendships,
      or: () => friendships,
      then: (resolve: (v: unknown) => unknown) => {
        selects += 1;
        return resolve(failNext ? { data: null, error: { message: 'network' } } : { data: rows, error: null });
      },
    });

    const profiles: Record<string, unknown> = {};
    Object.assign(profiles, {
      select: () => profiles,
      in: () => profiles,
      then: (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null }),
    });

    return {
      rowGoneAt: signal(0),
      client: { from: (table: string) => (table === 'profiles' ? profiles : friendships) },
    };
  }

  function build(): FriendsService {
    selects = 0;
    failNext = false;
    rows = [];

    TestBed.configureTestingModule({
      providers: [
        { provide: BlocksService, useValue: blocksServiceStub() },
        FriendsService,
        { provide: SupabaseService, useValue: supabaseStub() },
        { provide: AuthService, useValue: { userId: () => 'me' } },
      ],
    });
    return TestBed.inject(FriendsService);
  }

  const settle = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };

  beforeEach(async () => {
    service = build();
    await settle();
  });

  describe('a failed load is not an empty one', () => {
    it('loads cleanly to begin with', () => {
      expect(service.loadFailed()).toBeFalse();
      expect(service.friends()).toEqual([]);
    });

    it('reports the failure instead of an empty friend list', async () => {
      failNext = true;
      await service.load();

      // Before this, the page rendered "No friends yet — search above to send
      // your first friend request" to someone whose fetch had failed.
      expect(service.loadFailed()).toBeTrue();
    });

    it('keeps the previous list when a *refresh* fails', async () => {
      rows = [
        {
          id: 'f1',
          user_id_1: 'me',
          user_id_2: 'bo',
          status: 'accepted',
          requested_by: 'bo',
          created_at: '2026-08-01T00:00:00Z',
          responded_at: '2026-08-02T00:00:00Z',
        },
      ];
      await service.load();
      expect(service.friends().length).toBe(1);

      failNext = true;
      await service.load();

      // Emptying a page that was correct a moment ago is a worse answer than
      // showing it with a warning; the flag is what tells the page not to
      // trust it.
      expect(service.friends().length).toBe(1);
      expect(service.loadFailed()).toBeTrue();
    });

    it('clears the failure once a load succeeds', async () => {
      failNext = true;
      await service.load();
      expect(service.loadFailed()).toBeTrue();

      failNext = false;
      await service.load();

      expect(service.loadFailed()).toBeFalse();
    });

    it('does not report a failure for a signed-out user', async () => {
      // No user is not an error — it is the empty case, and the page should
      // show its ordinary empty state rather than "couldn't load".
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [
        { provide: BlocksService, useValue: blocksServiceStub() },
          FriendsService,
          { provide: SupabaseService, useValue: supabaseStub() },
          { provide: AuthService, useValue: { userId: () => null } },
        ],
      });
      const signedOut = TestBed.inject(FriendsService);
      await settle();

      expect(signedOut.loadFailed()).toBeFalse();
      expect(signedOut.friends()).toEqual([]);
    });
  });

  describe('something re-reads it now', () => {
    it('exposes a refresh the page can call on entry', () => {
      expect(typeof service.refresh).toBe('function');
    });

    it('gates a refresh that follows the constructor load immediately', async () => {
      // Deliberately swallowed: the gate was marked loaded moments ago, and
      // that suppression is the fetch-storm protection, not a failure. Entering
      // and leaving the page repeatedly must not fetch each time.
      const before = selects;
      service.refresh();
      await settle();

      expect(selects).toBe(before);
    });

    it('re-reads once past the gate window', async () => {
      // The gate's timing is exhaustively covered by refresh-gate.spec.ts with
      // an injected clock; re-testing it here would duplicate that and could not
      // use the same technique anyway — RefreshGate captures `Date.now` as a
      // direct reference at construction, so installing jasmine's clock
      // afterwards cannot reach it. What is worth pinning here is the *wiring*:
      // that refresh() reaches load() at all once the gate opens.
      const before = selects;
      await new Promise((resolve) => setTimeout(resolve, REFRESH_MIN_INTERVAL_MS + 50));
      service.refresh();
      await settle();

      expect(selects).toBeGreaterThan(before);
    });
  });
});
