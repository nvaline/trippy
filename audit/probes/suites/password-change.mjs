// Round-9 password-change probes. DEV ONLY (the harness enforces it).
//
// These pin the two halves of F-131 that live outside the app's code:
//
//  - **Secure password change** is a Supabase dashboard setting. This suite used
//    to claim to be its tripwire and was not — see F-244 and the long comment on
//    the first probe. It is **not probe-detectable** from a fresh session, so it
//    is recorded in `CLAUDE.md`'s auth configuration table and verified by
//    looking at the dashboard. Confirmed **ON for dev** on 2026-08-07, by hand.
//    What this suite pins instead is that the app's own password-change flow can
//    still complete.
//  - **Revocation latency** is accepted, not fixed (see `ACCEPTED.md`, "An
//    access token stays valid for up to an hour"). An accepted tradeoff still
//    deserves a measurement, so the acceptance can be re-examined against a
//    number rather than a memory.
//
// No probe here changes the audit user's password. The reauthentication probe
// asks GoTrue to change it *to the value it already has*: if the setting is on
// it is refused before the change is evaluated, and if it is off the answer is
// `same_password`. Either way nothing changes.
//
// That trick needs the audit password to satisfy the project's own minimum
// length, or GoTrue answers `weak_password` first and the probe learns nothing
// (observed 2026-08-03: a 7-character audit password against dev's minimum of
// 8). It skips in that case rather than guessing. Do **not** "fix" it by
// sending a different strong password: if the setting were off that would
// really change the password, and the restore would then fail the same length
// rule, locking the credential in `.env.audit` out permanently.

import { createClient } from '@supabase/supabase-js';
import { readFileSync, existsSync } from 'node:fs';

const DEV_URL = 'https://iyajwrexifaeqqnkepvy.supabase.co';
const DEV_PUBLISHABLE_KEY = 'sb_publishable_rEN6iJin-cezdCfn705_8A_Z5iXShzT';

function creds() {
  const env = { ...process.env };
  if (existsSync('.env.audit')) {
    for (const line of readFileSync('.env.audit', 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
      if (m && !(m[1] in process.env)) env[m[1]] = m[2];
    }
  }
  return { email: env.SUPABASE_AUDIT_EMAIL, password: env.SUPABASE_AUDIT_PASSWORD };
}

/**
 * What the dev project's Supabase dashboard is set to, in seconds.
 *
 * 3600 is Supabase's default and what both projects have carried since the
 * beginning. `ACCEPTED.md` recommends 900; when that is applied, this changes
 * with it.
 */
const EXPECTED_JWT_TTL_SECONDS = 3600;

function isolated() {
  return createClient(DEV_URL, DEV_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

export default [
  {
    // **This probe cannot see the setting it was written to guard, and said so
    // backwards for four days. Read this before trusting its name.**
    //
    // Original intent: "Secure password change" is a dashboard-only setting, so
    // detect it by calling updateUser({password}) and looking for
    // `reauthentication_needed`. That does not work. GoTrue's requirement is for
    // *recent* authentication, and this probe signs in immediately beforehand —
    // the freshest possible session — so the change is permitted whether the
    // setting is on or off.
    //
    // Measured 2026-08-07: the probe reported `"Secure password change" appears
    // OFF` on dev, and the dashboard was checked by hand the same day and the
    // setting is **ON**. A tripwire that reports the alarm state while
    // everything is fine is worse than none: the output is identical in both
    // worlds, so it can never mean anything (F-244).
    //
    // It had also never produced a verdict before that run — it skipped from the
    // day it was written, because the audit password was below dev's 8-char
    // minimum. So its header's claim that the setting "was turned on for both
    // projects on 2026-08-03" was never machine-confirmed by it.
    //
    // **What it now asserts instead is real, just narrower**: that a
    // freshly-authenticated session may change its own password. That is not a
    // security property — it is the property `AuthService.changePassword`
    // depends on, since it proves the current password on an *isolated* client
    // and then calls updateUser on the main one. If GoTrue ever demanded
    // reauthentication for a fresh session too, that flow would break, and the
    // app would fall back to the `reauthentication_needed` copy in
    // `auth-error.ts` rather than changing anything.
    //
    // Detecting the setting itself needs a session older than GoTrue's recency
    // window, which a probe that signs in and asserts within one second cannot
    // produce, or a `reauthenticate()` call, which sends mail. Neither is worth
    // it: the setting is recorded per project in `CLAUDE.md`'s auth
    // configuration table and verified by looking at the dashboard.
    name: 'fresh-session-may-change-its-own-password',
    expect: 'allow',
    async run() {
      const { email, password } = creds();

      // GoTrue validates the new password before it considers whether
      // reauthentication is required, so the same-password no-op only reaches
      // the interesting branch if the password clears the project minimum.
      if (!password || password.length < 8) {
        return {
          verdict: 'skip',
          detail:
            `audit password is ${password?.length ?? 0} chars, below dev's minimum of 8 — ` +
            'GoTrue answers weak_password before evaluating reauthentication. ' +
            'Set a >=8-char password on the audit user to enable this probe.',
        };
      }

      const client = isolated();
      const signedIn = await client.auth.signInWithPassword({ email, password });
      if (signedIn.error) {
        return { verdict: 'skip', detail: `sign-in failed: ${signedIn.error.message}` };
      }

      // Deliberately the current password: if the setting is ON we are refused
      // before this is looked at, so nothing changes either way.
      const res = await client.auth.updateUser({ password });
      const code = res.error?.code ?? null;

      // `same_password` is the pass: the request reached the change logic, which
      // is what AuthService.changePassword needs to be able to do. Nothing was
      // changed — the password sent is the one already set.
      if (code === 'same_password') {
        return {
          verdict: 'allow',
          detail: 'a freshly-authenticated session reached the change logic, as changePassword requires',
        };
      }

      // The one answer that would break the app's own flow. If this ever fires,
      // `changePassword` cannot work for anybody, because it never refreshes the
      // main client's session before calling updateUser.
      if (code === 'reauthentication_needed') {
        return {
          verdict: 'deny',
          detail:
            'GoTrue demanded reauthentication for a session signed in one second ago — ' +
            'AuthService.changePassword cannot succeed under this configuration',
        };
      }

      return {
        verdict: 'deny',
        detail: `unexpected: code=${code ?? '(none)'} msg=${JSON.stringify(res.error?.message ?? 'no error')}`,
      };
    },
  },
  {
    // The length of the window, asserted — because a setting nobody checks is a
    // setting that reverts.
    //
    // `ACCEPTED.md`'s "access token stays valid for up to an hour" entry rests
    // on this number, and both of its original objections are now gone: "zero
    // production users" died 2026-08-04, and F-126's re-read-per-refresh died
    // 2026-08-07. The entry therefore sits as a *deferral* recommending 15
    // minutes, and `check:auth` cannot help — `/auth/v1/settings` does not
    // expose JWT expiry, so the only way to know it is to hold a real token.
    //
    // **When the dashboard changes, change EXPECTED_JWT_TTL_SECONDS here in the
    // same commit as `ACCEPTED.md` and `CLAUDE.md`.** This failing is the point:
    // it is what stops the shorter expiry being quietly undone later.
    //
    // Dev only, like everything in this harness. Production's expiry cannot be
    // measured without signing in to production, which probes must never do —
    // so it stays a dashboard fact this repo can only assert on one project.
    name: 'jwt-expiry-matches-the-documented-window',
    expect: 'allow',
    async run() {
      const { email, password } = creds();
      const client = isolated();
      const { data, error } = await client.auth.signInWithPassword({ email, password });
      if (error) {
        return { verdict: 'skip', detail: `sign-in failed: ${error.message}` };
      }

      // `expires_in` is what GoTrue issued, not a local clock difference, so it
      // is the setting itself rather than a measurement with drift in it.
      const ttl = data.session.expires_in;
      const minutes = Math.round(ttl / 60);
      await client.auth.signOut();

      if (ttl !== EXPECTED_JWT_TTL_SECONDS) {
        return {
          verdict: 'deny',
          detail:
            `dev JWT expiry is ${ttl}s (~${minutes} min), expected ${EXPECTED_JWT_TTL_SECONDS}s. ` +
            `If this was deliberate, update EXPECTED_JWT_TTL_SECONDS, ACCEPTED.md and CLAUDE.md together`,
        };
      }
      return { verdict: 'allow', detail: `dev JWT expiry ${ttl}s (~${minutes} min), as documented` };
    },
  },
  {
    // Measures the accepted window rather than asserting a boundary: an
    // access token outlives the revocation of its refresh token.
    name: 'access-token-outlives-its-revocation',
    expect: 'allow',
    async run() {
      const { email, password } = creds();
      const deviceA = isolated();
      const deviceB = isolated();

      const a = await deviceA.auth.signInWithPassword({ email, password });
      const b = await deviceB.auth.signInWithPassword({ email, password });
      if (a.error || b.error) {
        return { verdict: 'skip', detail: `sign-in failed: ${(a.error || b.error).message}` };
      }

      const bSession = b.data.session;
      const secondsLeft = bSession.expires_at - Math.floor(Date.now() / 1000);

      // A signs out globally. NOTE: that stopped mirroring the app on
      // 2026-08-07 — F-123 changed `AuthService.signOut()` to
      // `{ scope: 'local' }`, so signing out in trippy no longer revokes any
      // other device. A **password change** is now the app's only global
      // revocation, and it is the path this measurement stands for. The global
      // signOut below is simply the cheapest way to produce the revocation
      // without changing the audit user's password (see the header).
      //
      // The distinction matters to the acceptance it feeds: the window is now
      // the gap after a password change specifically, which is the deliberate
      // "someone has my session" remedy, and therefore the case where an hour
      // is least defensible.
      const out = await deviceA.auth.signOut();
      if (out.error) return { verdict: 'skip', detail: `signOut failed: ${out.error.message}` };

      // B's refresh token should now be dead...
      const refreshed = await deviceB.auth.refreshSession({ refresh_token: bSession.refresh_token });
      const refreshDead = !!refreshed.error;

      // ...but its access token is a bearer JWT nobody checks against a list.
      const stillWriting = await fetch(`${DEV_URL}/rest/v1/profiles?id=eq.${bSession.user.id}`, {
        headers: {
          apikey: DEV_PUBLISHABLE_KEY,
          Authorization: `Bearer ${bSession.access_token}`,
        },
      });
      const readOk = stillWriting.ok;

      return {
        verdict: 'allow',
        detail: `refresh revoked=${refreshDead}; access token still accepted=${readOk}; ~${Math.round(secondsLeft / 60)} min of life remained`,
      };
    },
  },
];
