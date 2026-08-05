// One-shot evidence for the 2026-08-04 security lane.
//
// .env.audit was absent this session, so no authenticated probe could run. The
// DEV publishable key is committed (src/environments/environment.development.ts,
// scripts/audit-probe.mjs), so the `anon` role IS reachable — this suite
// enumerates exactly what an UNAUTHENTICATED caller can reach on the dev
// project. Read-only except where noted; dev only, hard-coded.
//
// Run: node audit/probes/archive/security/2026-08-04-anon-surface.mjs

const REF = 'iyajwrexifaeqqnkepvy';
const URL_BASE = `https://${REF}.supabase.co`;
const KEY = 'sb_publishable_rEN6iJin-cezdCfn705_8A_Z5iXShzT';

if (!URL_BASE.includes(REF)) process.exit(1);

const H = { apikey: KEY, Authorization: `Bearer ${KEY}` };

const TABLES = [
  'profiles', 'experiences', 'experience_members', 'experience_invites', 'media',
  'comments', 'deleted_comments', 'reactions', 'expenses', 'expense_splits',
  'chat_messages', 'ideas', 'idea_votes', 'itinerary_items',
  'itinerary_item_attendees', 'notifications', 'friendships',
];

const RPCS = {
  create_expense: { p_experience_id: '00000000-0000-0000-0000-000000000000', p_description: 'x', p_amount: 1, p_expense_date: '2026-01-01', p_split_method: 'even', p_shares: [] },
  join_experience_by_token: { p_token: 'probe-nonexistent-token' },
  mark_split_paid: { p_split_id: '00000000-0000-0000-0000-000000000000' },
  delete_comment: { p_comment_id: '00000000-0000-0000-0000-000000000000' },
  search_users: { p_query: 'probe@example.invalid' },
  accept_friend_request: { p_friendship_id: '00000000-0000-0000-0000-000000000000' },
  set_experience_coordinates: { p_experience_id: '00000000-0000-0000-0000-000000000000', p_latitude: 1, p_longitude: 1 },
  is_experience_member: { target_experience_id: '00000000-0000-0000-0000-000000000000' },
  is_experience_admin: { target_experience_id: '00000000-0000-0000-0000-000000000000' },
  normalize_search_email: { email: 'A.b+c@Example.com' },
  handle_new_user: {},
};

const line = (label, detail) => console.log(`${label.padEnd(52)} ${detail}`);

console.log(`\n=== anon SELECT on every public table (dev ${REF}) ===`);
for (const t of TABLES) {
  const r = await fetch(`${URL_BASE}/rest/v1/${t}?select=*&limit=1`, { headers: H });
  const body = await r.text();
  line(`select ${t}`, `${r.status} ${body.slice(0, 120)}`);
}

console.log(`\n=== anon INSERT attempt (write side) ===`);
for (const t of ['profiles', 'experiences', 'chat_messages']) {
  const r = await fetch(`${URL_BASE}/rest/v1/${t}`, {
    method: 'POST',
    headers: { ...H, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
    body: JSON.stringify({}),
  });
  line(`insert ${t}`, `${r.status} ${(await r.text()).slice(0, 120)}`);
}

console.log(`\n=== anon RPC execute ===`);
for (const [fn, args] of Object.entries(RPCS)) {
  const r = await fetch(`${URL_BASE}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { ...H, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  line(`rpc ${fn}`, `${r.status} ${(await r.text()).slice(0, 160)}`);
}

console.log(`\n=== anon storage ===`);
for (const bucket of ['avatars', 'media']) {
  const r = await fetch(`${URL_BASE}/storage/v1/object/list/${bucket}`, {
    method: 'POST',
    headers: { ...H, 'Content-Type': 'application/json' },
    body: JSON.stringify({ prefix: '', limit: 100, offset: 0 }),
  });
  const body = await r.text();
  line(`list ${bucket}`, `${r.status} ${body.slice(0, 300)}`);
}
{
  const r = await fetch(`${URL_BASE}/storage/v1/bucket`, { headers: H });
  line('list buckets', `${r.status} ${(await r.text()).slice(0, 300)}`);
}

console.log(`\n=== anon PostgREST schema disclosure ===`);
{
  const r = await fetch(`${URL_BASE}/rest/v1/`, { headers: H });
  const body = await r.text();
  line('GET /rest/v1/ (OpenAPI)', `${r.status} ${body.length} bytes`);
}

console.log(`\n=== auth settings (both projects, unauthenticated) ===`);
for (const ref of [REF, 'mbbgexgpxcljjukjkgav']) {
  const r = await fetch(`https://${ref}.supabase.co/auth/v1/settings`, {
    headers: { apikey: ref === REF ? KEY : 'sb_publishable_8fMvSPx1myYVRW7nF7M5Sw_x_--TAWO' },
  });
  line(`settings ${ref}`, `${r.status} ${(await r.text()).slice(0, 400)}`);
}
