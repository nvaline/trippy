// Round-9 password-reset enumeration probe. DEV ONLY (the harness enforces it).
//
// The client now renders one screen for both outcomes (F-133), and specs prove
// that. This probe covers the other half: **what the client is hiding**, at the
// API where the asymmetry actually lives.
//
// GoTrue short-circuits an address it does not recognise and only attempts
// delivery for one it does, so a delivery failure is reachable only for
// accounts that exist. That is the oracle. It is a property of Supabase, not of
// this app, so the app can only mask it — and masking that nobody re-measures
// is how a fix quietly stops being one.
//
// This probe therefore asserts the asymmetry is **still there**, and fails if
// it disappears. A failure here is good news, and means the mask is no longer
// load-bearing.
//
// Cost: one real `recover` call per address. The unknown one is short-circuited
// and sends nothing. The known one attempts delivery against a `.local` domain
// the sender rejects, so nothing reaches an inbox either. Both consume the
// project's email rate budget, so this suite is small on purpose.

import { readFileSync, existsSync } from 'node:fs';

const DEV_URL = 'https://iyajwrexifaeqqnkepvy.supabase.co';
const DEV_PUBLISHABLE_KEY = 'sb_publishable_rEN6iJin-cezdCfn705_8A_Z5iXShzT';

function auditEmail() {
  if (process.env.SUPABASE_AUDIT_EMAIL) return process.env.SUPABASE_AUDIT_EMAIL;
  if (!existsSync('.env.audit')) return null;
  for (const line of readFileSync('.env.audit', 'utf8').split('\n')) {
    const m = line.match(/^\s*SUPABASE_AUDIT_EMAIL\s*=\s*(.*)\s*$/);
    if (m) return m[1].trim();
  }
  return null;
}

/** The raw endpoint, not the SDK: the status and body are the evidence. */
async function recover(email) {
  const started = Date.now();
  const res = await fetch(`${DEV_URL}/auth/v1/recover`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: DEV_PUBLISHABLE_KEY },
    body: JSON.stringify({ email }),
  });
  const body = await res.text();
  return { status: res.status, body: body.slice(0, 200), ms: Date.now() - started };
}

export default [
  {
    name: 'reset-request-distinguishes-known-from-unknown-addresses',
    expect: 'allow',
    async run() {
      const known = auditEmail();
      if (!known) return { verdict: 'skip', detail: 'SUPABASE_AUDIT_EMAIL not available' };

      // Same domain, so the only difference is whether the account exists.
      const domain = known.slice(known.indexOf('@'));
      const unknown = `probe-definitely-not-registered-${Date.now()}${domain}`;

      const unknownRes = await recover(unknown);
      const knownRes = await recover(known);

      const differsByStatus = unknownRes.status !== knownRes.status;

      return {
        verdict: differsByStatus ? 'allow' : 'deny',
        detail: differsByStatus
          ? `oracle present at the API — unknown=${unknownRes.status} (${unknownRes.ms}ms), ` +
            `known=${knownRes.status} (${knownRes.ms}ms) ${knownRes.body}; ` +
            'the client masks this (F-133) and specs pin the masking'
          : `no status asymmetry — unknown=${unknownRes.status} (${unknownRes.ms}ms), ` +
            `known=${knownRes.status} (${knownRes.ms}ms). GoTrue may have changed; ` +
            "re-read F-133 — the client's masking may no longer be load-bearing",
      };
    },
  },
];
