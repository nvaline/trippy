// The demo account is read-only, proven by attempting every kind of write
// (dev only).
//
// Demo mode signs every portfolio visitor in as one shared account. Its
// read-only-ness is server-side — the deny_demo_writes trigger on every public
// table, six storage policies, and explicit checks in delete_my_account and the
// receipt-scan meter — and reading those is not proof (House rule: only the
// live database proves a policy). This suite signs in AS the demo account, the
// way a visitor does (through the demo-session function), and tries:
//
//   direct table writes · every kind of write RPC, including the ones that
//   bypass RLS · storage uploads · the theme write the client is meant to skip
//   · a stranger planting a friend request on the demo uid · the paid
//   receipt-scan call · a cast member signing in.
//
// Each refusal is RE-READ: PostgREST answers 204 for an update RLS filtered to
// zero rows, so "no error" is not "nothing changed" and "error" is not "nothing
// changed" either. Reads are asserted too — a demo that cannot write AND
// cannot see anything would pass a refusal-only suite.
//
// Fail-first (manual, recorded in audit/fixes/): drop the trigger on ONE table
// on dev, run this, watch that table's check go red, restore it.
//
// Needs `npm run demo:seed -- --project dev`, and demo-session + receipt-scan
// deployed to dev. DEV_USER_1 plays the stranger.
//
// Run: npm run audit:e2e:demo
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const DEV_PROJECT_REF = 'iyajwrexifaeqqnkepvy';
const DEV_URL = `https://${DEV_PROJECT_REF}.supabase.co`;
const DEV_PUBLISHABLE_KEY = 'sb_publishable_rEN6iJin-cezdCfn705_8A_Z5iXShzT';

if (process.env.SUPABASE_URL && !process.env.SUPABASE_URL.includes(DEV_PROJECT_REF)) {
  console.error('demo-e2e: SUPABASE_URL points somewhere that is not dev. Refusing to run.');
  process.exit(1);
}

const env = {};
for (const line of readFileSync('.env.audit', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z_0-9]+)\s*=\s*(.*?)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
}
for (const key of ['SUPABASE_SERVICE_ROLE_DEV', 'DEV_USER_1_EMAIL', 'DEV_USER_1_PASSWORD']) {
  if (!env[key]) {
    console.error(`demo-e2e: ${key} missing from .env.audit.`);
    process.exit(1);
  }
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

/** The refusal the boundary raises, whichever layer answered. */
function isDemoRefusal(error) {
  if (!error) return false;
  const text = `${error.message ?? ''} ${error.hint ?? ''} ${error.details ?? ''} ${error.error ?? ''}`;
  return /demo_read_only/.test(text) || /row-level security/i.test(text);
}

console.log(`demo-e2e · dev (${DEV_PROJECT_REF})\n`);

// ---- setup ----------------------------------------------------------------
const { data: protagonist } = await admin.from('demo_accounts').select('user_id').eq('role', 'protagonist').maybeSingle();
if (!protagonist) {
  console.error('demo-e2e: no protagonist on dev — run `npm run demo:seed -- --project dev` first.');
  process.exit(1);
}
const DEMO = protagonist.user_id;

const startRes = await fetch(`${DEV_URL}/functions/v1/demo-session`, {
  method: 'POST',
  headers: { apikey: DEV_PUBLISHABLE_KEY, Authorization: `Bearer ${DEV_PUBLISHABLE_KEY}`, 'Content-Type': 'application/json' },
});
const { token_hash: tokenHash } = await startRes.json().catch(() => ({}));
if (!tokenHash) {
  console.error(`demo-e2e: demo-session answered ${startRes.status} with no token — is the function deployed to dev?`);
  process.exit(1);
}
const demo = fresh();
const { data: session, error: sessionError } = await demo.auth.verifyOtp({ token_hash: tokenHash, type: 'magiclink' });
if (sessionError || session?.session?.user?.id !== DEMO) {
  console.error(`demo-e2e: could not become the demo account: ${sessionError?.message ?? 'wrong user'}`);
  process.exit(1);
}
const demoJwt = session.session.access_token;

const stranger = fresh();
{
  const { error } = await stranger.auth.signInWithPassword({ email: env.DEV_USER_1_EMAIL, password: env.DEV_USER_1_PASSWORD });
  if (error) {
    console.error(`demo-e2e: DEV_USER_1 could not sign in: ${error.message}`);
    process.exit(1);
  }
}
const { data: strangerUser } = await stranger.auth.getUser();
const STRANGER = strangerUser.user.id;

const { data: tahoe } = await admin.from('experiences').select('id, created_by, location').eq('created_by', DEMO).eq('name', 'Tahoe Ski Weekend').single();
const { data: firstMessage } = await admin.from('chat_messages').select('id').eq('experience_id', tahoe.id).not('body', 'is', null).limit(1).single();
const { data: photo } = await admin.from('media').select('id, storage_path').eq('experience_id', tahoe.id).limit(1).single();
const { data: invite } = await admin.from('experience_member_invites').select('id').eq('invitee_id', DEMO).single();
// An unchecked item on one of the DEMO's lists — dev has other lists, and an
// item elsewhere would be refused for membership before the trigger ever ran.
const { data: demoExperiences } = await admin.from('experiences').select('id').eq('created_by', DEMO);
const { data: demoLists } = await admin
  .from('shopping_lists')
  .select('id')
  .in('experience_id', (demoExperiences ?? []).map((e) => e.id));
const { data: shoppingItem } = await admin
  .from('shopping_items')
  .select('id, checked_at')
  .in('list_id', (demoLists ?? []).map((l) => l.id))
  .is('checked_at', null)
  .limit(1)
  .maybeSingle();
if (!shoppingItem) {
  console.error("demo-e2e: no unchecked item on any of the demo's own lists — seed again.");
  process.exit(1);
}
const { data: profileBefore } = await admin.from('profiles').select('theme_preference, display_name').eq('id', DEMO).single();
const { count: chatBefore } = await admin.from('chat_messages').select('id', { count: 'exact', head: true }).eq('experience_id', tahoe.id);

console.log(`  demo: ${DEMO.slice(0, 8)}…  stranger: ${env.DEV_USER_1_EMAIL}  tahoe: ${tahoe.id.slice(0, 8)}…\n`);

try {
  // ---- reads work: a demo that sees nothing would pass a refusal-only suite ----
  {
    const { data: mine, error } = await demo.from('experience_members').select('experience_id').eq('user_id', DEMO);
    check('read: the demo sees its experiences', !error && (mine?.length ?? 0) >= 4, `${mine?.length ?? 0} memberships`);
    const { data: messages } = await demo.from('chat_messages').select('id').eq('experience_id', tahoe.id).limit(5);
    check('read: chat loads', (messages?.length ?? 0) > 0);
    const { data: signed, error: signError } = await demo.storage.from('media').createSignedUrls([photo.storage_path], 60);
    check('read: signed URLs mint for its photos', !signError && !!signed?.[0]?.signedUrl, signError?.message ?? '');
  }

  // ---- direct table writes --------------------------------------------------
  {
    const { error } = await demo.from('chat_messages').insert({ experience_id: tahoe.id, author_id: DEMO, body: '[probe] should never land' });
    const { count } = await admin.from('chat_messages').select('id', { count: 'exact', head: true }).eq('experience_id', tahoe.id);
    check('table: chat_messages insert refused, and nothing landed (re-read)', isDemoRefusal(error) && count === chatBefore, error?.message ?? 'NO ERROR');
  }
  {
    const { error } = await demo.from('media').insert({ experience_id: tahoe.id, uploaded_by: DEMO, storage_path: `${tahoe.id}/probe.jpg`, media_type: 'photo' });
    const { count } = await admin.from('media').select('id', { count: 'exact', head: true }).eq('storage_path', `${tahoe.id}/probe.jpg`);
    check('table: media insert refused (re-read)', isDemoRefusal(error) && count === 0, error?.message ?? 'NO ERROR');
  }
  {
    const { error } = await demo.from('chat_message_reactions').insert({ message_id: firstMessage.id, user_id: DEMO, emoji: '🎉' });
    const { count } = await admin.from('chat_message_reactions').select('id', { count: 'exact', head: true }).eq('message_id', firstMessage.id).eq('user_id', DEMO).eq('emoji', '🎉');
    check('table: reaction insert refused (re-read)', isDemoRefusal(error) && count === 0, error?.message ?? 'NO ERROR');
  }
  {
    const { error } = await demo.from('profiles').update({ theme_preference: 'light', display_name: '[probe]' }).eq('id', DEMO);
    const { data: after } = await admin.from('profiles').select('theme_preference, display_name').eq('id', DEMO).single();
    check(
      'table: the theme/profile write is refused server-side (re-read)',
      isDemoRefusal(error) && after.theme_preference === profileBefore.theme_preference && after.display_name === profileBefore.display_name,
      error?.message ?? 'NO ERROR',
    );
  }
  {
    const { data: n } = await admin.from('notifications').select('id, read_at').eq('recipient_id', DEMO).is('read_at', null).limit(1).maybeSingle();
    if (n) {
      const { error } = await demo.from('notifications').update({ read_at: new Date().toISOString() }).eq('id', n.id);
      const { data: after } = await admin.from('notifications').select('read_at').eq('id', n.id).single();
      check('table: notification mark-read refused (re-read)', isDemoRefusal(error) && after.read_at === null, error?.message ?? 'NO ERROR');
    } else {
      check('table: notification mark-read (no unread notification to try — seed again)', false);
    }
  }

  // ---- RPCs — definer functions the policies never see ------------------------
  {
    const { error } = await demo.rpc('create_expense', {
      p_experience_id: tahoe.id, p_description: '[probe]', p_amount: 1, p_expense_date: '2026-01-01', p_split_method: 'even',
      p_shares: [{ user_id: DEMO, share_amount: 1 }],
    });
    const { count } = await admin.from('expenses').select('id', { count: 'exact', head: true }).eq('description', '[probe]');
    check('rpc: create_expense refused (re-read)', isDemoRefusal(error) && count === 0, error?.message ?? 'NO ERROR');
  }
  {
    const { error } = await demo.rpc('update_experience', { p_experience_id: tahoe.id, p_location: '[probe]', p_start_date: '2026-01-01', p_end_date: '2026-01-02' });
    const { data: after } = await admin.from('experiences').select('location').eq('id', tahoe.id).single();
    check('rpc: update_experience refused (re-read)', isDemoRefusal(error) && after.location === tahoe.location, error?.message ?? 'NO ERROR');
  }
  {
    const { error } = await demo.rpc('set_shopping_item_checked', { p_item_id: shoppingItem.id, p_checked: true });
    const { data: after } = await admin.from('shopping_items').select('checked_at').eq('id', shoppingItem.id).single();
    check('rpc: set_shopping_item_checked refused (re-read)', isDemoRefusal(error) && after.checked_at === null, error?.message ?? 'NO ERROR');
  }
  {
    const { error } = await demo.rpc('register_push_token', { p_platform: 'web', p_token: 'https://fcm.googleapis.com/probe', p_keys: { p256dh: 'x', auth: 'y' } });
    // No `id` column on this table — counting one would answer null, and null
    // is not 0. Count the token instead.
    const { count } = await admin.from('device_push_tokens').select('token', { count: 'exact', head: true }).eq('user_id', DEMO);
    check('rpc: register_push_token refused (re-read)', isDemoRefusal(error) && count === 0, error?.message ?? 'NO ERROR');
  }
  {
    const { error } = await demo.rpc('itinerary_feed_token', { p_experience_id: tahoe.id });
    const { count } = await admin.from('itinerary_feed_tokens').select('user_id', { count: 'exact', head: true }).eq('user_id', DEMO);
    check('rpc: itinerary_feed_token refused — no calendar feed minted (re-read)', isDemoRefusal(error) && count === 0, error?.message ?? 'NO ERROR');
  }
  {
    const { error } = await demo.rpc('accept_experience_invite', { p_invite_id: invite.id });
    const { data: still } = await admin.from('experience_member_invites').select('id').eq('id', invite.id).maybeSingle();
    check('rpc: accept_experience_invite refused — the invite is still pending (re-read)', isDemoRefusal(error) && !!still, error?.message ?? 'NO ERROR');
  }
  {
    const { data: members } = await admin.from('experience_members').select('user_id').eq('experience_id', tahoe.id).neq('user_id', DEMO).limit(1);
    const { error } = await demo.rpc('transfer_experience_ownership', { p_experience_id: tahoe.id, p_new_owner: members[0].user_id });
    const { data: after } = await admin.from('experiences').select('created_by').eq('id', tahoe.id).single();
    check('rpc: transfer_experience_ownership refused (re-read)', isDemoRefusal(error) && after.created_by === DEMO, error?.message ?? 'NO ERROR');
  }
  {
    const { error } = await demo.rpc('delete_my_account');
    const { data: still } = await admin.auth.admin.getUserById(DEMO);
    check('rpc: delete_my_account refused — the demo user still exists (re-read)', isDemoRefusal(error) && !!still?.user, error?.message ?? 'NO ERROR');
  }

  // ---- storage ------------------------------------------------------------------
  {
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    const { error } = await demo.storage.from('media').upload(`${tahoe.id}/probe-upload.jpg`, bytes, { contentType: 'image/jpeg' });
    const { data: listed } = await admin.storage.from('media').list(tahoe.id, { search: 'probe-upload' });
    check('storage: media upload refused (re-read)', !!error && (listed ?? []).length === 0, error?.message ?? 'NO ERROR');
    const { error: avatarError } = await demo.storage.from('avatars').upload(`${DEMO}/avatar`, bytes, { contentType: 'image/jpeg', upsert: true });
    check('storage: avatar overwrite refused', !!avatarError, avatarError?.message ?? 'NO ERROR');
  }

  // ---- a stranger reaching the demo ----------------------------------------------
  {
    const { error } = await stranger.from('friendships').insert({ user_id_1: STRANGER, user_id_2: DEMO, requested_by: STRANGER });
    const { count } = await admin.from('friendships').select('id', { count: 'exact', head: true }).or(`user_id_1.eq.${STRANGER},user_id_2.eq.${STRANGER}`);
    check('stranger: cannot plant a friend request on the demo account (re-read)', isDemoRefusal(error) && count === 0, error?.message ?? 'NO ERROR');
    const { data: found } = await stranger.rpc('search_users', { p_query: 'maya.demo@itrippy.local' });
    check('stranger: search_users does not surface the cast', (found ?? []).length === 0, `${(found ?? []).length} hit(s)`);
  }

  // ---- the paid call ----------------------------------------------------------------
  {
    const res = await fetch(`${DEV_URL}/functions/v1/receipt-scan`, {
      method: 'POST',
      headers: { apikey: DEV_PUBLISHABLE_KEY, Authorization: `Bearer ${demoJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: 'data:image/png;base64,iVBORw0KGgo=' }),
    });
    const body = await res.json().catch(() => ({}));
    const { count } = await admin.from('receipt_scans').select('id', { count: 'exact', head: true }).eq('user_id', DEMO);
    check('receipt-scan: refused with 403 demo_read_only, and no meter row (re-read)', res.status === 403 && body.error === 'demo_read_only' && count === 0, `status ${res.status} ${JSON.stringify(body)}`);
  }

  // ---- the cast cannot sign in -------------------------------------------------------
  {
    const { data: maya } = await admin.from('demo_accounts').select('user_id').eq('role', 'cast').limit(1).single();
    const { data: mayaUser } = await admin.auth.admin.getUserById(maya.user_id);
    const { data: link } = await admin.auth.admin.generateLink({ type: 'magiclink', email: mayaUser.user.email });
    const attempt = fresh();
    const { data: castSession, error: castError } = await attempt.auth.verifyOtp({ token_hash: link.properties.hashed_token, type: 'magiclink' });
    check('cast: a magic link for a cast member is refused (banned)', !!castError && !castSession?.session, castError?.message ?? 'NO ERROR');
  }
} catch (err) {
  failed++;
  console.log(`FAIL  ${err.message}`);
} finally {
  await demo.auth.signOut();
  await stranger.auth.signOut();
  console.log(`\n${passed} passed, ${failed} failed of ${passed + failed}`);
  process.exit(failed > 0 ? 1 : 0);
}
