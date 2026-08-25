// Security lane — three leads referred by trippy-docs-auditor, 2026-08-24.
// (report: audit/reports/docs/2026-08-24-docs-2.md; verdicts in the security
//  chat report of the same date.)
//
// This file asserts the CLIENT-observable truth — what a normal signed-in user
// with the publishable key can actually make happen. The database-level "would
// it fire if it reached the DB" proof is a psql impersonation test documented
// in the report (set role authenticated + request.jwt.claims), not reproducible
// through PostgREST and therefore not here.
//
//  LEAD 1 (F-283, still open): is_list_experience_member(uuid,uuid) is
//    PUBLIC/anon-executable while its two siblings are not — an anon membership
//    oracle keyed on two uuids. CONFIRMED here.
//  LEAD 2 (new; F-193 class recurring): travel_plans / shopping_lists /
//    shopping_items DELETE and shopping_lists / itinerary_items UPDATE key on
//    authorship with no membership clause. NOT client-exploitable: a filtered
//    write references a column -> the SELECT policy applies -> a removed member
//    matches 0 rows; a filterless write is refused by PostgREST. Asserted here
//    as "the removed member's write does NOT take effect".
//  LEAD 3 (decision; ACCEPTED F-315): payment_handles_for() returns
//    zelle_handle (an email/phone) to every co-member of any shared experience,
//    with no expense between them. CONFIRMED here.
//
// Dev only. Self-contained: creates a throwaway trip, asserts on state re-read
// (a PostgREST write filtered to zero rows still answers 204), cleans up.
// NOTE: all dev1/2/3 accounts co-share the seeded Kyoto trip, so a "true
// outsider" negative for Lead 3 cannot be staged with these accounts — the
// negative rests on payment_handles_for()'s body (shared experience_members).
//
// Run: node audit/probes/archive/security/2026-08-24-referred-leads.mjs

import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const DEV_PROJECT_REF = 'iyajwrexifaeqqnkepvy';
const DEV_URL = `https://${DEV_PROJECT_REF}.supabase.co`;
const DEV_PUBLISHABLE_KEY = 'sb_publishable_rEN6iJin-cezdCfn705_8A_Z5iXShzT';

if (process.env.SUPABASE_URL && !process.env.SUPABASE_URL.includes(DEV_PROJECT_REF)) {
  console.error('referred-leads: SUPABASE_URL is not dev. Refusing to run.');
  process.exit(1);
}

const env = {};
for (const line of readFileSync('.env.audit', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z_0-9]+)\s*=\s*(.*?)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
}

let passed = 0, failed = 0;
function check(name, ok, detail = '') {
  if (ok) { passed++; console.log(`PASS  ${name}${detail ? ` — ${detail}` : ''}`); }
  else { failed++; console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`); }
}

async function signIn(n) {
  const email = env[`DEV_USER_${n}_EMAIL`], password = env[`DEV_USER_${n}_PASSWORD`];
  if (!email || !password) { console.error(`referred-leads: DEV_USER_${n}_* missing`); process.exit(1); }
  const client = createClient(DEV_URL, DEV_PUBLISHABLE_KEY, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) { console.error(`referred-leads: ${email}: ${error.message}`); process.exit(1); }
  return { client, id: data.user.id, email };
}
async function isMember(user, experienceId) {
  const { data } = await user.client.from('experiences').select('id').eq('id', experienceId).maybeSingle();
  return data !== null;
}
async function rawDelete(user, table) {
  const tok = (await user.client.auth.getSession()).data.session.access_token;
  const r = await fetch(`${DEV_URL}/rest/v1/${table}`, { method: 'DELETE', headers: { apikey: DEV_PUBLISHABLE_KEY, Authorization: `Bearer ${tok}` } });
  return { status: r.status, body: (await r.text()).slice(0, 120) };
}

const anon = createClient(DEV_URL, DEV_PUBLISHABLE_KEY, { auth: { persistSession: false } });
const [owner, target, outsider] = [await signIn(1), await signIn(2), await signIn(3)];
console.log(`referred-leads · dev (${DEV_PROJECT_REF})`);
console.log(`  owner ${owner.email} · target ${target.email} · outsider ${outsider.email}\n`);

const cleanup = { experienceId: null };
try {
  const { data: exp, error: cErr } = await owner.client.from('experiences')
    .insert({ name: '[sec] referred leads', location: 'T', start_date: '2026-09-01', end_date: '2026-09-03', created_by: owner.id })
    .select('id').single();
  if (cErr) throw new Error(`create experience: ${cErr.message}`);
  cleanup.experienceId = exp.id;
  const { data: invite } = await owner.client.from('experience_invites').insert({ experience_id: exp.id, created_by: owner.id }).select('token').single();
  await target.client.rpc('join_experience_by_token', { p_token: invite.token });
  check('target joined the throwaway trip', await isMember(target, exp.id));

  const { data: list } = await target.client.from('shopping_lists').insert({ experience_id: exp.id, created_by: target.id, name: 'sec-list' }).select('id').single();
  const { data: tItem } = await target.client.from('shopping_items').insert({ list_id: list.id, added_by: target.id, name: 'target-item' }).select('id').single();
  const { data: oItem } = await owner.client.from('shopping_items').insert({ list_id: list.id, added_by: owner.id, name: 'OWNER-item' }).select('id').single();
  const { data: plan } = await target.client.from('travel_plans').insert({ experience_id: exp.id, user_id: target.id, kind: 'driving', direction: 'arrival', travel_date: '2026-09-01', shared: true }).select('id').single();

  // ---- LEAD 1: anon oracle ----
  console.log('\n--- LEAD 1: is_list_experience_member anon oracle (F-283) ---');
  const a1 = await anon.rpc('is_list_experience_member', { target_list_id: list.id, target_user_id: target.id });
  check('anon CAN execute is_list_experience_member', !a1.error, a1.error?.message ?? `data=${a1.data}`);
  check('…answers TRUE for a member (working oracle)', a1.data === true);
  const a2 = await anon.rpc('is_list_experience_member', { target_list_id: list.id, target_user_id: outsider.id });
  check('…answers FALSE for a non-member', a2.data === false);
  const sib = await anon.rpc('is_idea_experience_member', { target_idea_id: list.id, target_user_id: target.id });
  check('sibling is_idea_experience_member is NOT anon-executable', !!sib.error, sib.error?.message ?? 'RAN');

  // ---- LEAD 3: payment_handles_for zelle scope ----
  console.log('\n--- LEAD 3: payment_handles_for zelle scope (F-315) ---');
  const ZELLE = 'sec-probe+zelle@example.com';
  await target.client.from('profiles').update({ zelle_handle: ZELLE }).eq('id', target.id);
  const direct = await owner.client.from('profiles').select('zelle_handle').eq('id', target.id).maybeSingle();
  check('a co-member CANNOT read zelle via direct profiles select', !!direct.error || direct.data?.zelle_handle == null);
  const via = await owner.client.rpc('payment_handles_for', { user_ids: [target.id] });
  check('a co-member DOES get zelle via payment_handles_for, no expense needed', (via.data ?? [])[0]?.zelle_handle === ZELLE, JSON.stringify((via.data ?? [])[0]));

  // ---- LEAD 2: authored writes after removal are NOT client-exploitable ----
  console.log('\n--- LEAD 2: authored write after removal (F-193 class) ---');
  await owner.client.rpc('remove_experience_member', { p_experience_id: exp.id, p_user_id: target.id });
  check('owner removed target (can no longer read the trip)', !(await isMember(target, exp.id)));

  await target.client.from('travel_plans').delete().eq('id', plan.id);
  check('removed member .delete().eq(id) does NOT delete their travel_plan', (await owner.client.from('travel_plans').select('id').eq('id', plan.id).maybeSingle()).data !== null);
  await target.client.from('shopping_lists').delete().eq('id', list.id);
  check('removed member .delete().eq(id) does NOT delete their shopping_list', (await owner.client.from('shopping_lists').select('id').eq('id', list.id).maybeSingle()).data !== null);
  await target.client.from('shopping_lists').update({ name: 'HACKED' }).eq('id', list.id);
  check('removed member cannot rename their shopping_list', (await owner.client.from('shopping_lists').select('name').eq('id', list.id).maybeSingle()).data?.name === 'sec-list');

  const rl = await rawDelete(target, 'travel_plans');
  check('a raw FILTERLESS DELETE is refused by PostgREST (the second layer)', rl.status === 400 && rl.body.includes('WHERE clause'), `${rl.status} ${rl.body}`);

  console.log('\nNOTE  the DB-level latent hole: with set role authenticated + request.jwt.claims,');
  console.log('      a filterless "delete from shopping_lists" as the removed member returns DELETE 1');
  console.log('      and cascades the OWNER-authored item away. Not reachable via PostgREST today.');
} finally {
  await target.client.from('profiles').update({ zelle_handle: null }).eq('id', target.id);
  if (cleanup.experienceId) {
    await owner.client.from('experiences').delete().eq('id', cleanup.experienceId);
    console.log(`\ncleanup: experience gone=${(await owner.client.from('experiences').select('id').eq('id', cleanup.experienceId).maybeSingle()).data === null}`);
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}
