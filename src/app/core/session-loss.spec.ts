import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import type { Session } from '@supabase/supabase-js';
import { AuthService } from './auth.service';
import { SupabaseService } from './supabase.service';

/**
 * A session can end two ways and they need opposite responses (F-121).
 *
 * supabase-js broadcasts a byte-identical `SIGNED_OUT` for both, so the event
 * cannot tell them apart: a deliberate sign-out should land on the welcome
 * page, while an unexpected one — another tab, another device, a refresh token
 * that died — must go to /login, or the tab sits there fully rendered with a
 * live composer and every action failing.
 */
describe('session loss', () => {
  let authStateCallback: (event: string, session: Session | null) => void;
  let sessionLossHandler: () => void;
  let signOutCalls: number;
  let refreshCalls: number;
  let navigate: jasmine.Spy;

  function session(email = 'user@example.com'): Session {
    return { user: { id: 'u1', email } } as Session;
  }

  function makeService(): AuthService {
    const client = {
      auth: {
        getSession: () => Promise.resolve({ data: { session: null } }),
        onAuthStateChange: (cb: (e: string, s: Session | null) => void) => {
          authStateCallback = cb;
          return { data: { subscription: { unsubscribe: () => undefined } } };
        },
        signOut: () => {
          signOutCalls++;
          // The real client emits SIGNED_OUT as part of signing out.
          authStateCallback('SIGNED_OUT', null);
          return Promise.resolve({ error: null });
        },
        refreshSession: () => {
          refreshCalls++;
          return Promise.resolve({ data: { session: null }, error: null });
        },
      },
      from: () => ({
        select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: null }) }) }),
      }),
    };

    TestBed.configureTestingModule({
      providers: [
        // A real /login route, so the redirect under test resolves instead of
        // logging NG04002 into the suite output.
        provideRouter([{ path: 'login', children: [] }]),
        {
          provide: SupabaseService,
          useValue: {
            client,
            registerSessionLossHandler: (h: () => void) => {
              sessionLossHandler = h;
            },
          },
        },
      ],
    });

    const service = TestBed.inject(AuthService);
    navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    return service;
  }

  beforeEach(() => {
    signOutCalls = 0;
    refreshCalls = 0;
  });

  it('redirects to /login when a session ends unexpectedly', async () => {
    const service = makeService();
    await service.ready;

    authStateCallback('SIGNED_IN', session());
    authStateCallback('SIGNED_OUT', null);

    expect(navigate).toHaveBeenCalled();
    const [path, extras] = navigate.calls.mostRecent().args;
    expect(path).toEqual(['/login']);
    expect(extras.queryParams.authError).toContain('session ended');
  });

  it('does not redirect when the user signed out deliberately', async () => {
    // Otherwise clicking "Sign out" lands on /login?returnUrl=/profile, which
    // reads as an error rather than as the thing you just asked for.
    const service = makeService();
    await service.ready;
    authStateCallback('SIGNED_IN', session());

    await service.signOut();

    expect(signOutCalls).toBe(1);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('re-arms after a deliberate sign-out, so the next unexpected loss still redirects', async () => {
    const service = makeService();
    await service.ready;
    authStateCallback('SIGNED_IN', session());
    await service.signOut();
    navigate.calls.reset();

    authStateCallback('SIGNED_IN', session());
    authStateCallback('SIGNED_OUT', null);

    expect(navigate).toHaveBeenCalled();
  });

  it('does not redirect on a cold load with no session', async () => {
    const service = makeService();
    await service.ready;

    // What a signed-out browser sees at boot: null -> null, no transition.
    authStateCallback('INITIAL_SESSION', null);

    expect(navigate).not.toHaveBeenCalled();
  });

  it('asks auth-js to refresh when a request comes back 401, rather than assuming', async () => {
    // A transient failure must not sign anyone out; a genuinely dead session
    // raises SIGNED_OUT from the refresh, which the redirect above covers.
    const service = makeService();
    await service.ready;
    authStateCallback('SIGNED_IN', session());

    sessionLossHandler();

    expect(refreshCalls).toBe(1);
  });

  it('collapses a burst of 401s into one refresh', async () => {
    // A page load fires several queries at once, so one dead token produces
    // several 401s. Measured two refresh attempts from a single forced 401
    // in-browser before the guard existed.
    const service = makeService();
    await service.ready;
    authStateCallback('SIGNED_IN', session());

    sessionLossHandler();
    sessionLossHandler();
    sessionLossHandler();

    expect(refreshCalls).toBe(1);
  });

  it('clears user-scoped storage on any ending, including one another device caused', async () => {
    // The shared-device case (F-127): signing out on a phone must not leave
    // one person's filters waiting for the next person on the laptop. So this
    // runs for the broadcast ending too, not only the deliberate one.
    localStorage.setItem('trippy-itinerary-filter-v2:abc', '["m1"]');
    localStorage.setItem('trippy-theme', 'trippy');

    const service = makeService();
    await service.ready;
    authStateCallback('SIGNED_IN', session());
    authStateCallback('SIGNED_OUT', null);

    expect(localStorage.getItem('trippy-itinerary-filter-v2:abc')).toBeNull();
    // Deliberately kept: it is the pre-auth fast path against a wrong-theme
    // flash on every cold load (F-089), and the leak it causes is cosmetic.
    expect(localStorage.getItem('trippy-theme')).toBe('trippy');
    localStorage.removeItem('trippy-theme');
  });

  it('clears user-scoped storage on a deliberate sign-out too', async () => {
    localStorage.setItem('trippy-itinerary-filter-v2:abc', '["m1"]');

    const service = makeService();
    await service.ready;
    authStateCallback('SIGNED_IN', session());
    await service.signOut();

    expect(localStorage.getItem('trippy-itinerary-filter-v2:abc')).toBeNull();
  });

  it('ignores a 401 when there is no session to lose', async () => {
    const service = makeService();
    await service.ready;

    sessionLossHandler();

    expect(refreshCalls).toBe(0);
  });
});
