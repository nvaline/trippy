// receipt-scan's boundary (AI receipt scanning), executed against dev.
//
// The whole point is a USER-callable paid endpoint that (a) admits only real
// signed-in users, not a bare publishable key, and (b) is metered so it cannot
// be turned into a cost-DoS. Both are testable WITHOUT the OpenAI key: the auth
// check and the meter run before the paid call, and a valid call with a key
// configured returns a draft (a 1x1 pixel yields nulls) — either way it "reached
// the AI step".
//
// The meter is F-301's fix: an atomic, advisory-locked, service-role-only RPC
// (record_receipt_scan) enforcing a per-user hourly ceiling AND a project-wide
// 24h ceiling. Those two limits and the grant are tested against the RPC
// directly (via the service-role client), so they cost no OpenAI call.
//
// The concurrent-burst check here is a runtime SANITY check (the meter never
// admits more than the ceiling), NOT the atomicity proof: without a widened
// window the pooler serializes these fast statements, so a racy meter also
// reads exactly the ceiling (measured — audit/fixes/2026-08-17.md). The
// advisory lock's presence is pinned statically by
// scripts/receipt-scan-meter.test.mjs; that is the guard that catches its
// removal.
//
// Run: node audit/probes/suites/receipt-scan-e2e.mjs

import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const DEV_REF = 'iyajwrexifaeqqnkepvy';
const DEV_URL = `https://${DEV_REF}.supabase.co`;
const PUBLISHABLE = 'sb_publishable_rEN6iJin-cezdCfn705_8A_Z5iXShzT';
const FN = `${DEV_URL}/functions/v1/receipt-scan`;

// The meter's own ceilings — must match the migration's constants.
const MAX_PER_USER_HOUR = 5;
const MAX_GLOBAL_DAY = 300;

if (process.env.SUPABASE_URL && !process.env.SUPABASE_URL.includes(DEV_REF)) {
  console.error('receipt-scan-e2e: SUPABASE_URL is not dev. Refusing to run.');
  process.exit(1);
}

const env = {};
for (const line of readFileSync('.env.audit', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z_0-9]+)\s*=\s*(.*?)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
}

let passed = 0, failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) { passed++; console.log(`PASS  ${name}${detail ? ` — ${detail}` : ''}`); }
  else { failed++; console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`); }
};

const admin = createClient(DEV_URL, env.SUPABASE_SERVICE_ROLE_DEV, { auth: { persistSession: false } });
const authed = createClient(DEV_URL, PUBLISHABLE, { auth: { persistSession: false } });
const { data: signIn, error: authErr } = await authed.auth.signInWithPassword({
  email: env.DEV_USER_1_EMAIL,
  password: env.DEV_USER_1_PASSWORD,
});
if (authErr || !signIn.session) { console.error(`sign-in failed: ${authErr?.message}`); process.exit(1); }
const userId = signIn.user.id;
const accessToken = signIn.session.access_token;

// A second profile id to attribute the global-cap seed to, so the caller can
// stay under the per-user ceiling while the project total is over the global one.
const { data: others } = await admin.from('profiles').select('id').neq('id', userId).limit(1);
const otherId = others?.[0]?.id ?? null;

// A real (tiny) decodable PNG data URL — passes the data:image/ + size gates.
const IMAGE =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const call = (authorization, body = { image: IMAGE }) =>
  fetch(FN, {
    method: 'POST',
    headers: { apikey: PUBLISHABLE, Authorization: authorization, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

// Clear the meter table so every count below is deterministic (dev only — the
// table holds nothing but rate-limit bookkeeping).
const clearAll = () => admin.from('receipt_scans').delete().gt('scanned_at', '2000-01-01');
const seed = (id, n) => admin.from('receipt_scans').insert(Array.from({ length: n }, () => ({ user_id: id })));

try {
  await clearAll();

  // ---- the browser can reach it at all (F-334) ----------------------------
  //
  // FIRST, because it is the assertion whose absence let a broken feature ship
  // and stay shipped for eleven days. Everything below this point runs from
  // Node, and **Node does not preflight** — so every one of those checks passed
  // against a function no browser could call. The client invokes this through
  // `functions.invoke`, which sends an Authorization header, which is not
  // CORS-safelisted, which forces an OPTIONS preflight that carries no
  // credentials. Before the fix the function's own caller check answered that
  // preflight with 401 and the browser never sent the real request.
  //
  // This issues exactly what a browser issues. It proves the DEPLOYED artifact
  // answers — which the static guard (scripts/function-cors.test.mjs) cannot.
  {
    const res = await fetch(FN, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://itrippy.net',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'authorization, content-type',
      },
    });
    const allowOrigin = res.headers.get('access-control-allow-origin');
    check(
      'a browser preflight is answered, so the app can call this at all (F-334)',
      res.status === 204 && !!allowOrigin,
      `${res.status}, allow-origin: ${allowOrigin ?? 'MISSING'}`,
    );
  }

  // ---- a real user, under the limits, reaches the AI step ----------------
  // Robust to whether OPENAI_API_KEY is configured: without it the step
  // returns not_configured (503); with it, a 200 draft (a 1x1 pixel yields all
  // nulls). BOTH prove auth + meter passed and the flow reached the AI step.
  {
    const res = await call(`Bearer ${accessToken}`);
    const body = await res.json().catch(() => ({}));
    const reachedAiStep =
      (res.status === 503 && body.error === 'not_configured') ||
      (res.status === 200 && Object.prototype.hasOwnProperty.call(body, 'description'));
    check('a signed-in user under the limits reaches the AI step', reachedAiStep, `${res.status} ${JSON.stringify(body).slice(0, 80)}`);
  }

  // ---- a bare publishable key is NOT a user -> 401 ------------------------
  {
    const res = await call(`Bearer ${PUBLISHABLE}`);
    const body = await res.json().catch(() => ({}));
    check('the publishable key alone is refused — only real users may scan', res.status === 401, `${res.status} ${body.error ?? ''}`);
  }

  // ---- a bad image is rejected before any spend --------------------------
  {
    const res = await call(`Bearer ${accessToken}`, { image: 'not-a-data-url' });
    const body = await res.json().catch(() => ({}));
    check('a non-image body is refused (bad_image), no AI call', res.status === 400 && body.error === 'bad_image', `${res.status} ${body.error ?? ''}`);
  }

  // ---- past the per-user ceiling the Edge call is rate-limited ------------
  {
    await clearAll();
    await seed(userId, MAX_PER_USER_HOUR); // fill the caller's window to the ceiling
    const res = await call(`Bearer ${accessToken}`);
    const body = await res.json().catch(() => ({}));
    check(`past the per-user ceiling (${MAX_PER_USER_HOUR}/hr) the call is rate-limited (429), not sent to the AI`, res.status === 429 && body.error === 'rate_limited', `${res.status} ${body.error ?? ''}`);
  }

  // ---- the meter is atomic: a concurrent burst can't exceed the ceiling ----
  // The load-bearing F-301 proof. The old count-then-insert let a parallel
  // burst all read the count before any inserted; the advisory-locked RPC
  // admits EXACTLY the ceiling and no more.
  {
    await clearAll();
    const verdicts = await Promise.all(
      Array.from({ length: MAX_PER_USER_HOUR * 2 }, () =>
        admin.rpc('record_receipt_scan', { p_user_id: userId }).then((r) => r.data),
      ),
    );
    const admitted = verdicts.filter((v) => v === 'ok').length;
    check(`a concurrent burst never exceeds the per-user ceiling (atomic meter)`, admitted === MAX_PER_USER_HOUR, `${admitted} of ${MAX_PER_USER_HOUR * 2} admitted`);
  }

  // ---- the global 24h ceiling refuses even a fresh user -------------------
  {
    await clearAll();
    if (otherId) {
      await seed(otherId, MAX_GLOBAL_DAY); // project total at the ceiling, none of it the caller's
      const { data: verdict } = await admin.rpc('record_receipt_scan', { p_user_id: userId });
      check(`past the project-wide ${MAX_GLOBAL_DAY}/24h ceiling the meter refuses a fresh user (global_limited)`, verdict === 'global_limited', String(verdict));
    } else {
      check('the project-wide ceiling is enforced (needs a second dev profile to seed)', false, 'only one profile in dev — cannot attribute the global seed');
    }
  }

  // ---- a signed-in user cannot call the meter directly (grief-DoS gate) ----
  // record_receipt_scan is service-role only precisely because it is the
  // global-cap gate: a client that could call it could burn the shared ceiling
  // to zero for everyone. EXECUTE is revoked from authenticated.
  {
    const { data, error } = await authed.rpc('record_receipt_scan', { p_user_id: userId });
    check('a signed-in user is refused EXECUTE on the meter RPC (service-role only)', !!error && data == null, error?.message ?? `data=${JSON.stringify(data)}`);
  }
} finally {
  await clearAll();
  await authed.auth.signOut();
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
