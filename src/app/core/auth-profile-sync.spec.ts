import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { Session } from '@supabase/supabase-js';
import { AuthService } from './auth.service';
import { SupabaseService } from './supabase.service';

/**
 * How often the profile is read, and who wins when a read and a write race
 * (F-126), plus the blast radius of signing out (F-123).
 *
 * The cost half was measured at **3 `profiles` selects on a cold load and 2 per
 * `TOKEN_REFRESHED`, per tab** — every one of them returning the row already in
 * memory, because `onAuthStateChange` fires far more often than the profile
 * changes and nothing filtered the events.
 *
 * The correctness half is the one that reached users: a token refresh landing
 * mid-save started a read, `updateProfile` published the saved row, and then the
 * older read resolved and put the pre-save values back. The user watched their
 * own edit revert with no error anywhere.
 */
describe('AuthService — profile reads and sign-out scope', () => {
  let selects: number;
  let authCallback: ((event: string, session: Session | null) => void) | null;
  let signOutOptions: unknown[];
  let profileRow: { id: string; display_name: string; avatar_url: string | null; theme_preference: string };
  /** Resolves the pending profile SELECT, so a read can be held open mid-test. */
  let releaseSelect: ((value: unknown) => void) | null;
  let holdSelect: boolean;

  function session(userId: string): Session {
    return { user: { id: userId, email: `${userId}@example.com` } } as Session;
  }

  function supabaseStub(initial: Session | null) {
    const builder = {
      select: () => builder,
      eq: () => builder,
      single: () => {
        selects += 1;
        const result = { data: { ...profileRow }, error: null };
        if (holdSelect) {
          return new Promise((resolve) => {
            releaseSelect = () => resolve(result);
          });
        }
        return Promise.resolve(result);
      },
      update: (patch: Record<string, unknown>) => {
        profileRow = { ...profileRow, ...patch } as typeof profileRow;
        return builder;
      },
    };

    return {
      rowGoneAt: (() => 0) as unknown as () => number,
      registerSessionLossHandler: () => undefined,
      client: {
        auth: {
          getSession: () => Promise.resolve({ data: { session: initial } }),
          onAuthStateChange: (cb: (event: string, s: Session | null) => void) => {
            authCallback = cb;
            return { data: { subscription: { unsubscribe: () => undefined } } };
          },
          signOut: (options?: unknown) => {
            signOutOptions.push(options);
            return Promise.resolve({ error: null });
          },
        },
        from: () => builder,
      },
    };
  }

  function build(initial: Session | null): AuthService {
    selects = 0;
    authCallback = null;
    signOutOptions = [];
    releaseSelect = null;
    holdSelect = false;
    profileRow = { id: 'u1', display_name: 'Ada', avatar_url: null, theme_preference: 'system' };

    TestBed.configureTestingModule({
      providers: [
        // A real /login route: an unexpected SIGNED_OUT redirects there, and
        // with an empty config that logs NG04002 through a passing suite.
        provideRouter([{ path: 'login', children: [] }]),
        { provide: SupabaseService, useValue: supabaseStub(initial) },
      ],
    });
    return TestBed.inject(AuthService);
  }

  /** Let the constructor's getSession chain and any reads settle. */
  async function settle(): Promise<void> {
    for (let i = 0; i < 6; i++) {
      await Promise.resolve();
    }
  }

  describe('how often it reads', () => {
    it('reads the profile once on a cold load, not three times', async () => {
      const auth = build(session('u1'));
      // The events a real cold load produces, on top of the constructor's own
      // getSession: supabase-js emits INITIAL_SESSION and then SIGNED_IN.
      authCallback!('INITIAL_SESSION', session('u1'));
      authCallback!('SIGNED_IN', session('u1'));
      await settle();

      expect(auth.profile()?.display_name).toBe('Ada');
      expect(selects).withContext('same user throughout — one row to fetch').toBe(1);
    });

    it('does not re-read on a token refresh', async () => {
      // Roughly hourly, per tab, forever. A new token is not a new user.
      const auth = build(session('u1'));
      await settle();
      const afterLoad = selects;

      authCallback!('TOKEN_REFRESHED', session('u1'));
      authCallback!('TOKEN_REFRESHED', session('u1'));
      await settle();

      expect(selects).toBe(afterLoad);
      expect(auth.profile()?.display_name).toBe('Ada');
    });

    it('does re-read when a different user signs in', async () => {
      // The filter is on identity, not on "have I ever loaded" — a shared
      // browser must not show the previous person's name.
      const auth = build(session('u1'));
      await settle();
      const afterFirst = selects;

      profileRow = { id: 'u2', display_name: 'Bo', avatar_url: null, theme_preference: 'system' };
      authCallback!('SIGNED_IN', session('u2'));
      await settle();

      expect(selects).toBeGreaterThan(afterFirst);
      expect(auth.profile()?.display_name).toBe('Bo');
    });

    it('clears the profile on sign-out and reloads on the next sign-in', async () => {
      const auth = build(session('u1'));
      await settle();

      authCallback!('SIGNED_OUT', null);
      await settle();
      expect(auth.profile()).toBeNull();

      const afterSignOut = selects;
      authCallback!('SIGNED_IN', session('u1'));
      await settle();

      expect(selects).withContext('signed out is a real state change, so this must refetch').toBeGreaterThan(afterSignOut);
      expect(auth.profile()?.display_name).toBe('Ada');
    });
  });

  describe('when a read and a write race', () => {
    it('does not let an in-flight read revert a save that landed first', async () => {
      const auth = build(session('u1'));
      await settle();

      // A token refresh starts a read, which we hold open — the exact window
      // where the old code lost the edit.
      holdSelect = true;
      authCallback!('SIGNED_IN', session('u2'));
      await Promise.resolve();
      const pending = releaseSelect;
      holdSelect = false;

      // The user saves while that read is still outstanding.
      await auth.updateProfile({ display_name: 'Ada Lovelace' });
      expect(auth.profile()?.display_name).toBe('Ada Lovelace');

      // The stale read now lands, carrying the pre-save name.
      pending!({ data: { id: 'u1', display_name: 'Ada', avatar_url: null, theme_preference: 'system' }, error: null });
      await settle();

      expect(auth.profile()?.display_name)
        .withContext('the newer write must win over the older read')
        .toBe('Ada Lovelace');
    });
  });

  describe('sign-out scope', () => {
    it('signs out this device only', async () => {
      const auth = build(session('u1'));
      await settle();

      await auth.signOut();

      // auth-js defaults to { scope: 'global' }, which revoked every refresh
      // token the user held — the phone in their pocket included (F-123).
      expect(signOutOptions).toEqual([{ scope: 'local' }]);
    });
  });
});
