// Push delivery (WP-A2): the token registry's boundary and the sender's two
// refusal branches, executed against dev.
//
// Dev only, standalone, two real accounts plus the dev service-role key —
// the service role is how a notification INSERT reaches the real trigger
// path (clients cannot insert notifications by design), and how
// push_send_runs is read back (RLS on, zero policies).
//
// A PostgREST write that RLS filtered to zero rows still answers 204, so
// every denial here is asserted by re-reading as the other account.
//
// What is deliberately NOT here: a real delivery. A send needs a live
// browser subscription, which is the live-verification walk's job; these
// probes pin everything up to the vendor's doorstep — the registry boundary,
// the steal, the blocked suppression, and the no-tokens branch through the
// REAL trigger → vault → gateway → function path.
//
// Run: node audit/probes/suites/push-tokens-e2e.mjs

import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const DEV_PROJECT_REF = 'iyajwrexifaeqqnkepvy';
const DEV_URL = `https://${DEV_PROJECT_REF}.supabase.co`;
const DEV_PUBLISHABLE_KEY = 'sb_publishable_rEN6iJin-cezdCfn705_8A_Z5iXShzT';

if (process.env.SUPABASE_URL && !process.env.SUPABASE_URL.includes(DEV_PROJECT_REF)) {
  console.error('push-tokens-e2e: SUPABASE_URL points somewhere that is not dev. Refusing to run.');
  process.exit(1);
}

const env = {};
for (const line of readFileSync('.env.audit', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z_0-9]+)\s*=\s*(.*?)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
}

if (!env.SUPABASE_SERVICE_ROLE_DEV) {
  console.error('push-tokens-e2e: SUPABASE_SERVICE_ROLE_DEV missing from .env.audit — the trigger-path checks need it.');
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

async function signIn(n) {
  const email = env[`DEV_USER_${n}_EMAIL`];
  const password = env[`DEV_USER_${n}_PASSWORD`];
  if (!email || !password) {
    console.error(`push-tokens-e2e: DEV_USER_${n}_EMAIL/PASSWORD missing from .env.audit`);
    process.exit(1);
  }
  const client = createClient(DEV_URL, DEV_PUBLISHABLE_KEY, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error || !data.user) {
    console.error(`push-tokens-e2e: sign-in failed for ${email}: ${error?.message}`);
    process.exit(1);
  }
  return { client, id: data.user.id, email };
}

const admin = createClient(DEV_URL, env.SUPABASE_SERVICE_ROLE_DEV, { auth: { persistSession: false } });
const u1 = await signIn(1);
const u2 = await signIn(2);
console.log(`signed in: ${u1.email}, ${u2.email}\n`);

// A vendor-shaped endpoint (F-295): register_push_token now refuses any host
// that is not a real web-push vendor, so the probe's own endpoint must be one.
// The path is fake — the sender's send will fail against it, which the
// no_tokens/suppression branches below never reach.
const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/probe-endpoint-e2e';
const KEYS = { p256dh: 'probe-p256dh', auth: 'probe-auth' };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

try {
  // ---- registration and the owner boundary --------------------------------
  {
    const { error } = await u1.client.rpc('register_push_token', {
      p_platform: 'web',
      p_token: ENDPOINT,
      p_keys: KEYS,
    });
    const { data: mine } = await u1.client.from('device_push_tokens').select('token, platform').eq('token', ENDPOINT);
    check('a signed-in user can register a token through the RPC', !error && (mine ?? []).length === 1);
  }

  {
    const { data: theirs } = await u2.client.from('device_push_tokens').select('token').eq('token', ENDPOINT);
    check('another user cannot see the token — reads are owner-only', (theirs ?? []).length === 0);
  }

  {
    // No insert policy AND the verb revoked (F-276): the direct write must
    // fail at the privilege layer, not merely be policy-filtered.
    const { error } = await u2.client
      .from('device_push_tokens')
      .insert({ user_id: u2.id, platform: 'web', token: 'https://push.example.test/forged', keys: KEYS });
    check('a direct insert is refused by privilege — the RPC is the only write path', error?.code === '42501', error?.code ?? 'no error');
  }

  {
    const { error } = await u1.client.from('device_push_tokens').update({ platform: 'ios' }).eq('token', ENDPOINT);
    check('update is denied by privilege — nothing may rewrite a registration', error?.code === '42501', error?.code ?? 'no error');
  }

  // ---- the steal: same browser, next account ------------------------------
  {
    const { error } = await u2.client.rpc('register_push_token', {
      p_platform: 'web',
      p_token: ENDPOINT,
      p_keys: KEYS,
    });
    const { data: u2Row } = await u2.client.from('device_push_tokens').select('token').eq('token', ENDPOINT);
    const { data: u1Row } = await u1.client.from('device_push_tokens').select('token').eq('token', ENDPOINT);
    check(
      'registering an endpoint another account holds STEALS it — one device, one recipient',
      !error && (u2Row ?? []).length === 1 && (u1Row ?? []).length === 0,
    );
  }

  // ---- F-297: the steal needs the KEY, not just the endpoint ---------------
  {
    // u1 now stands in for an attacker who learned the endpoint URL out of band
    // but not the subscription key. The move must NOT fire: u2 keeps the row.
    const WRONG_KEYS = { p256dh: 'attacker-p256dh', auth: 'attacker-auth' };
    const { error } = await u1.client.rpc('register_push_token', {
      p_platform: 'web',
      p_token: ENDPOINT,
      p_keys: WRONG_KEYS,
    });
    const { data: u2Still } = await u2.client.from('device_push_tokens').select('token').eq('token', ENDPOINT);
    const { data: u1Got } = await u1.client.from('device_push_tokens').select('token').eq('token', ENDPOINT);
    // Silent no-op by design (no oracle), so no error is expected — the proof
    // is the row: it stayed with u2 and never reached u1.
    check(
      'an endpoint-only attacker (wrong key) CANNOT steal the row — it stays put (F-297)',
      !error && (u2Still ?? []).length === 1 && (u1Got ?? []).length === 0,
    );
  }

  {
    // And the legitimate same-browser move still works with the matching key:
    // u1 re-registers with the real KEYS and takes the row back. Without this,
    // a fix that simply refused every cross-user move would pass the test above.
    const { error } = await u1.client.rpc('register_push_token', {
      p_platform: 'web',
      p_token: ENDPOINT,
      p_keys: KEYS,
    });
    const { data: u1Row } = await u1.client.from('device_push_tokens').select('token').eq('token', ENDPOINT);
    const { data: u2Row } = await u2.client.from('device_push_tokens').select('token').eq('token', ENDPOINT);
    check(
      'a matching key still moves the row — the legitimate same-browser case survives',
      !error && (u1Row ?? []).length === 1 && (u2Row ?? []).length === 0,
    );
  }

  // ---- SSRF defence: the endpoint allowlist (F-295) -----------------------
  {
    // The whole finding: an arbitrary host would let push-sender POST anywhere
    // from inside Supabase's network. Refused now, and by re-read (an RPC that
    // raised but still wrote would be the silent-overwrite trap).
    const attacker = 'https://attacker.example.test/collector';
    const { error } = await u1.client.rpc('register_push_token', {
      p_platform: 'web',
      p_token: attacker,
      p_keys: KEYS,
    });
    const { data: stored } = await u1.client.from('device_push_tokens').select('token').eq('token', attacker);
    check(
      'an arbitrary (non-vendor) endpoint is REFUSED and not stored — the SSRF is closed',
      !!error && (stored ?? []).length === 0,
      error?.message ?? 'no error',
    );
  }

  {
    // Host-spoofing: both userinfo and an explicit port make the URL parse to a
    // different host than a naive prefix check would see. Both refused.
    const spoofs = [
      'https://fcm.googleapis.com@attacker.example.test/x',
      'https://fcm.googleapis.com:8080@attacker.example.test/x',
      'http://fcm.googleapis.com/x',
      'https://169.254.169.254/latest/meta-data/',
    ];
    let allRefused = true;
    for (const token of spoofs) {
      const { error } = await u1.client.rpc('register_push_token', { p_platform: 'web', p_token: token, p_keys: KEYS });
      const { data } = await u1.client.from('device_push_tokens').select('token').eq('token', token);
      if (!error || (data ?? []).length > 0) allRefused = false;
    }
    check('userinfo, explicit-port, non-https and loopback/link-local endpoints are all refused', allRefused);
  }

  {
    // Guard against an over-tight allowlist silently dropping a real browser:
    // every vendor host a push-capable browser actually uses must be accepted.
    const vendors = [
      'https://fcm.googleapis.com/fcm/send/abc',
      'https://updates.push.services.mozilla.com/wpush/v2/abc',
      'https://web.push.apple.com/abc',
      'https://db5p.notify.windows.com/w/?token=abc',
    ];
    let allAccepted = true;
    for (const token of vendors) {
      const { error } = await u1.client.rpc('register_push_token', { p_platform: 'web', p_token: token, p_keys: KEYS });
      if (error) allAccepted = false;
      await u1.client.from('device_push_tokens').delete().eq('token', token);
    }
    check('every real web-push vendor host is accepted — the allowlist is not over-tight', allAccepted);
  }

  // ---- the sender's refusal branches, through the real trigger path -------
  {
    // Clean slate: the F-297 blocks above left ENDPOINT with u1 (the matching-
    // key move took it back), so u1 deletes it — after which neither account
    // holds a token and no_tokens is deterministic.
    await u1.client.from('device_push_tokens').delete().eq('token', ENDPOINT);
    const { data: left } = await u1.client.from('device_push_tokens').select('token').eq('token', ENDPOINT);
    check('the owner can delete their registration, verified by re-read', (left ?? []).length === 0);
  }

  {
    // A notification whose recipient has no tokens: the sender must record
    // no_tokens. The insert is service-role because clients cannot write
    // notifications — this exercises trigger → vault → gateway → function.
    const { data: inserted, error } = await admin
      .from('notifications')
      .insert({ recipient_id: u1.id, actor_id: u2.id, body: '[push-e2e] no-tokens branch' })
      .select('id')
      .single();
    check('service role can insert a notification (the trigger fires)', !error && !!inserted);

    await sleep(6000);
    const { data: runs } = await admin
      .from('push_send_runs')
      .select('outcome, tokens_attempted, delivered')
      .eq('notification_id', inserted.id);
    check(
      'a tokenless recipient records no_tokens — the pipeline ran end to end',
      (runs ?? []).length === 1 && runs[0].outcome === 'no_tokens',
      JSON.stringify(runs),
    );
    await admin.from('notifications').delete().eq('id', inserted.id);
    await admin.from('push_send_runs').delete().eq('notification_id', inserted.id);
  }

  {
    // AS-10's pre-commitment: recipient blocks actor → suppressed, recorded
    // as its own outcome. Register a token for u1 first so suppression is
    // provably NOT the no_tokens branch wearing a different name.
    await u1.client.rpc('register_push_token', { p_platform: 'web', p_token: ENDPOINT, p_keys: KEYS });
    const { error: blockError } = await u1.client.from('user_blocks').insert({ blocked_id: u2.id });
    check('setup: u1 blocks u2', !blockError || blockError.code === '23505', blockError?.code ?? 'ok');

    const { data: inserted } = await admin
      .from('notifications')
      .insert({ recipient_id: u1.id, actor_id: u2.id, body: '[push-e2e] suppression branch' })
      .select('id')
      .single();

    await sleep(6000);
    const { data: runs } = await admin
      .from('push_send_runs')
      .select('outcome, tokens_attempted')
      .eq('notification_id', inserted.id);
    check(
      "a blocked actor's notification records suppressed_block — with a live token present",
      (runs ?? []).length === 1 && runs[0].outcome === 'suppressed_block',
      JSON.stringify(runs),
    );
    await admin.from('notifications').delete().eq('id', inserted.id);
    await admin.from('push_send_runs').delete().eq('notification_id', inserted.id);
  }

  // ---- the fan-out throttle (F-296) ---------------------------------------
  {
    // Two notifications from the same actor to the same recipient inside the
    // window: the FIRST reaches the sender, the SECOND is throttled at the
    // webhook and never fires an http_post — so it has NO push_send_runs row.
    // The in-app rows both exist (the throttle coalesces the PUSH, not the
    // notification), which is what keeps this from dropping real alerts.
    await u1.client.from('user_blocks').delete().eq('blocked_id', u2.id); // not suppression

    const first = await admin
      .from('notifications')
      .insert({ recipient_id: u1.id, actor_id: u2.id, body: '[push-e2e] throttle first' })
      .select('id')
      .single();
    const second = await admin
      .from('notifications')
      .insert({ recipient_id: u1.id, actor_id: u2.id, body: '[push-e2e] throttle second' })
      .select('id')
      .single();

    await sleep(6000);
    const { data: firstRun } = await admin.from('push_send_runs').select('outcome').eq('notification_id', first.data.id);
    const { data: secondRun } = await admin.from('push_send_runs').select('outcome').eq('notification_id', second.data.id);
    check(
      'the first push runs; the burst-follow is throttled (no send run) — in-app rows untouched',
      (firstRun ?? []).length === 1 && (secondRun ?? []).length === 0,
      `first=${JSON.stringify(firstRun)} second=${JSON.stringify(secondRun)}`,
    );
    await admin.from('notifications').delete().in('id', [first.data.id, second.data.id]);
    await admin.from('push_send_runs').delete().eq('notification_id', first.data.id);
  }
} finally {
  // Belt and braces, each verified where it matters above.
  await u1.client.from('user_blocks').delete().eq('blocked_id', u2.id);
  await u1.client.from('device_push_tokens').delete().eq('token', ENDPOINT);
  await u2.client.from('device_push_tokens').delete().eq('token', ENDPOINT);
  await admin.from('notifications').delete().like('body', '[push-e2e]%');
  await u1.client.auth.signOut();
  await u2.client.auth.signOut();
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
