import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { Session } from '@supabase/supabase-js';
import { AuthService, type Profile } from './auth.service';
import { SupabaseService } from './supabase.service';

/**
 * `ready` is what `authGuard` awaits before a route activates, so it decides
 * whether a component constructed by that route can trust `profile()`.
 *
 * The bug this exists to prevent (F-132): `ready` was built once in the
 * constructor and never reassigned. That was invisible while every sign-in was
 * a full page load — the constructor always ran *after* the session existed.
 * Client-side sign-in made the guard await an already-resolved boot promise,
 * so `ProfileComponent` read a null profile into its form and saving wrote
 * four empty fields over the user's payment handles.
 */
describe('AuthService.ready', () => {
  let authStateCallback: (event: string, session: Session | null) => void;
  let selectCount: number;
  let resolveSelect: ((value: { data: Profile | null }) => void) | null;

  function session(userId: string): Session {
    return { user: { id: userId, email: `${userId}@example.com` } } as Session;
  }

  function profile(userId: string, displayName: string): Profile {
    return {
      id: userId,
      display_name: displayName,
      avatar_url: null,
      venmo_handle: null,
      cashapp_handle: null,
      paypal_handle: null,
      theme_preference: 'system',
    };
  }

  beforeEach(() => {
    selectCount = 0;
    resolveSelect = null;

    const client = {
      auth: {
        getSession: () => Promise.resolve({ data: { session: null } }),
        onAuthStateChange: (cb: (event: string, s: Session | null) => void) => {
          authStateCallback = cb;
          return { data: { subscription: { unsubscribe: () => undefined } } };
        },
      },
      from: () => ({
        select: () => ({
          eq: () => ({
            single: () => {
              selectCount++;
              // Hand back a promise this test controls, so "has the profile
              // finished loading?" is observable rather than a timing guess.
              return new Promise((resolve) => {
                resolveSelect = resolve as (v: { data: Profile | null }) => void;
              });
            },
          }),
        }),
      }),
    };

    TestBed.configureTestingModule({
      providers: [
        // The sign-out case below is a real session transition, so the F-121
        // redirect fires. A real /login route keeps NG04002 out of the suite
        // output.
        provideRouter([{ path: 'login', children: [] }]),
        {
          provide: SupabaseService,
          useValue: { client, registerSessionLossHandler: () => undefined },
        },
      ],
    });
  });

  it('replaces ready on a later sign-in, and it resolves only once that profile has loaded', async () => {
    const service = TestBed.inject(AuthService);
    await service.ready; // boot: no session, so no profile fetch
    const bootReady = service.ready;
    expect(selectCount).toBe(0);

    authStateCallback('SIGNED_IN', session('u1'));

    // The promise the guard will await must be a *new* one — awaiting the boot
    // promise is exactly the defect.
    expect(service.ready).not.toBe(bootReady);

    let resolved = false;
    const pending = service.ready.then(() => {
      resolved = true;
    });

    await Promise.resolve();
    expect(resolved).withContext('ready resolved before the profile arrived').toBeFalse();
    expect(service.profile()).toBeNull();

    resolveSelect!({ data: profile('u1', 'Real Name') });
    await pending;

    expect(resolved).toBeTrue();
    expect(service.profile()?.display_name).toBe('Real Name');
  });

  it('clears the profile on sign-out, and ready resolves without a fetch', async () => {
    const service = TestBed.inject(AuthService);
    await service.ready;

    authStateCallback('SIGNED_IN', session('u1'));
    resolveSelect!({ data: profile('u1', 'Real Name') });
    await service.ready;
    expect(service.profile()).not.toBeNull();

    const countBefore = selectCount;
    authStateCallback('SIGNED_OUT', null);
    await service.ready;

    expect(service.profile()).toBeNull();
    expect(selectCount).toBe(countBefore);
  });
});
