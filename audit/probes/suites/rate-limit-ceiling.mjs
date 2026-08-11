#!/usr/bin/env node
// How many wrong passwords GoTrue accepts before it says stop. DEV ONLY.
//
// F-139's second half. The finding records "33 consecutive wrong-password
// attempts before a per-IP over_request_rate_limit 429" — a number measured
// once, some time ago, against a service that has shipped a great deal since.
// Choosing a rate limit against a remembered number is how you end up tuning
// something that already changed.
//
// ## Why this is NOT in the probe suite, and not in CI
//
// It deliberately exhausts the project's auth rate-limit budget. Anything else
// authenticating against dev in the following minutes — the other probe suites,
// the e2e suites, `ng serve` in another window — gets 429s that look like
// unrelated failures. A check with that blast radius must be run on purpose, by
// someone who knows they are doing it — so it is excluded from the default
// suite and carries its own alias (`npm run audit:rate-limit`, deliberately not
// `audit:probe:*`) rather than being swept up by a run of everything.
//
// ## What it is measuring, precisely
//
// Attempts are made against an address that DOES NOT EXIST, deliberately. A
// nonexistent account and a wrong password are the same 400 `invalid_credentials`
// to a caller — GoTrue does not distinguish them, which is F-133's
// non-enumeration property working as designed — so this measures the limit
// without touching a real account's state. It also means the run cannot
// accidentally trip a future per-account lockout and report that as the per-IP
// ceiling.

import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';

const DEV_PROJECT_REF = 'iyajwrexifaeqqnkepvy';
const DEV_URL = `https://${DEV_PROJECT_REF}.supabase.co`;
const DEV_PUBLISHABLE_KEY = 'sb_publishable_rEN6iJin-cezdCfn705_8A_Z5iXShzT';

// Hard cap. If the limit is genuinely higher than this, that is the finding —
// keep the number, do not raise the cap and go again.
const MAX_ATTEMPTS = 120;

if (process.env.SUPABASE_URL && process.env.SUPABASE_URL !== DEV_URL) {
  console.error(`refusing to run: SUPABASE_URL points at ${process.env.SUPABASE_URL}, not dev.`);
  process.exit(2);
}

const client = createClient(DEV_URL, DEV_PUBLISHABLE_KEY, { auth: { persistSession: false } });
const email = `audit-ratelimit-${randomUUID()}@trippy.local`;

console.log(`rate-limit ceiling · dev (${DEV_PROJECT_REF})`);
console.log(`  attempting sign-in as a nonexistent address, wrong password, until refused`);
console.log(`  this WILL rate-limit dev auth for a few minutes — nothing else should be running\n`);

const started = Date.now();
let attempts = 0;
let ceiling = null;
let lastCode = null;

while (attempts < MAX_ATTEMPTS) {
  attempts += 1;
  const { error } = await client.auth.signInWithPassword({ email, password: `wrong-${attempts}` });

  if (!error) {
    console.error(`  attempt ${attempts}: SUCCEEDED, which should be impossible for a nonexistent address`);
    process.exit(1);
  }

  lastCode = error.code ?? `status ${error.status}`;

  if (error.code === 'over_request_rate_limit' || error.status === 429) {
    ceiling = attempts;
    break;
  }

  if (error.code !== 'invalid_credentials') {
    console.log(`  attempt ${attempts}: unexpected ${lastCode} — ${error.message}`);
  }
}

const seconds = ((Date.now() - started) / 1000).toFixed(1);

if (ceiling === null) {
  console.log(`\n  NO LIMIT REACHED in ${attempts} attempts over ${seconds}s (last: ${lastCode}).`);
  console.log(`  That is the measurement — a login form that tolerates ${attempts}+ guesses per IP.`);
  process.exit(0);
}

console.log(`\n  refused on attempt ${ceiling} after ${seconds}s (${lastCode}).`);
console.log(`\n  Record this number in CLAUDE.md's auth configuration table. It is the whole`);
console.log(`  basis for choosing a limit, and a remembered number is not a measurement.`);
