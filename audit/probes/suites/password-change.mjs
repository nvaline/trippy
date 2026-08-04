// Round-9 password-change probes. DEV ONLY (the harness enforces it).
//
// These pin the two halves of F-131 that live outside the app's code:
//
//  - **Secure password change** is a Supabase dashboard setting, so nothing in
//    this repo records whether it is on. It was turned on for both projects on
//    2026-08-03; if someone turns it off, the only in-app defence left is a
//    form field, which an attacker holding a session simply does not use. This
//    probe is the tripwire.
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

function isolated() {
  return createClient(DEV_URL, DEV_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

export default [
  {
    // The setting this probe guards is what actually stops someone holding a
    // stolen session from taking the account. The in-app current-password
    // field is a label on the door; this is the lock.
    name: 'password-change-requires-reauthentication',
    expect: 'deny',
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

      if (code === 'reauthentication_needed') {
        return {
          verdict: 'deny',
          detail: 'GoTrue refused updateUser({password}) — "Secure password change" is ON',
        };
      }

      // A fresh sign-in is itself recent, so some configurations let it
      // through; `same_password` proves the request reached the change logic,
      // i.e. no reauthentication was demanded.
      return {
        verdict: 'allow',
        detail:
          code === 'same_password'
            ? 'reached the change logic without reauthentication — "Secure password change" appears OFF'
            : `unexpected: code=${code ?? '(none)'} msg=${JSON.stringify(res.error?.message ?? 'no error')}`,
      };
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

      // A signs out globally, which is what AuthService.signOut() does and
      // what a password change also triggers.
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
