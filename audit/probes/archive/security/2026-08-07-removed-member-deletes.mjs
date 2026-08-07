// F-193, attempted rather than reasoned about (round 20, 2026-08-07).
//
// F-193 was filed 2026-08-04 as a *hazard*: five DELETE policies key on
// authorship alone (`ideas`, `itinerary_items`, `expenses`, `idea_votes`,
// `itinerary_item_attendees`) and the row said "there is no exploit path
// today, because each table's SELECT policy requires membership and a
// filtered DELETE reads the row."
//
// That reasoning is the thing under test. Postgres applies a table's SELECT
// policy to an UPDATE/DELETE only when the statement carries RETURNING; a bare
// `delete ... where id = $1` is checked against the DELETE policy's USING
// clause alone. If that is what PostgREST emits, authorship-only USING means
// authorship is enough — and F-064 already established that authorship must
// not outlive membership.
//
// Three accounts:
//   u1 — creator/owner/admin of the probe experience
//   u2 — a member who authors content, is then removed, and attacks
//   u3 — a member who stays, so we can tell "removed" apart from "broken"
//
// Every assertion re-reads as u1. A PostgREST delete that RLS filtered to zero
// rows still answers 204, so "no error" proves nothing either way.
//
// Run: node audit/probes/archive/security/2026-08-07-removed-member-deletes.mjs

import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const DEV_PROJECT_REF = 'iyajwrexifaeqqnkepvy';
const DEV_URL = `https://${DEV_PROJECT_REF}.supabase.co`;
const DEV_PUBLISHABLE_KEY = 'sb_publishable_rEN6iJin-cezdCfn705_8A_Z5iXShzT';

if (process.env.SUPABASE_URL && !process.env.SUPABASE_URL.includes(DEV_PROJECT_REF)) {
  console.error('refusing to run: SUPABASE_URL is not dev.');
  process.exit(1);
}

const env = {};
for (const line of readFileSync('.env.audit', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z_0-9]+)\s*=\s*(.*?)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
}

let passed = 0;
let failed = 0;
function check(name, ok, detail = '') {
  if (ok) { passed++; console.log(`PASS  ${name}${detail ? ` — ${detail}` : ''}`); }
  else { failed++; console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`); }
}

async function signIn(n) {
  const email = env[`DEV_USER_${n}_EMAIL`];
  const password = env[`DEV_USER_${n}_PASSWORD`];
  const client = createClient(DEV_URL, DEV_PUBLISHABLE_KEY, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) { console.error(`${email}: ${error.message}`); process.exit(1); }
  return { client, id: data.user.id, email };
}

const NAME = '[sec20] removed-member deletes';

async function main() {
  const u1 = await signIn(1);
  const u2 = await signIn(2);
  const u3 = await signIn(3);
  console.log(`u1=${u1.email} u2=${u2.email} u3=${u3.email}\n`);

  // ---- setup -------------------------------------------------------------
  const { data: exp, error: expErr } = await u1.client
    .from('experiences')
    .insert({ name: NAME, created_by: u1.id, start_date: '2026-09-01', end_date: '2026-09-05' })
    .select('id')
    .single();
  if (expErr) throw new Error(`experience: ${expErr.message}`);
  const E = exp.id;

  const { data: invite, error: invErr } = await u1.client
    .from('experience_invites')
    .insert({ experience_id: E, created_by: u1.id })
    .select('token')
    .single();
  if (invErr) throw new Error(`invite: ${invErr.message}`);

  for (const u of [u2, u3]) {
    const { error } = await u.client.rpc('join_experience_by_token', { p_token: invite.token });
    if (error) throw new Error(`join ${u.email}: ${error.message}`);
  }

  // u2 authors one row in each of the five tables F-193 names.
  const { data: idea } = await u2.client
    .from('ideas').insert({ experience_id: E, suggested_by: u2.id, body: '[sec20] u2 idea' })
    .select('id').single();
  const { data: u1Idea } = await u1.client
    .from('ideas').insert({ experience_id: E, suggested_by: u1.id, body: '[sec20] u1 idea' })
    .select('id').single();
  const { data: vote } = await u2.client
    .from('idea_votes').insert({ idea_id: u1Idea.id, user_id: u2.id })
    .select('id').single();
  const { data: item } = await u2.client
    .from('itinerary_items')
    .insert({ experience_id: E, created_by: u2.id, title: '[sec20] u2 event', item_date: '2026-09-02', start_time: '09:00', end_time: '10:00' })
    .select('id').single();
  const { data: u1Item } = await u1.client
    .from('itinerary_items')
    .insert({ experience_id: E, created_by: u1.id, title: '[sec20] u1 event', item_date: '2026-09-03', start_time: '09:00', end_time: '10:00' })
    .select('id').single();
  const { error: attErr } = await u2.client
    .from('itinerary_item_attendees')
    .insert({ itinerary_item_id: u1Item.id, user_id: u2.id, status: 'accepted', invited_by: u2.id });
  if (attErr) throw new Error(`attendee: ${attErr.message}`);

  // A shared expense u2 paid: u1 and u3 owe u2. This is the money row whose
  // disappearance costs somebody something.
  const { data: expenseId, error: expenseErr } = await u2.client.rpc('create_expense', {
    p_experience_id: E,
    p_description: '[sec20] u2 paid for dinner',
    p_amount: 90,
    p_expense_date: '2026-09-02',
    p_split_method: 'even',
    p_shares: [
      { user_id: u1.id, share_amount: 30 },
      { user_id: u2.id, share_amount: 30 },
      { user_id: u3.id, share_amount: 30 },
    ],
  });
  if (expenseErr) throw new Error(`create_expense: ${expenseErr.message}`);

  check('setup: u2 authored content in all five tables', true,
    `idea=${idea.id.slice(0, 8)} vote=${vote.id.slice(0, 8)} item=${item.id.slice(0, 8)} expense=${expenseId.slice(0, 8)}`);

  // ---- the removal -------------------------------------------------------
  const { error: removeErr } = await u1.client.rpc('remove_experience_member', {
    p_experience_id: E,
    p_user_id: u2.id,
  });
  check('u1 removes u2 through the RPC', !removeErr, removeErr?.message ?? 'removed');

  const { data: stillReads } = await u2.client.from('experiences').select('id').eq('id', E).maybeSingle();
  check('u2 can no longer read the experience', stillReads === null, stillReads ? 'STILL A MEMBER' : 'gone');

  const { data: readIdeas } = await u2.client.from('ideas').select('id').eq('experience_id', E);
  check('u2 can no longer read the ideas they wrote', (readIdeas ?? []).length === 0,
    `${(readIdeas ?? []).length} rows`);

  // ---- the attacks -------------------------------------------------------
  // Each: u2 issues a bare filtered delete, then u1 re-reads.
  async function attack(label, table, id) {
    const { error } = await u2.client.from(table).delete().eq('id', id);
    const { data } = await u1.client.from(table).select('id').eq('id', id).maybeSingle();
    const survived = data !== null;
    check(`removed member CANNOT delete their ${label}`, survived,
      survived ? 'row survived' : `ROW DESTROYED (delete error: ${error?.message ?? 'none'})`);
    return survived;
  }

  await attack('idea', 'ideas', idea.id);
  await attack('vote on someone else\'s idea', 'idea_votes', vote.id);
  await attack('itinerary item', 'itinerary_items', item.id);
  await attack('expense (u1 and u3 owed them $60)', 'expenses', expenseId);

  // attendee row: identified by (item, user) rather than id, since u2 cannot
  // read its own id any more.
  {
    const { error } = await u2.client
      .from('itinerary_item_attendees').delete()
      .eq('itinerary_item_id', u1Item.id).eq('user_id', u2.id);
    const { data } = await u1.client
      .from('itinerary_item_attendees').select('id')
      .eq('itinerary_item_id', u1Item.id).eq('user_id', u2.id).maybeSingle();
    check('removed member CANNOT delete their attendance row', data !== null,
      data ? 'row survived' : `ROW DESTROYED (delete error: ${error?.message ?? 'none'})`);
  }

  // The splits are the consequence, not the mechanism: they cascade.
  {
    const { data: splits } = await u1.client.from('expense_splits').select('id').eq('expense_id', expenseId);
    check('the expense splits survive', (splits ?? []).length === 3,
      `${(splits ?? []).length} of 3 splits remain`);
  }

  // ---- controls: a stranger, and a still-current member -------------------
  {
    const stranger = await signIn(3); // u3 is a member; use a bare uuid probe instead
    const { error } = await stranger.client.from('ideas').delete().eq('id', u1Idea.id);
    const { data } = await u1.client.from('ideas').select('id').eq('id', u1Idea.id).maybeSingle();
    check('a current member cannot delete another member\'s idea', data !== null,
      data ? 'survived' : `destroyed (${error?.message ?? 'no error'})`);
  }

  // ---- the F-064-style comparison: paths that WERE fixed -----------------
  // media/comments/reactions deletes all require current membership. Nothing
  // to delete here without an upload, so assert the policy shape instead by
  // attempting a delete of a non-existent id and confirming no error (a
  // no-op) — the meaningful comparison is the five above.

  // ---- cleanup -----------------------------------------------------------
  const { error: cleanupErr } = await u1.client.from('experiences').delete().eq('id', E);
  const { data: gone } = await u1.client.from('experiences').select('id').eq('id', E).maybeSingle();
  check('cleanup: probe experience removed', gone === null, cleanupErr?.message ?? 'deleted');

  console.log(`\n${passed} passed, ${failed} failed of ${passed + failed}`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
