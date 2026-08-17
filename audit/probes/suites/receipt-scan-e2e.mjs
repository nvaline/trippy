// receipt-scan's boundary (AI receipt scanning), executed against dev.
//
// The whole point is a USER-callable paid endpoint that (a) admits only real
// signed-in users, not a bare publishable key, and (b) is rate-limited so it
// cannot be turned into a cost-DoS. Both are testable WITHOUT the OpenAI key:
// the auth check and the rate limit run before the paid call, and a valid call
// with no key configured returns `not_configured` — which is exactly the
// "reached the AI step" signal.
//
// Run: node audit/probes/suites/receipt-scan-e2e.mjs

import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const DEV_REF = 'iyajwrexifaeqqnkepvy';
const DEV_URL = `https://${DEV_REF}.supabase.co`;
const PUBLISHABLE = 'sb_publishable_rEN6iJin-cezdCfn705_8A_Z5iXShzT';
const FN = `${DEV_URL}/functions/v1/receipt-scan`;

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

// A real (tiny) decodable PNG data URL — passes the data:image/ + size gates.
const IMAGE =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const call = (authorization, body = { image: IMAGE }) =>
  fetch(FN, {
    method: 'POST',
    headers: { apikey: PUBLISHABLE, Authorization: authorization, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

try {
  await admin.from('receipt_scans').delete().eq('user_id', userId);

  // ---- a real user, under the limit, reaches the AI step -----------------
  // Robust to whether OPENAI_API_KEY is configured: without it the step
  // returns not_configured (503); with it, a 200 draft (a 1x1 pixel yields all
  // nulls). BOTH prove auth + rate-limit passed and the flow reached the AI
  // step — which is what this asserts. A 401/429 here would be the failure.
  {
    const res = await call(`Bearer ${accessToken}`);
    const body = await res.json().catch(() => ({}));
    const reachedAiStep =
      (res.status === 503 && body.error === 'not_configured') ||
      (res.status === 200 && Object.prototype.hasOwnProperty.call(body, 'description'));
    check('a signed-in user under the limit reaches the AI step', reachedAiStep, `${res.status} ${JSON.stringify(body).slice(0, 80)}`);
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

  // ---- the rate limit refuses past the ceiling ----------------------------
  {
    await admin.from('receipt_scans').delete().eq('user_id', userId);
    // Seed the window to the ceiling, then one more call must be refused
    // WITHOUT reaching the AI step (429, not not_configured).
    const rows = Array.from({ length: 20 }, () => ({ user_id: userId }));
    await admin.from('receipt_scans').insert(rows);
    const res = await call(`Bearer ${accessToken}`);
    const body = await res.json().catch(() => ({}));
    check('past the per-hour ceiling the call is rate-limited (429), not sent to the AI', res.status === 429 && body.error === 'rate_limited', `${res.status} ${body.error ?? ''}`);
  }
} finally {
  await admin.from('receipt_scans').delete().eq('user_id', userId);
  await authed.auth.signOut();
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
