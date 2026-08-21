import { Injectable, computed, inject, signal } from '@angular/core';
import { assertPasswordAcceptable } from './pwned-password';
import { AVATAR, downscaleImage } from '../experiences/image-downscale';
import { Router } from '@angular/router';
import type { Session } from '@supabase/supabase-js';
import { safeReturnUrl } from '../auth/return-url';
import { SupabaseService } from './supabase.service';
import { toThemePreference, type ThemePreference } from './theme-preference';
import { environment } from '../../environments/environment';

/**
 * The web origin a NATIVE build pins its auth-email links to (WP-A3, AS-20).
 * A Capacitor WebView serves from `capacitor://localhost`, which production's
 * GoTrue refuses (its Site URL is itrippy.net) — so an email link built from
 * `window.location.origin` would be rejected. Native builds always target
 * production, so this is always the production web domain; universal links
 * (WP-A4) intercept it back into the app. Web builds never use this.
 */
const NATIVE_AUTH_WEB_ORIGIN = 'https://itrippy.net';

/**
 * The session's view of the signed-in user.
 *
 * Deliberately has no payment handles: they are readable only through
 * payment_handles_for() since F-186, and are needed on exactly two screens
 * (settle-up, and the profile form). Loading them here would add an RPC to
 * every profile read — and the profile is re-read on every auth event
 * (F-126), so that cost lands repeatedly for data almost no page uses.
 */
export interface Profile {
  id: string;
  display_name: string;
  avatar_url: string | null;
  theme_preference: ThemePreference;
}

/** What own_profile_names() returns for the caller. */
export interface ProfileNameRow {
  first_name: string;
  last_name: string;
}

/** What payment_handles_for() returns for one user. */
export interface PaymentHandleRow {
  id: string;
  venmo_handle: string | null;
  cashapp_handle: string | null;
  paypal_handle: string | null;
  /** An email address or US mobile number, not a username — see payment-links.ts. */
  zelle_handle: string | null;
}

/**
 * A profile edit. The handles are optional so a caller that could not read
 * them can leave them untouched rather than writing nulls over real values —
 * see ProfileComponent.handlesLoaded (F-186 made reading them fallible).
 */
export interface ProfileUpdate {
  /**
   * Optional, like every other field here: `updateProfile` is a genuine
   * partial `update`, and the profile screen's payment-handle rows and name
   * sheet each save exactly the columns they own — a handle row has no
   * business resending the display name just to satisfy the type.
   */
  display_name?: string;
  /** Real names are not in PROFILE_SELECT — they carry no select grant, so they
   *  are written here and read back through own_profile_names(). */
  first_name?: string;
  last_name?: string;
  venmo_handle?: string | null;
  cashapp_handle?: string | null;
  paypal_handle?: string | null;
  zelle_handle?: string | null;
}

const PROFILE_SELECT = 'id, display_name, avatar_url, theme_preference';

/**
 * Narrows a profiles row to the app's Profile.
 *
 * The only difference is theme_preference: the column is text with a check
 * constraint rather than an enum, so the generated types report string. This
 * is the one place that gap is resolved, instead of four call sites each
 * asserting it away (F-152).
 */
type ProfileRow = Omit<Profile, 'theme_preference'> & { theme_preference: string };

function toProfile(row: ProfileRow | null): Profile | null {
  return row ? { ...row, theme_preference: toThemePreference(row.theme_preference) } : null;
}

const MAX_AVATAR_BYTES = 5 * 1024 * 1024;

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly supabase = inject(SupabaseService);
  private readonly router = inject(Router);

  private readonly _session = signal<Session | null>(null);
  readonly session = this._session.asReadonly();
  readonly userId = computed(() => this._session()?.user.id ?? null);

  private readonly _profile = signal<Profile | null>(null);
  readonly profile = this._profile.asReadonly();

  private _ready: Promise<void>;

  /**
   * Resolves when the profile for the *current* auth state has loaded — not
   * the boot-time one.
   *
   * `authGuard` awaits this before letting a route activate, so it decides
   * whether a component constructed by that route can trust `profile()`. It
   * used to be built once in the constructor and never reassigned, which was
   * invisible while every sign-in was a full page load: the constructor always
   * ran after the session existed. Client-side sign-in broke that assumption —
   * the guard awaited an already-resolved boot promise, `ProfileComponent`
   * snapshotted a null profile into its form, and saving wrote four empty
   * fields over the user's payment handles (F-132).
   */
  get ready(): Promise<void> {
    return this._ready;
  }

  /**
   * True while a sign-out the *user* asked for is in flight.
   *
   * The two ways a session ends need opposite responses, and the event alone
   * cannot tell them apart — supabase-js broadcasts an identical `SIGNED_OUT`
   * for both. A deliberate sign-out should land on the welcome page, which
   * `ProfileComponent` already does; bouncing it to `/login?returnUrl=/profile`
   * as well would read as an error. Anything unexpected — another tab, another
   * device, a refresh token that died — must go to `/login`, because otherwise
   * the tab sits there fully rendered and every action fails (F-121).
   */
  private signOutIsDeliberate = false;

  /** Collapses a burst of 401s into a single refresh attempt. */
  private refreshInFlight = false;

  /**
   * The user whose profile `_profile` holds — or is being fetched for right
   * now, claimed synchronously so two events in the same tick cannot both
   * start a request.
   *
   * `undefined` means "nothing attempted yet", which is distinct from `null`
   * ("attempted, signed out"). Without the distinction a signed-out cold load
   * looks identical to a loaded one and the first sign-in would be skipped.
   */
  private profileUserId: string | null | undefined = undefined;

  /**
   * Bumped by every read *and* every local write of the profile, so a read can
   * tell whether it is still the newest before publishing.
   *
   * This is the half of F-126 that was a correctness bug rather than a cost
   * one: `updateProfile` writes the saved row into `_profile`, and a
   * `loadProfile` already in flight — started by a token refresh that landed
   * mid-save — would resolve afterwards and put the pre-save values back. The
   * user saw their own change revert with no error anywhere.
   */
  private profileSeq = 0;

  constructor() {
    this._ready = this.supabase.client.auth.getSession().then(({ data }) => {
      this._session.set(data.session);
      return this.syncProfile(data.session);
    });

    this.supabase.client.auth.onAuthStateChange((_event, session) => {
      const had = this._session() !== null;
      this._session.set(session);
      this._ready = this.syncProfile(session);

      // Only a real transition out of a session, so the null -> null of a cold
      // load on a signed-out browser does nothing.
      if (had && session === null) {
        // Runs for *both* kinds of ending, unlike the redirect below. A
        // sign-out on another device is exactly the shared-device case F-127
        // is about: this tab is told the session is over, and one person's
        // preferences must not be waiting for the next (F-127).
        this.clearUserScopedStorage();

        if (!this.signOutIsDeliberate) {
          void this.redirectToLogin();
        }
      }
    });

    // A 401 from PostgREST is the other way a session ends: silently, with no
    // event, while the tab still looks signed in. Ask auth-js to refresh
    // rather than assuming — a transient failure should not sign anyone out,
    // and a genuinely dead session raises SIGNED_OUT from here, which the
    // handler above already covers.
    this.supabase.registerSessionLossHandler(() => {
      if (this._session() === null || this.refreshInFlight) {
        return;
      }
      // A page load fires several queries at once, so one dead token produces
      // a burst of 401s. Collapse them: measured two refresh attempts from a
      // single forced 401 before this guard existed.
      this.refreshInFlight = true;
      void this.supabase.client.auth.refreshSession().finally(() => {
        this.refreshInFlight = false;
      });
    });
  }

  private async redirectToLogin(): Promise<void> {
    const returnUrl = safeReturnUrl(this.router.url);
    await this.router.navigate(['/login'], {
      queryParams: {
        returnUrl,
        authError: 'Your session ended. Sign in again to continue.',
      },
    });
  }

  /**
   * Loads the profile only when the session it belongs to has actually
   * changed hands.
   *
   * `onAuthStateChange` fires far more often than the profile changes:
   * `INITIAL_SESSION` and `SIGNED_IN` on a cold load, then `TOKEN_REFRESHED`
   * roughly hourly, per tab, forever — and every one of them used to re-read
   * `profiles`. Measured at **3 selects on a cold load and 2 per refresh**
   * (F-126), all of them returning the row already in memory. A new token is
   * not a new user.
   *
   * Returns the promise `ready` exposes, so a caller that skipped the fetch
   * still awaits something already resolved rather than a stale one.
   */
  private syncProfile(session: Session | null): Promise<void> {
    const userId = session?.user.id ?? null;
    if (userId === this.profileUserId) {
      return this._ready;
    }
    return this.loadProfile(session);
  }

  private async loadProfile(session: Session | null): Promise<void> {
    const seq = ++this.profileSeq;
    // Claimed before the await, so a second event in the same tick sees the id
    // as taken and does not start its own request.
    this.profileUserId = session?.user.id ?? null;

    if (!session) {
      this._profile.set(null);
      return;
    }

    const { data } = await this.supabase.client
      .from('profiles')
      .select(PROFILE_SELECT)
      .eq('id', session.user.id)
      .single();

    // Superseded while in flight — by a newer load, or by a save that has
    // already published the authoritative row. Dropping the result here is
    // what stops a token refresh from reverting the user's own edit.
    if (seq !== this.profileSeq) {
      return;
    }

    if (!data) {
      // A failed read must not pin this user id, or the profile would stay
      // null until the session itself changed. Releasing the claim lets the
      // next auth event retry.
      this.profileUserId = undefined;
    }

    this._profile.set(toProfile(data));
  }

  /**
   * Publishes a row this app just wrote, and invalidates any read in flight.
   *
   * Every local write goes through here rather than setting `_profile`
   * directly, so none of them can be undone by a slower read (F-126).
   */
  private publishProfile(row: ProfileRow, userId: string): void {
    this.profileSeq++;
    this.profileUserId = userId;
    this._profile.set(toProfile(row));
  }

  async updateProfile(patch: ProfileUpdate): Promise<void> {
    const userId = this.userId();
    if (!userId) {
      throw new Error('Not signed in');
    }

    const { data, error } = await this.supabase.client
      .from('profiles')
      .update(patch)
      .eq('id', userId)
      .select(PROFILE_SELECT)
      .single();

    if (error || !data) {
      throw error ?? new Error('Failed to update profile');
    }

    this.publishProfile(data, userId);
  }

  /**
   * The signed-in user's own payment handles, for the profile form.
   *
   * Not part of `Profile`, and not cached: this is read once when the form
   * opens. Since F-186 the columns carry no select grant, so this goes
   * through payment_handles_for(), which always returns the caller's own row.
   */
  async loadOwnPaymentHandles(): Promise<PaymentHandleRow | null> {
    const userId = this.userId();
    if (!userId) {
      return null;
    }

    const { data, error } = await this.supabase.client.rpc('payment_handles_for', {
      user_ids: [userId],
    });

    if (error || !data || data.length === 0) {
      return null;
    }

    return data[0];
  }

  /**
   * The caller's own first and last name, for the profile form.
   *
   * Same shape and same reason as loadOwnPaymentHandles above: these columns
   * carry no select grant, so they are unreadable through `.from('profiles')`
   * and come back through a definer RPC instead. Real names are not
   * display-facing — other members see `display_name` — which is the condition
   * ACCEPTED.md's `profiles` entry names and F-186's answer to it.
   */
  async loadOwnNames(): Promise<ProfileNameRow | null> {
    if (!this.userId()) {
      return null;
    }

    const { data, error } = await this.supabase.client.rpc('own_profile_names');

    if (error || !data || data.length === 0) {
      return null;
    }

    return data[0];
  }

  async uploadAvatar(file: File): Promise<void> {
    const userId = this.userId();
    if (!userId) {
      throw new Error('Not signed in');
    }
    if (!file.type.startsWith('image/')) {
      throw new Error('Please choose an image file.');
    }
    if (file.size > MAX_AVATAR_BYTES) {
      throw new Error('Image is too large (max 5MB).');
    }

    // Re-encode before upload, the same way every media upload has since F-164.
    // Avatars were never wired to it, and the cost of that was measured on
    // 2026-08-11: the one avatar in production was 1,655,807 bytes — 3.7× every
    // photo in the product combined — for something that renders at 64 CSS
    // pixels. `avatars` is a PUBLIC bucket, so that size was paid again on
    // every render, against a 5 GB/month egress allowance.
    const downscaled = await downscaleImage(file, AVATAR);

    if (downscaled.kind === 'undecodable') {
      // The browser could not decode it, so no browser will render it. Storing
      // it would "succeed" and leave a broken image — F-147's shape, and the
      // same refusal the media path makes.
      throw new Error('That image could not be read. Try a different file.');
    }

    // An encoder failure must not cost the user their avatar: fall back to the
    // original, which is exactly the behaviour that existed before this.
    const encoded = downscaled.kind === 'encoded';
    const body = encoded ? downscaled.blob : file;
    const contentType = encoded ? 'image/jpeg' : file.type;

    const path = `${userId}/avatar`;
    const { error: uploadError } = await this.supabase.client.storage
      .from('avatars')
      .upload(path, body, { upsert: true, contentType });

    if (uploadError) {
      throw uploadError;
    }

    const {
      data: { publicUrl },
    } = this.supabase.client.storage.from('avatars').getPublicUrl(path);
    // Cache-bust: the path is stable across re-uploads, so without this the
    // browser (or a CDN) may keep serving the previous image.
    const avatarUrl = `${publicUrl}?t=${Date.now()}`;

    const { data, error } = await this.supabase.client
      .from('profiles')
      .update({ avatar_url: avatarUrl })
      .eq('id', userId)
      .select(PROFILE_SELECT)
      .single();

    if (error || !data) {
      throw error ?? new Error('Failed to save avatar');
    }

    this.publishProfile(data, userId);
  }

  async updateThemePreference(preference: ThemePreference): Promise<void> {
    const userId = this.userId();
    if (!userId) {
      return;
    }

    const { data, error } = await this.supabase.client
      .from('profiles')
      .update({ theme_preference: preference })
      .eq('id', userId)
      .select(PROFILE_SELECT)
      .single();

    if (error || !data) {
      throw error ?? new Error('Failed to save theme preference');
    }

    this.publishProfile(data, userId);
  }

  /**
   * `redirectPath` decides where an emailed link lands, which is where the
   * user's auth token is delivered — so it is never concatenated onto the
   * origin. `https://host` + `@attacker.example` parses as host
   * attacker.example, and the path originates in a query parameter anyone can
   * put in front of a victim.
   *
   * Two layers: safeReturnUrl rejects the hostile shapes, and URL resolution
   * against a base can't escape the origin for anything that survives it. The
   * check lives here as well as at the call site so a future caller passing an
   * unchecked path is still safe.
   */
  private emailRedirectTo(redirectPath: string): string {
    // Option A (WP-A3): on a native build, pin to the web origin so the link
    // is one GoTrue accepts and a universal link can reclaim; on web this is
    // exactly window.location.origin as before. Reuses WP-A5's native flag —
    // no Capacitor import reaches the web bundle. This is the ONE origin-pin
    // for every auth email (signup, resend, reset), so the whole surface moves
    // together.
    const origin = environment.nativePlatform ? NATIVE_AUTH_WEB_ORIGIN : window.location.origin;
    return new URL(safeReturnUrl(redirectPath), origin).toString();
  }

  /**
   * Returns true when Supabase created a live session (email confirmations
   * off — dev), false when the account exists but awaits its confirmation
   * link (confirmations on — production). Callers render "check your inbox"
   * for the latter.
   */
  async signUpWithPassword(
    email: string,
    password: string,
    displayName: string,
    names: { firstName: string; lastName: string },
    redirectPath = '/dashboard',
  ): Promise<boolean> {
    // F-139, and the reason it lives here rather than in the three components:
    // there are three ways to set a password and a component is free to forget.
    // Throws a GoTrue-shaped weak_password/pwned error, which every caller
    // already renders correctly through describeAuthError.
    await assertPasswordAcceptable(password);

    const { data, error } = await this.supabase.client.auth.signUp({
      email,
      password,
      options: {
        // handle_new_user reads display_name from raw_user_meta_data, so the
        // profiles row is born with the typed name instead of the raw email
        // (F-124). The confirmation link, when one is sent, goes through the
        // same origin-pinned redirect construction as every other link.
        // first_name/last_name ride along the same way: handle_new_user reads
        // them here, and falls back to splitting the display name for a signup
        // that arrives without them (a direct API call). The trigger can never
        // raise — F-161 — so every branch of it yields a value.
        data: { display_name: displayName, first_name: names.firstName, last_name: names.lastName },
        emailRedirectTo: this.emailRedirectTo(redirectPath),
      },
    });

    if (error) {
      throw error;
    }
    return data.session !== null;
  }

  /**
   * Sends the signup confirmation link again.
   *
   * "Check your inbox" is production's **only** terminal signup state, and the
   * two ways it goes wrong are invisible from inside it: a typo'd address, and
   * an address GoTrue obfuscates because the account already exists. Neither
   * produces mail, and until F-135 the screen offered nothing but that sentence
   * (compounded by F-168, which had those mails landing in spam).
   *
   * `emailRedirectTo` goes through the same origin-pinned construction as the
   * original signup, so a resend cannot be turned into a redirect anywhere else.
   * GoTrue rate-limits this endpoint itself; the caller adds a cooldown so the
   * user meets a disabled button rather than a refusal.
   */
  async resendSignupConfirmation(email: string, redirectPath = '/dashboard'): Promise<void> {
    const { error } = await this.supabase.client.auth.resend({
      type: 'signup',
      email,
      options: { emailRedirectTo: this.emailRedirectTo(redirectPath) },
    });
    if (error) {
      throw error;
    }
  }

  async signInWithPassword(email: string, password: string): Promise<void> {
    const { error } = await this.supabase.client.auth.signInWithPassword({ email, password });
    if (error) {
      throw error;
    }
  }

  /**
   * Fixed *landing*: the recovery link signs the user in via the callback
   * fragment and must arrive at the new-password form, nowhere else. The
   * caller cannot choose the path — only what happens **after** the password is
   * set, carried as a query parameter on that fixed path so an invitee who
   * detoured through a password reset still finishes at the invite (F-137).
   *
   * That parameter is attacker-influenced like every other returnUrl, and it is
   * sanitised twice: `safeReturnUrl` here before it is embedded, and again by
   * `ResetPasswordComponent` before it is navigated to. `emailRedirectTo` then
   * resolves the whole thing against the origin, which is what makes the
   * *destination of the email* impossible to move.
   */
  async requestPasswordReset(email: string, returnUrl?: string | null): Promise<void> {
    const target = returnUrl
      ? `/reset-password?returnUrl=${encodeURIComponent(safeReturnUrl(returnUrl))}`
      : '/reset-password';

    const { error } = await this.supabase.client.auth.resetPasswordForEmail(email, {
      redirectTo: this.emailRedirectTo(target),
    });
    if (error) {
      throw error;
    }
  }

  /**
   * Sets the password for the session a recovery link established.
   *
   * No current password, deliberately: the user proved ownership by receiving
   * the email, and by definition does not know the old one. That makes this
   * the *privileged* of the two password paths, so it must only be reachable
   * from a recovery landing — `ResetPasswordComponent` is responsible for not
   * offering it otherwise (F-130).
   */
  async setPasswordFromRecovery(newPassword: string): Promise<void> {
    await assertPasswordAcceptable(newPassword);
    const { error } = await this.supabase.client.auth.updateUser({ password: newPassword });
    if (error) {
      throw error;
    }
  }

  /**
   * Proves the caller knows the current password, without disturbing their
   * session. Throws the GoTrue error unchanged so `describeAuthError` can word
   * it — an `invalid_credentials` here means exactly the same thing it means
   * on the login form.
   *
   * The throwaway client is the whole point: a wrong guess, or a correct one,
   * must not rotate, replace or revoke the caller's real session as a side
   * effect of being checked.
   *
   * **`changePassword` below still calls this itself.** The profile screen uses
   * it separately to unlock the new-password fields, so that a wrong password
   * is reported before three fields are filled in rather than after — but an
   * unlocked UI is an affordance, not a boundary, and the affordance can also
   * go stale (the password can change elsewhere between the two steps). Keeping
   * the check inside the write is what makes `changePassword` safe to call on
   * its own, which is what F-131 is actually about.
   */
  async verifyCurrentPassword(currentPassword: string): Promise<void> {
    const email = this._session()?.user.email;
    if (!email) {
      throw new Error('Not signed in');
    }

    const verifier = this.supabase.createIsolatedClient();
    const { error } = await verifier.auth.signInWithPassword({ email, password: currentPassword });
    if (error) {
      throw error;
    }
  }

  /**
   * Changes the password of a signed-in user, proving they are the account
   * owner and not merely someone holding a live session.
   *
   * A session alone is not ownership — a stolen localStorage token or an
   * unlocked laptop is a session. Without this check a temporary access window
   * converts to permanent ownership: the real owner's password stops working
   * and their only way back is the recovery flow (F-131).
   *
   * The current password is verified on a throwaway client so a wrong guess —
   * or a correct one — cannot rotate, replace or revoke the caller's real
   * session as a side effect.
   *
   * Supabase's "Secure password change" setting enforces the same rule
   * server-side and is the actual boundary; this field exists so the user
   * meets a labelled input rather than a refusal after the fact.
   */
  async changePassword(currentPassword: string, newPassword: string): Promise<void> {
    await this.verifyCurrentPassword(currentPassword);

    // AFTER the current-password check, deliberately. Checking the new password
    // first would let an unauthenticated caller use this endpoint as a breach
    // oracle: submit any current password and a candidate new one, and the
    // response distinguishes "breached" from "wrong current password" without
    // ever proving account ownership.
    await assertPasswordAcceptable(newPassword);

    const { error } = await this.supabase.client.auth.updateUser({ password: newPassword });
    if (error) {
      throw error;
    }
  }

  /**
   * App-owned keys that describe *this user's* choices and must not survive
   * them on a shared device (F-127).
   *
   * `trippy-theme` is deliberately absent — see the entry in `audit/ACCEPTED.md`,
   * which is where this decision now lives. It used to live only here, which is
   * the F-081 shape: a deliberate tradeoff with a stated revisit condition,
   * written down nowhere the audit lanes are told to look, so the condition
   * fired without anyone noticing.
   *
   * Short version: the key is the pre-auth fast path that stops every cold load
   * flashing the wrong theme, so clearing it was judged to make F-089 worse for
   * everyone to fix a cosmetic leak for a few. **F-089 is now fixed, which its
   * own revisit clause says removes the objection** — the ACCEPTED entry carries
   * the re-decision and its reasoning.
   *
   * Supabase's own `sb-<ref>-auth-token` is cleared by `signOut()` itself. A
   * *different* project's token in this origin (the dev/prod artifact the
   * round-9 audit found) is deliberately left alone: this app never wrote it,
   * and sweeping storage that isn't ours would be surprising behaviour.
   */
  private clearUserScopedStorage(): void {
    const userScoped = Object.keys(localStorage).filter((key) =>
      key.startsWith('trippy-itinerary-filter'),
    );
    for (const key of userScoped) {
      localStorage.removeItem(key);
    }
  }

  /**
   * Ends the session **on this device only**.
   *
   * `auth-js` defaults to `{ scope: 'global' }`, which revokes every refresh
   * token the user holds — so signing out of a shared laptop also signed them
   * out of their phone, mid-trip, and every other device then had to get back
   * in through a rate-limited shared sender (F-123). The button says "Sign
   * out", about the device it is on; nothing in the UI ever offered "sign out
   * everywhere", so the global blast radius was a default nobody chose.
   *
   * The remedy for a *stolen* session is still global and still works: GoTrue
   * revokes other sessions on a password change, which is what the profile
   * screen's "Changing your password signs you out on your other devices"
   * refers to. That path is unaffected by this scope.
   */
  async signOut(): Promise<void> {
    this.signOutIsDeliberate = true;
    try {
      await this.supabase.client.auth.signOut({ scope: 'local' });
    } finally {
      // Cleared in a finally so a failed sign-out cannot leave the flag set,
      // which would make the *next* unexpected session loss silent.
      this.signOutIsDeliberate = false;
    }
  }
}
