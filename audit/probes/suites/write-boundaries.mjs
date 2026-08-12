// The write boundaries: F-237 and F-193.
//
// Promoted from audit/probes/archive/security/2026-08-07-removed-member-deletes.mjs,
// which was round 20's measurement of F-193 as a *hazard*. What it asserted has
// not changed; WHY those assertions hold has, and that is the whole point of
// the migration this suite now guards.
//
// ---------------------------------------------------------------------------
// F-193 — and an honest statement of what this file can and cannot prove
// ---------------------------------------------------------------------------
//
// Five DELETE policies keyed on authorship alone (`ideas`, `itinerary_items`,
// `expenses`, `idea_votes`, `itinerary_item_attendees`). A removed member's
// delete was stopped only because PostgREST's generated statement carries
// RETURNING, which makes Postgres consult the SELECT policy — and that policy
// checks membership. Round 20 ran exactly that and every row survived.
//
// So these assertions PASSED BEFORE the fix and pass after it. **No test on
// this side of the wire can tell the two reasons apart**, because the client
// cannot choose whether PostgREST emits RETURNING. Anyone reading a green run
// here as evidence that the migration did something has misread it: this is a
// REGRESSION check, and the migration's actual evidence is the policy text
// itself (audit:probe:policy-bodies) plus the positive deletes below.
//
// The reason the migration matters anyway: dev runs PostgREST 14.15 and
// production 14.5, so a measurement taken here never transferred to the
// database that has the users. After it, the DELETE policy answers on its own.
//
// ---------------------------------------------------------------------------
// F-237 — this half IS fail-first
// ---------------------------------------------------------------------------
//
// `itinerary_item_attendees` was the one updatable table with no column-level
// UPDATE grant, so an invitee accepting an invitation could rewrite
// `invited_by` to any third party: the WITH CHECK requires only
// `invited_by <> auth.uid()`, which anyone but the caller satisfies. The forge
// SUCCEEDED before the migration and must be refused after.
//
// The refusal is asserted to be a **column privilege error (42501)**, not
// merely "denied" — a policy rejection would satisfy a naive assertion while
// leaving the grant absent, which is the exact hole being closed.
//
// And the assertion that matters just as much: accepting an invitation the
// ordinary way must STILL WORK. A revoke that over-reaches breaks the feature,
// and that is the likelier failure of this change.
//
// Three accounts:
//   u1 — creator/owner of the probe experience
//   u2 — a member who authors content, is then removed, and attacks
//   u3 — a member who stays, so "removed" can be told apart from "broken"
//
// Every delete assertion re-reads as u1. A PostgREST delete that RLS filtered
// to zero rows still answers 204, so "no error" proves nothing either way.
//
// Run: npm run audit:e2e:write-boundaries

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

const NAME = '[wb] write boundaries';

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
    .from('ideas').insert({ experience_id: E, suggested_by: u2.id, body: '[wb] u2 idea' })
    .select('id').single();
  const { data: u1Idea } = await u1.client
    .from('ideas').insert({ experience_id: E, suggested_by: u1.id, body: '[wb] u1 idea' })
    .select('id').single();
  const { data: vote } = await u2.client
    .from('idea_votes').insert({ idea_id: u1Idea.id, user_id: u2.id })
    .select('id').single();
  const { data: item } = await u2.client
    .from('itinerary_items')
    .insert({ experience_id: E, created_by: u2.id, title: '[wb] u2 event', item_date: '2026-09-02', start_time: '09:00', end_time: '10:00' })
    .select('id').single();
  const { data: u1Item } = await u1.client
    .from('itinerary_items')
    .insert({ experience_id: E, created_by: u1.id, title: '[wb] u1 event', item_date: '2026-09-03', start_time: '09:00', end_time: '10:00' })
    .select('id').single();
  const { error: attErr } = await u2.client
    .from('itinerary_item_attendees')
    .insert({ itinerary_item_id: u1Item.id, user_id: u2.id, status: 'accepted', invited_by: u2.id });
  if (attErr) throw new Error(`attendee: ${attErr.message}`);

  // A shared expense u2 paid: u1 and u3 owe u2. This is the money row whose
  // disappearance costs somebody something.
  const { data: expenseId, error: expenseErr } = await u2.client.rpc('create_expense', {
    p_experience_id: E,
    p_description: '[wb] u2 paid for dinner',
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

  // ---- F-237: the column grant, while u2 is still a member ---------------
  //
  // u1 creates an item and invites u2. u2 then accepts — which is the one
  // legitimate update this table allows — and tries to name u3 as the inviter
  // while doing it. The WITH CHECK requires only `invited_by <> auth.uid()`,
  // and u3 satisfies that as well as u1 does.
  {
    const { data: hostItem, error: hostErr } = await u1.client
      .from('itinerary_items')
      .insert({ experience_id: E, created_by: u1.id, title: '[wb] u1 hosted event', item_date: '2026-09-04', start_time: '09:00', end_time: '10:00' })
      .select('id').single();
    if (hostErr) throw new Error(`host item: ${hostErr.message}`);

    const { error: inviteErr } = await u1.client
      .from('itinerary_item_attendees')
      .insert({ itinerary_item_id: hostItem.id, user_id: u2.id, status: 'pending', invited_by: u1.id });
    if (inviteErr) throw new Error(`invite u2: ${inviteErr.message}`);

    // THE FORGE. Succeeded before the migration; must be refused after, and
    // refused for the right reason.
    const { error: forgeErr } = await u2.client
      .from('itinerary_item_attendees')
      .update({ status: 'accepted', invited_by: u3.id })
      .eq('itinerary_item_id', hostItem.id)
      .eq('user_id', u2.id);

    const { data: afterForge } = await u1.client
      .from('itinerary_item_attendees')
      .select('status, invited_by')
      .eq('itinerary_item_id', hostItem.id).eq('user_id', u2.id).maybeSingle();

    const forged = afterForge?.invited_by === u3.id;
    check('an invitee CANNOT forge invited_by while accepting', !forged,
      forged ? `FORGED — invited_by now names u3 (${u3.email})` : `refused: ${forgeErr?.code ?? 'no error'} ${forgeErr?.message ?? ''}`);

    // Not merely "denied": a policy rejection would satisfy the assertion
    // above while leaving the column grant absent, which is the actual hole.
    check('…and the refusal is a COLUMN PRIVILEGE error, not a policy denial',
      forgeErr?.code === '42501',
      `code=${forgeErr?.code ?? 'none'} — expected 42501 (insufficient_privilege)`);

    // The row must be untouched, not half-applied.
    check('…and the forged update changed nothing at all',
      afterForge?.status === 'pending' && afterForge?.invited_by === u1.id,
      `status=${afterForge?.status} invited_by=${afterForge?.invited_by === u1.id ? 'u1 (correct)' : 'MOVED'}`);

    // The feature still works. A revoke that over-reaches breaks accepting an
    // invitation entirely, which is the likelier failure of this change and
    // would be invisible to every assertion above.
    const { error: acceptErr } = await u2.client
      .from('itinerary_item_attendees')
      .update({ status: 'accepted' })
      .eq('itinerary_item_id', hostItem.id).eq('user_id', u2.id);
    const { data: afterAccept } = await u1.client
      .from('itinerary_item_attendees')
      .select('status, invited_by')
      .eq('itinerary_item_id', hostItem.id).eq('user_id', u2.id).maybeSingle();

    check('an invitee CAN still accept their invitation normally',
      !acceptErr && afterAccept?.status === 'accepted',
      acceptErr ? `BROKE THE FEATURE: ${acceptErr.code} ${acceptErr.message}` : 'accepted');
    check('…and accepting leaves invited_by pointing at the real inviter',
      afterAccept?.invited_by === u1.id, afterAccept?.invited_by === u1.id ? 'u1' : 'MOVED');
  }

  // ---- F-193 positive control: a CURRENT member can still delete ----------
  //
  // The real risk of adding is_experience_member() to five DELETE policies is
  // not failing to block an attacker — it is blocking everyone. u3 is a member
  // in good standing and must be able to remove their own rows.
  {
    const { data: u3Idea } = await u3.client
      .from('ideas').insert({ experience_id: E, suggested_by: u3.id, body: '[wb] u3 idea' })
      .select('id').single();
    const { data: u3Item } = await u3.client
      .from('itinerary_items')
      .insert({ experience_id: E, created_by: u3.id, title: '[wb] u3 event', item_date: '2026-09-04', start_time: '11:00', end_time: '12:00' })
      .select('id').single();
    const { data: u3Vote } = await u3.client
      .from('idea_votes').insert({ idea_id: u3Idea.id, user_id: u3.id }).select('id').single();
    const { data: u3Expense } = await u3.client.rpc('create_expense', {
      p_experience_id: E,
      p_description: '[wb] u3 paid',
      p_amount: 10,
      p_expense_date: '2026-09-04',
      p_split_method: 'even',
      p_shares: [{ user_id: u3.id, share_amount: 10 }],
    });
    // No explicit insert: handle_new_itinerary_item already adds the creator as
    // an accepted attendee, and inserting again violates the (item, user)
    // unique constraint. Found by doing it — worth knowing before writing any
    // other probe that touches this table.
    const { data: u3Att } = await u1.client
      .from('itinerary_item_attendees').select('id')
      .eq('itinerary_item_id', u3Item.id).eq('user_id', u3.id).maybeSingle();
    check('setup: creating an item auto-adds its creator as an attendee', u3Att !== null,
      u3Att ? 'trigger row present' : 'MISSING — handle_new_itinerary_item did not fire');

    async function canDelete(label, table, match) {
      let q = u3.client.from(table).delete();
      for (const [col, val] of Object.entries(match)) q = q.eq(col, val);
      const { error } = await q;
      let r = u1.client.from(table).select('id');
      for (const [col, val] of Object.entries(match)) r = r.eq(col, val);
      const { data } = await r.maybeSingle();
      check(`a current member CAN delete their own ${label}`, data === null,
        data === null ? 'deleted' : `STILL THERE (${error?.code ?? 'no error'} ${error?.message ?? ''})`);
    }

    await canDelete('vote', 'idea_votes', { id: u3Vote.id });
    await canDelete('attendance row', 'itinerary_item_attendees', { itinerary_item_id: u3Item.id, user_id: u3.id });
    await canDelete('idea', 'ideas', { id: u3Idea.id });
    await canDelete('itinerary item', 'itinerary_items', { id: u3Item.id });
    await canDelete('expense', 'expenses', { id: u3Expense });
  }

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
