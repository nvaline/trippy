import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AuthService } from './auth.service';
import { SupabaseService } from './supabase.service';
import { environment } from '../../environments/environment';

/**
 * Auth-email links are pinned to the web origin on a native build (WP-A3,
 * Option A / AS-20).
 *
 * A Capacitor WebView serves from `capacitor://localhost`, which production's
 * GoTrue refuses — so a link built from `window.location.origin` would be
 * dead. Native builds pin to `https://itrippy.net`, where a universal link
 * (WP-A4) reclaims it. The web build must be completely unaffected: this is
 * the one place the origin is chosen, so both halves are asserted here.
 *
 * `resendSignupConfirmation` is the vehicle — it routes through the same
 * `emailRedirectTo` as signup and reset, and (unlike signup) skips the
 * password-strength network check, so the test stays hermetic.
 */
describe('AuthService — native auth-email origin (WP-A3)', () => {
  let resendOptions: { emailRedirectTo?: string } | undefined;
  const savedNativePlatform = environment.nativePlatform;

  function build(): AuthService {
    resendOptions = undefined;
    const client = {
      auth: {
        getSession: () => Promise.resolve({ data: { session: null } }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }),
        resend: (args: { options: { emailRedirectTo?: string } }) => {
          resendOptions = args.options;
          return Promise.resolve({ error: null });
        },
      },
    };

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: SupabaseService, useValue: { client, registerSessionLossHandler: () => undefined } },
      ],
    });
    return TestBed.inject(AuthService);
  }

  afterEach(() => {
    environment.nativePlatform = savedNativePlatform;
  });

  it('uses window.location.origin on the web build (unchanged)', async () => {
    environment.nativePlatform = null;
    const auth = build();

    await auth.resendSignupConfirmation('someone@example.com', '/dashboard');

    // Karma serves from http://localhost:987x — whatever it is, the link must
    // be built on THIS origin, not the native constant.
    expect(resendOptions?.emailRedirectTo).toBe(new URL('/dashboard', window.location.origin).toString());
    expect(resendOptions?.emailRedirectTo).not.toContain('itrippy.net');
  });

  it('pins to the production web origin on a native build', async () => {
    environment.nativePlatform = 'ios';
    const auth = build();

    await auth.resendSignupConfirmation('someone@example.com', '/dashboard');

    expect(resendOptions?.emailRedirectTo).toBe('https://itrippy.net/dashboard');
  });

  it('still sanitises the path before pinning it (native)', async () => {
    // The origin changes; the returnUrl hardening does not. A poisoned path is
    // still reduced to a safe rooted one, now against the web origin.
    environment.nativePlatform = 'android';
    const auth = build();

    await auth.resendSignupConfirmation('someone@example.com', 'https://evil.example/steal');

    // safeReturnUrl collapses a non-rooted value to /dashboard.
    expect(resendOptions?.emailRedirectTo).toBe('https://itrippy.net/dashboard');
  });
});
