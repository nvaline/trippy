// The demo-session Edge Function boundary (dev only).
//
// The function admits a STRANGER by design — the third caller shape after
// service-role (storage-sweep, push-sender) and user-JWT (receipt-scan) —
// so what this suite proves is the shape of what it hands out and refuses:
//
//   - a POST with the publishable key gets a token_hash, and NOTHING else —
//     no session, no refresh token, no user id;
//   - that hash exchanges, via verifyOtp, for a session that IS the protagonist
//     (the id in demo_accounts), and exchanges exactly once;
//   - every start is counted (funnel_counters.demo_start), which is the only
//     view anyone has of how much egress the portfolio is buying;
//   - a project with no protagonist row answers 503, not a token for nobody;
//   - a non-POST answers 405.
//
// The 429 path (2,000 starts/day) is not driven here — it would take 2,000
// calls — and is asserted structurally by demo-write-boundary.test.mjs on
// record_demo_start's ceiling. Needs `npm run demo:seed -- --project dev` to
// have run, and the function deployed to dev.
//
// Run: npm run audit:e2e:demo-session
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const DEV_PROJECT_REF = 'iyajwrexifaeqqnkepvy';
const DEV_URL = `https://${DEV_PROJECT_REF}.supabase.co`;
const DEV_PUBLISHABLE_KEY = 'sb_publishable_rEN6iJin-cezdCfn705_8A_Z5iXShzT';

if (process.env.SUPABASE_URL && !process.env.SUPABASE_URL.includes(DEV_PROJECT_REF)) {
  console.error('demo-session-e2e: SUPABASE_URL points somewhere that is not dev. Refusing to run.');
  process.exit(1);
}

const env = {};
for (const line of readFileSync('.env.audit', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z_0-9]+)\s*=\s*(.*?)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
}
if (!env.SUPABASE_SERVICE_ROLE_DEV) {
  console.error('demo-session-e2e: SUPABASE_SERVICE_ROLE_DEV missing from .env.audit.');
  process.exit(1);
}

let passed = 0;
let failed = 0;
function check(name, ok, detail = '') {
  if (ok) {
    passed++;
    console.log(`PASS  ${name}${detail ? ` — ${detail}` : ''}`);
  } else {
    failed++;
    console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const admin = createClient(DEV_URL, env.SUPABASE_SERVICE_ROLE_DEV, { auth: { persistSession: false, autoRefreshToken: false } });
function fresh() {
  return createClient(DEV_URL, DEV_PUBLISHABLE_KEY, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
}

/** What the signed-out browser client sends: the publishable key as both headers, no body. */
function callDemoSession(method = 'POST') {
  return fetch(`${DEV_URL}/functions/v1/demo-session`, {
    method,
    headers: { apikey: DEV_PUBLISHABLE_KEY, Authorization: `Bearer ${DEV_PUBLISHABLE_KEY}`, 'Content-Type': 'application/json' },
  });
}

async function demoStarts() {
  const { data } = await admin.from('funnel_counters').select('count').eq('event', 'demo_start');
  return (data ?? []).reduce((sum, row) => sum + row.count, 0);
}

console.log(`demo-session-e2e · dev (${DEV_PROJECT_REF})\n`);

const { data: protagonist } = await admin.from('demo_accounts').select('user_id, role').eq('role', 'protagonist').maybeSingle();
if (!protagonist) {
  console.error('demo-session-e2e: no protagonist row on dev — run `npm run demo:seed -- --project dev` first.');
  process.exit(1);
}

let restoreProtagonist = false;
try {
  const before = await demoStarts();

  // ---- the happy path -------------------------------------------------------
  const res = await callDemoSession();
  const body = await res.json().catch(() => ({}));
  check('POST with the publishable key answers 200', res.status === 200, `status ${res.status} ${JSON.stringify(body).slice(0, 120)}`);
  check('the body is a token_hash and nothing else', typeof body.token_hash === 'string' && Object.keys(body).length === 1, Object.keys(body).join(','));
  check('the start was counted', (await demoStarts()) === before + 1);

  const client = fresh();
  const { data: exchanged, error: exchangeError } = await client.auth.verifyOtp({ token_hash: body.token_hash, type: 'magiclink' });
  check('the hash exchanges for a session', !exchangeError && !!exchanged?.session, exchangeError?.message ?? '');
  check('the session IS the protagonist', exchanged?.session?.user?.id === protagonist.user_id);

  const again = fresh();
  const { data: twice, error: twiceError } = await again.auth.verifyOtp({ token_hash: body.token_hash, type: 'magiclink' });
  check('the same hash cannot be exchanged twice', !!twiceError && !twice?.session, twiceError?.message ?? '');
  await client.auth.signOut();

  // ---- refusals ---------------------------------------------------------------
  const get = await callDemoSession('GET');
  check('a GET is refused with 405', get.status === 405, `status ${get.status}`);

  // The browser preflight (F-334's class). This function got its CORS handler
  // the day it shipped, because /demo's first browser walk died without one —
  // receipt-scan was not so lucky and went eleven days broken. Asserted here so
  // both browser-called functions prove it against the DEPLOYED artifact, not
  // just in the static guard.
  {
    const res = await fetch(`${DEV_URL}/functions/v1/demo-session`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://localhost:4200',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'authorization, content-type',
      },
    });
    const allowOrigin = res.headers.get('access-control-allow-origin');
    check(
      'a browser preflight is answered, so the app can start a demo at all (F-334)',
      res.status === 204 && !!allowOrigin,
      `${res.status}, allow-origin: ${allowOrigin ?? 'MISSING'}`,
    );
  }

  // No protagonist → 503, never a token for nobody. Removed and restored
  // by re-read: a probe whose setup half-fails still satisfies its assertion.
  const { error: delError } = await admin.from('demo_accounts').delete().eq('user_id', protagonist.user_id);
  restoreProtagonist = !delError;
  const { data: gone } = await admin.from('demo_accounts').select('user_id').eq('role', 'protagonist').maybeSingle();
  check('setup: protagonist row removed (re-read)', !delError && !gone, delError?.message ?? '');
  const noProtagonist = await callDemoSession();
  const npBody = await noProtagonist.json().catch(() => ({}));
  check('with no protagonist the function answers 503 demo_unavailable', noProtagonist.status === 503 && npBody.error === 'demo_unavailable', `status ${noProtagonist.status}`);
  check('…and hands out no token', !('token_hash' in npBody));
} catch (err) {
  failed++;
  console.log(`FAIL  ${err.message}`);
} finally {
  if (restoreProtagonist) {
    const { error } = await admin.from('demo_accounts').insert({ user_id: protagonist.user_id, role: 'protagonist' });
    const { data: back } = await admin.from('demo_accounts').select('user_id').eq('role', 'protagonist').maybeSingle();
    check('cleanup: protagonist row restored (re-read)', !error && back?.user_id === protagonist.user_id, error?.message ?? '');
  }
  console.log(`\n${passed} passed, ${failed} failed of ${passed + failed}`);
  process.exit(failed > 0 ? 1 : 0);
}
