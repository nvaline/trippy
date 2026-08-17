// The push pipeline liveness alarm (F-300), executed against dev.
//
// Proves the two things a code read cannot settle:
//   1. ANON can call stalled_push_count — uptime.yml reads it with the
//      publishable key from CI, so if anon could not, the alarm is inert.
//   2. It COUNTS a settled notification the sender never wrote a run row for
//      (the fail-open outage's fingerprint), and EXCLUDES a legitimately
//      F-296-throttled burst-follow (or the alarm cries wolf on every rapid
//      pair).
//
// The probe drives the REAL pipeline (insert a notification -> trigger ->
// sender -> push_send_runs), then removes a run row to simulate the sender
// never having been reached — which is exactly what a broken vault does. It
// calls the RPC with p_grace_minutes=0 so its own fresh rows are eligible.
//
// Run: node audit/probes/suites/push-health-e2e.mjs

import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const DEV_REF = 'iyajwrexifaeqqnkepvy';
const DEV_URL = `https://${DEV_REF}.supabase.co`;
const DEV_PUBLISHABLE_KEY = 'sb_publishable_rEN6iJin-cezdCfn705_8A_Z5iXShzT';

if (process.env.SUPABASE_URL && !process.env.SUPABASE_URL.includes(DEV_REF)) {
  console.error('push-health-e2e: SUPABASE_URL is not dev. Refusing to run.');
  process.exit(1);
}

const env = {};
for (const line of readFileSync('.env.audit', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z_0-9]+)\s*=\s*(.*?)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
}
if (!env.SUPABASE_SERVICE_ROLE_DEV) {
  console.error('push-health-e2e: SUPABASE_SERVICE_ROLE_DEV missing from .env.audit.');
  process.exit(1);
}

let passed = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) { passed++; console.log(`PASS  ${name}${detail ? ` — ${detail}` : ''}`); }
  else { failed++; console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const admin = createClient(DEV_URL, env.SUPABASE_SERVICE_ROLE_DEV, { auth: { persistSession: false } });
const anon = createClient(DEV_URL, DEV_PUBLISHABLE_KEY, { auth: { persistSession: false } });

const MARK = '[push-health]';
// Two distinct profiles for the actor/recipient (any two dev users).
const { data: users } = await admin.from('profiles').select('id').limit(2);
if (!users || users.length < 2) { console.error('need >=2 profiles on dev'); process.exit(1); }
const RECIPIENT = users[0].id;
const ACTOR = users[1].id;

// Fresh notifications are eligible with grace 0; a 1h window scopes the count.
const stalled = async () => {
  const { data, error } = await anon.rpc('stalled_push_count', { p_hours: 1, p_grace_minutes: 0 });
  if (error) throw error;
  return data;
};

/** Insert a notification and wait until the sender has written its run row (or timeout). */
async function insertAndAwaitRun(body, actorId) {
  const { data: n } = await admin
    .from('notifications')
    .insert({ recipient_id: RECIPIENT, actor_id: actorId, body: `${MARK} ${body}` })
    .select('id')
    .single();
  for (let i = 0; i < 10; i++) {
    await sleep(1500);
    const { data: runs } = await admin.from('push_send_runs').select('id').eq('notification_id', n.id);
    if ((runs ?? []).length > 0) return { id: n.id, ranWithinWindow: true };
  }
  return { id: n.id, ranWithinWindow: false };
}

const created = [];
try {
  // ---- anon can read it (the whole point) --------------------------------
  const base = await stalled();
  check('ANON can call stalled_push_count — the uptime alarm can read it', typeof base === 'number', `baseline=${base}`);

  // ---- detection: a settled notification with no run row is counted ------
  {
    const n3 = await insertAndAwaitRun('lone stalled', ACTOR);
    created.push(n3.id);
    check('setup: the sender wrote a run row for the lone notification', n3.ranWithinWindow);
    // Simulate the fail-open outage: the run row is gone (sender never reached).
    await admin.from('push_send_runs').delete().eq('notification_id', n3.id);
    const after = await stalled();
    check('a settled notification with no run row is COUNTED (the outage fingerprint)', after === base + 1, `${base} -> ${after}`);
    // Reset for an isolated throttle assertion.
    await admin.from('notifications').delete().eq('id', n3.id);
    created.pop();
    const reset = await stalled();
    check('removing it drops the count back', reset === base, `${reset}`);
  }

  // ---- throttle-exclusion: a burst-follow must NOT count ------------------
  {
    // N1 then N2, same actor->recipient, back to back (within the 10s window).
    const { data: n1row } = await admin
      .from('notifications')
      .insert({ recipient_id: RECIPIENT, actor_id: ACTOR, body: `${MARK} pair first` })
      .select('id')
      .single();
    const { data: n2row } = await admin
      .from('notifications')
      .insert({ recipient_id: RECIPIENT, actor_id: ACTOR, body: `${MARK} pair second (throttled)` })
      .select('id')
      .single();
    created.push(n1row.id, n2row.id);

    // Let the pipeline settle: N1 reaches the sender; N2's webhook throttles
    // it (same pair within 10s) so it never does.
    await sleep(9000);
    const { data: n2runs } = await admin.from('push_send_runs').select('id').eq('notification_id', n2row.id);
    check('the burst-follow (N2) was throttled — the sender never ran, so it has no run row', (n2runs ?? []).length === 0);

    // Make N1 also lack a run row, so the ONLY thing keeping N2 out of the
    // count is the throttle exclusion, not a surviving run row.
    await admin.from('push_send_runs').delete().eq('notification_id', n1row.id);
    const after = await stalled();
    check(
      'both lack a run row, but only N1 counts — N2 is excluded as a throttled burst-follow',
      after === base + 1,
      `${base} -> ${after} (expected +1, not +2)`,
    );
  }
} finally {
  for (const id of created) {
    await admin.from('push_send_runs').delete().eq('notification_id', id);
    await admin.from('notifications').delete().eq('id', id);
  }
  await admin.from('notifications').delete().like('body', `${MARK}%`);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
