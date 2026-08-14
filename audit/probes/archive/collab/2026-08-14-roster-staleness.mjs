// The roster is fetched once and never refreshed — 2026-08-14.
//
// ExperienceService.load() runs at construction of a root-provided service and
// is called again only by: accepting an in-app invite, setting a cover, the
// "try again" button, and ExperienceContext.verifyStillExists (which fires only
// on a 403/409 hint). It is NOT in ExperienceDetailComponent.onVisibilityChange
// and NOT behind any RefreshGate — so `experience.members` is a per-page-load
// snapshot while expenses/itinerary/ideas/timeline/shopping all re-read.
//
// This probe measures the DATABASE side of what that snapshot goes wrong about:
// what a member who joined after the snapshot looks like to the queries the
// open page keeps issuing, and what the server says when a stale roster is used
// to write.
//
// Dev only, one-shot, self-cleaning.
// Run: node audit/probes/archive/collab/2026-08-14-roster-staleness.mjs

import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const DEV_URL = 'https://iyajwrexifaeqqnkepvy.supabase.co';
const KEY = 'sb_publishable_rEN6iJin-cezdCfn705_8A_Z5iXShzT';

const env = {};
for (const line of readFileSync('.env.audit', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z_0-9]+)\s*=\s*(.*?)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
}
const mk = async (n) => {
  const c = createClient(DEV_URL, KEY, { auth: { persistSession: false } });
  const { data } = await c.auth.signInWithPassword({
    email: env[`DEV_USER_${n}_EMAIL`],
    password: env[`DEV_USER_${n}_PASSWORD`],
  });
  return { c, id: data.user.id, email: env[`DEV_USER_${n}_EMAIL`] };
};
const A = await mk(1); // the open page
const B = await mk(2); // already a member, has a fresh page
const C = await mk(3); // joins later
const say = console.log;
const err = (e) => (e ? `${e.code ?? '-'}: ${e.message}` : 'ok');

// The exact select the client issues for the roster (EXPERIENCE_SELECT, trimmed
// to the members half), so "what A's page holds" is measured, not assumed.
const ROSTER = 'id, name, experience_members ( user_id, role, profiles ( id, display_name ) )';

const TODAY = new Date().toISOString().slice(0, 10);
const { data: exp } = await A.c
  .from('experiences')
  .insert({ name: '[collab] roster 2026-08-14', start_date: TODAY, end_date: TODAY, created_by: A.id })
  .select('id')
  .single();
const E = exp.id;
const { data: inv } = await A.c.from('experience_invites').insert({ experience_id: E, created_by: A.id }).select('token').single();
await B.c.rpc('join_experience_by_token', { p_token: inv.token });
say(`lab experience ${E}`);

// A's page loads. This is the ONE roster read it will ever do.
const { data: snap } = await A.c.from('experiences').select(ROSTER).eq('id', E).single();
const cachedMembers = snap.experience_members.map((m) => m.user_id);
say(`\nA's page-load roster snapshot: ${cachedMembers.length} member(s)`);

// ---------------------------------------------------------------------------
say('\n=== N1 · C joins after A\'s page loaded ===');
{
  const join = await C.c.rpc('join_experience_by_token', { p_token: inv.token });
  say(`  C joins -> ${err(join.error)}`);
  const { data: live } = await A.c.from('experiences').select(ROSTER).eq('id', E).single();
  say(`  server roster now: ${live.experience_members.length} member(s)`);
  say(`  A's cached roster still: ${cachedMembers.length} member(s) — nothing re-reads it`);
  const isDeparted = (id) => !cachedMembers.includes(id);
  say(`  ExperienceContext.isDeparted(C) against A's cache = ${isDeparted(C.id)}`);
  say('  -> the expenses tab renders "(no longer a member)" for anyone that');
  say('     predicate answers true for. It cannot tell "left" from "just joined".');
}

// ---------------------------------------------------------------------------
say('\n=== N2 · B (fresh page) books an expense that includes C ===');
{
  const ce = await B.c.rpc('create_expense', {
    p_experience_id: E,
    p_description: 'N2 group dinner',
    p_amount: 30,
    p_expense_date: TODAY,
    p_split_method: 'even',
    p_shares: [
      { user_id: A.id, share_amount: 10 },
      { user_id: B.id, share_amount: 10 },
      { user_id: C.id, share_amount: 10 },
    ],
  });
  say(`  B creates it -> ${err(ce.error)}`);
  // A's expenses tab DOES re-read (RefreshGate), so the split arrives…
  const { data: exps } = await A.c
    .from('expenses')
    .select('description, expense_splits ( user_id, share_amount )')
    .eq('experience_id', E);
  const participants = exps.flatMap((e) => e.expense_splits.map((s) => s.user_id));
  say(`  A's refreshed expenses name ${new Set(participants).size} participants`);
  const mislabelled = [...new Set(participants)].filter((id) => !cachedMembers.includes(id));
  say(`  …of which ${mislabelled.length} are absent from A's roster snapshot`);
  say(`  A therefore renders: "${mislabelled.length ? 'dev3 (no longer a member)' : '-'}" beside a live debt`);
}

// ---------------------------------------------------------------------------
say('\n=== N3 · A writes using the stale roster after C leaves ===');
{
  const leave = await C.c.rpc('remove_experience_member', { p_experience_id: E, p_user_id: C.id });
  say(`  C leaves -> ${err(leave.error)}`);
  // A's page still lists C in the expense participant checkboxes and the
  // itinerary invite picker, because both read context.experience.members.
  const staleRoster = [...new Set([...cachedMembers, C.id])];
  const ce = await A.c.rpc('create_expense', {
    p_experience_id: E,
    p_description: 'N3 split with a departed member',
    p_amount: 10,
    p_expense_date: TODAY,
    p_split_method: 'even',
    p_shares: staleRoster.map((id) => ({ user_id: id, share_amount: 10 / staleRoster.length })),
  });
  say(`  A submits a split naming ${staleRoster.length} people -> ${err(ce.error)}`);
  say('  (describeRpcWriteError surfaces P0001 verbatim, so this exact sentence');
  say('   is what the user reads — it names no name, and the form still lists them.)');
}

// ---------------------------------------------------------------------------
say('\n=== N4 · A is promoted, then demoted, with the page still open ===');
{
  // A is the owner here, so use B for the role work.
  const up = await A.c.rpc('set_experience_member_role', { p_experience_id: E, p_user_id: B.id, p_role: 'admin' });
  say(`  A promotes B to admin -> ${err(up.error)}`);
  const { data: liveRole } = await A.c
    .from('experience_members')
    .select('role')
    .eq('experience_id', E)
    .eq('user_id', B.id)
    .single();
  const cachedRole = snap.experience_members.find((m) => m.user_id === B.id)?.role;
  say(`  server role=${liveRole.role}; B's open page still holds role=${cachedRole}`);
  say('  isExperienceOrganiser() reads the cached role, so B gets no moderation');
  say('  controls until a full page reload — the authority is real but invisible.');

  // Now the other direction: B (believing itself admin after a reload) is
  // demoted, and its page keeps offering Remove.
  const down = await A.c.rpc('set_experience_member_role', { p_experience_id: E, p_user_id: B.id, p_role: 'member' });
  say(`  A demotes B -> ${err(down.error)}`);
  const stillRemoves = await B.c.rpc('remove_experience_member', { p_experience_id: E, p_user_id: A.id });
  say(`  demoted B presses the Remove button its page still shows -> ${err(stillRemoves.error)}`);
  const stillDeletesChat = await A.c.from('chat_messages').insert({ experience_id: E, author_id: A.id, body: 'N4 target' }).select('id').single();
  const modAttempt = await B.c.rpc('delete_chat_message', { p_message_id: stillDeletesChat.data.id });
  say(`  demoted B moderates a message -> ${err(modAttempt.error)}`);
  say('  -> server refuses both. Stale UI offering it is a LOW; the server is correct.');
}

const del = await A.c.from('experiences').delete().eq('id', E);
const { data: left } = await A.c.from('experiences').select('id').eq('id', E);
say(`\nteardown: delete -> ${err(del.error)}; rows remaining = ${left.length}`);
await A.c.auth.signOut();
await B.c.auth.signOut();
await C.c.auth.signOut();
