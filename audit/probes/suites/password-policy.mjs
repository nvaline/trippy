// What GoTrue will and will not accept as a password, attempted rather than read.
//
// F-139. Leaked-password protection (HIBP) is a Supabase dashboard setting that
// appears in **no file here and in no API response** — `/auth/v1/settings`
// reports signups, confirmations and providers, and says nothing about password
// rules. So it cannot be asserted from configuration the way `check:auth`
// asserts the redirect boundary; the only way to know is to send a breached
// password and read the refusal.
//
// That matters more than it sounds. `src/app/core/auth-error.ts` has mapped
// `weak_password`'s `pwned` reason to real user-facing copy — "That password has
// appeared in a data breach" — since long before anything could produce it.
// A feature can be fully built, specced, and dead, and nothing in a green
// toolchain distinguishes that from working.
//
// **The first probe was written expecting a refusal and now asserts the
// opposite**, because the setting turned out to be Pro-plan only. See its own
// comment — the inversion is the useful part of this suite, not a retreat from
// it. Enforcement lives in `src/app/core/pwned-password.ts` instead, against the
// same HIBP range API, and the specs for that live beside it.
//
// DEV ONLY, enforced by the harness (scripts/audit-probe.mjs hard-codes the URL
// and aborts if anything points elsewhere). These probes create real accounts,
// which is free on dev — confirmations are off — and would be vandalism on a
// project with real users.

import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const DEV_URL = 'https://iyajwrexifaeqqnkepvy.supabase.co';
const DEV_PUBLISHABLE_KEY = 'sb_publishable_rEN6iJin-cezdCfn705_8A_Z5iXShzT';

/** A fresh client per signup: signUp signs the client in, and reusing the
 *  suite's `anon` client would leave a session behind for later probes. */
const fresh = () => createClient(DEV_URL, DEV_PUBLISHABLE_KEY, { auth: { persistSession: false } });

const throwaway = () => `audit-pwpolicy-${randomUUID()}@trippy.local`;

/**
 * Twelve characters, and that length is load-bearing rather than incidental.
 *
 * The project's minimum is 8. An eight-character breached password would be
 * refused whether or not leaked-password protection is on — for `length` in one
 * case and `pwned` in the other — and a probe that only checked "was it
 * refused" would pass identically in both worlds. It would be a check that
 * cannot fail, which this repository has now produced seven times in two days.
 *
 * At twelve characters the length rule cannot fire, so the ONLY thing that can
 * refuse this password is the breach corpus.
 */
const BREACHED_PASSWORD = 'Password123!';

/** Seven characters — one below the floor, so `length` is the only possible reason. */
const TOO_SHORT_PASSWORD = 'Short1!';

/** Long and random, so neither rule can touch it. */
const strongPassword = () => `Zq7${randomUUID()}Xv!`;

/** The `reasons` array GoTrue attaches to a weak_password refusal. */
function reasonsOf(error) {
  const raw = error?.reasons ?? error?.body?.reasons ?? [];
  return Array.isArray(raw) ? raw : [];
}

export default [
  {
    name: 'the-SERVER-does-not-refuse-breached-passwords (client-side gate, F-139)',
    expect: 'allow',
    // INVERTED on purpose, and this probe is more useful than the one it
    // replaces.
    //
    // It was written expecting `deny` — that GoTrue would refuse a breached
    // password once leaked-password protection was switched on. Then the
    // setting turned out to be **Pro-plan only**, and this project is on the
    // free tier, so the server will accept `Password123!` for as long as that
    // is true. A probe that can never pass is not a tripwire, it is a
    // permanent red mark that people learn to scroll past.
    //
    // So it now asserts the actual state — the server does NOT enforce this,
    // and `src/app/core/pwned-password.ts` does, client-side, against the same
    // HIBP range API Supabase's paid feature wraps.
    //
    // **If this probe ever fails, that is good news**: it means the server
    // started refusing, i.e. someone upgraded the plan or Supabase made it free.
    // At that point the client-side check becomes redundant belt-and-braces and
    // the enforcement can move back where it belongs.
    run: async () => {
      const { data, error } = await fresh().auth.signUp({
        email: throwaway(),
        password: BREACHED_PASSWORD,
      });

      if (!error) {
        return {
          verdict: 'allow',
          detail: data.user
            ? 'server accepted a breached password, as expected on the free tier — the client is the gate'
            : 'signup returned no error and no user',
        };
      }

      const reasons = reasonsOf(error);
      if (error.code === 'weak_password' && reasons.includes('pwned')) {
        return {
          verdict: 'deny',
          detail:
            'the SERVER now refuses breached passwords — leaked-password protection appears to be ON. ' +
            'Good news: consider dropping the client-side check in pwned-password.ts',
        };
      }

      return { verdict: 'deny', detail: `refused for an unrelated reason: code=${error.code} reasons=[${reasons}]` };
    },
  },

  {
    name: 'a-short-password-is-refused-for-length',
    expect: 'deny',
    // Pins the existing floor, and — more usefully — keeps the two rejection
    // paths distinguishable. If this and the probe above both reported only
    // "refused", either could silently stand in for the other.
    run: async () => {
      const { error } = await fresh().auth.signUp({
        email: throwaway(),
        password: TOO_SHORT_PASSWORD,
      });

      if (!error) {
        return { verdict: 'allow', detail: 'a 7-character password was ACCEPTED — the minimum is not enforced' };
      }

      const reasons = reasonsOf(error);
      if (error.code === 'weak_password' && (reasons.includes('length') || reasons.length === 0)) {
        return { verdict: 'deny', detail: `weak_password reasons=[${reasons.join(', ') || 'none reported'}]` };
      }
      return { verdict: 'allow', detail: `refused for the wrong reason: code=${error.code} reasons=[${reasons}]` };
    },
  },

  {
    name: 'a-strong-password-is-still-accepted',
    expect: 'allow',
    // The assertion that makes the other two mean anything. Without it, a
    // GoTrue that refused every signup — misconfiguration, an outage, a rate
    // limit — would satisfy both probes above and read as a hardened project.
    run: async ({ state }) => {
      const email = throwaway();
      const password = strongPassword();
      const client = fresh();
      const { data, error } = await client.auth.signUp({ email, password });

      if (error) {
        return { verdict: 'deny', detail: `a strong password was refused: ${error.code ?? error.message}` };
      }
      // Dev has confirmations off, so signUp returns a session and the account
      // is immediately usable — which is what lets the cleanup probe below
      // remove it through the app's own path.
      state.createdEmail = email;
      state.createdPassword = password;
      return { verdict: 'allow', detail: data.user ? `created ${email}` : 'no user returned' };
    },
  },

  {
    name: 'cleanup: the account this suite created deletes itself',
    expect: 'allow',
    // Through `delete_my_account()` — the app's real deletion path (F-243) —
    // rather than an admin key. Two reasons: the suite then needs no
    // service-role credential at all, and the cleanup doubles as a live
    // exercise of account deletion on every run.
    run: async ({ state }) => {
      if (!state.createdEmail) return 'skip';

      const client = fresh();
      const { error: signInError } = await client.auth.signInWithPassword({
        email: state.createdEmail,
        password: state.createdPassword,
      });
      if (signInError) {
        return { verdict: 'deny', detail: `could not sign in to clean up: ${signInError.message}` };
      }

      const { error } = await client.rpc('delete_my_account');
      if (error) {
        return { verdict: 'deny', detail: `left ${state.createdEmail} behind: ${error.message}` };
      }
      return { verdict: 'allow', detail: `removed ${state.createdEmail}` };
    },
  },
];
