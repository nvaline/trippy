// End-to-end member removal across THREE real signed-in users (F-190).
//
// The finding: removal from an experience was undone by the invite link the
// removed member already held — join_experience_by_token gated on token
// validity alone, so a removed member re-inserted themselves by revisiting
// the URL. The fix records removals (experience_member_removals, written by
// the remove_experience_member RPC that replaced the raw DELETE policy),
// makes the token path refuse anyone with a record, and makes accepting a
// directed invite the deliberate re-admit path that clears it.
//
// Three accounts because the boundary has three sides: the admin who may
// remove, the member who may not, and the removed person who must stay out
// via the token they still hold — while everyone else's copy of the same
// token keeps working.
//
// Dev only, and self-contained: it creates its own experience, cleans up
// after itself, and asserts on state read back rather than on call success.
// A PostgREST delete/update that RLS filtered to zero rows still answers 204,
// so "no error" proves nothing — every assertion here re-reads.
//
// Run: node audit/probes/suites/member-removal-e2e.mjs
// (standalone, not through audit-probe.mjs: that harness signs in one user.)

import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const DEV_PROJECT_REF = 'iyajwrexifaeqqnkepvy';
const DEV_URL = `https://${DEV_PROJECT_REF}.supabase.co`;
const DEV_PUBLISHABLE_KEY = 'sb_publishable_rEN6iJin-cezdCfn705_8A_Z5iXShzT';

if (process.env.SUPABASE_URL && !process.env.SUPABASE_URL.includes(DEV_PROJECT_REF)) {
  console.error('member-removal-e2e: SUPABASE_URL points somewhere that is not dev. Refusing to run.');
  process.exit(1);
}

// Split on either line ending, and trim — see invite-flow-e2e.mjs for the
// CRLF story this pattern exists to survive.
const env = {};
for (const line of readFileSync('.env.audit', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z_0-9]+)\s*=\s*(.*?)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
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
    console.error(`member-removal-e2e: DEV_USER_${n}_EMAIL/PASSWORD missing from .env.audit`);
    process.exit(1);
  }
  const client = createClient(DEV_URL, DEV_PUBLISHABLE_KEY, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) {
    console.error(`member-removal-e2e: ${email} could not sign in: ${error.message}`);
    process.exit(1);
  }
  return { client, id: data.user.id, email };
}

/** Makes u1 and u2 accepted friends through the real two-step path. */
async function befriend(u1, u2) {
  await u1.client.from('friendships').delete().or(`user_id_1.eq.${u2.id},user_id_2.eq.${u2.id}`);
  const { data: row, error } = await u1.client
    .from('friendships')
    .insert({ user_id_1: u1.id, user_id_2: u2.id, requested_by: u1.id })
    .select('id')
    .single();
  if (error) throw new Error(`befriend insert: ${error.message}`);
  const { error: acceptError } = await u2.client.rpc('accept_friend_request', { p_friendship_id: row.id });
  if (acceptError) throw new Error(`befriend accept: ${acceptError.message}`);
  return row.id;
}

/** Membership as the app experiences it: can this user read the experience? */
async function isMember(user, experienceId) {
  const { data } = await user.client.from('experiences').select('id').eq('id', experienceId).maybeSingle();
  return data !== null;
}

const [owner, target, bystander] = [await signIn(1), await signIn(2), await signIn(3)];
console.log(`member-removal-e2e · dev (${DEV_PROJECT_REF})`);
console.log(`  owner:     ${owner.email}\n  target:    ${target.email}\n  bystander: ${bystander.email}\n`);

const cleanup = { experienceId: null, friendshipIds: [] };

try {
  // ---- setup: owner's experience, one shared invite link, two joiners -----
  const { data: experience, error: createError } = await owner.client
    .from('experiences')
    .insert({
      name: '[e2e] member removal',
      location: 'Test',
      start_date: '2026-09-01',
      end_date: '2026-09-03',
      created_by: owner.id,
    })
    .select('id')
    .single();
  if (createError) throw new Error(`create experience: ${createError.message}`);
  cleanup.experienceId = experience.id;

  const { data: invite, error: inviteError } = await owner.client
    .from('experience_invites')
    .insert({ experience_id: experience.id, created_by: owner.id })
    .select('token')
    .single();
  if (inviteError) throw new Error(`create invite link: ${inviteError.message}`);

  const joinTarget = await target.client.rpc('join_experience_by_token', { p_token: invite.token });
  check('target joins via the link', !joinTarget.error && (await isMember(target, experience.id)), joinTarget.error?.message ?? 'member');

  const joinBystander = await bystander.client.rpc('join_experience_by_token', { p_token: invite.token });
  check('bystander joins via the same link', !joinBystander.error && (await isMember(bystander, experience.id)), joinBystander.error?.message ?? 'member');

  // ---- who may remove ------------------------------------------------------
  const byMember = await bystander.client.rpc('remove_experience_member', {
    p_experience_id: experience.id,
    p_user_id: target.id,
  });
  check('a non-admin member cannot remove anyone', !!byMember.error, byMember.error?.message ?? 'REMOVAL SUCCEEDED');
  check('…and the target is still a member', await isMember(target, experience.id), 'still readable');

  const ownerRemoval = await owner.client.rpc('remove_experience_member', {
    p_experience_id: experience.id,
    p_user_id: owner.id,
  });
  check('the owner row cannot be removed', !!ownerRemoval.error, ownerRemoval.error?.message ?? 'REMOVED THE OWNER');

  // The dropped policy must not have taken the definer paths with it: raw
  // deletes were never client work, and now nothing row-level permits them.
  const rawDelete = await owner.client
    .from('experience_members')
    .delete()
    .eq('experience_id', experience.id)
    .eq('user_id', target.id)
    .select('user_id');
  check(
    'a raw roster DELETE no longer works, even for the admin',
    !rawDelete.error && (rawDelete.data ?? []).length === 0 && (await isMember(target, experience.id)),
    rawDelete.error?.message ?? `filtered to ${(rawDelete.data ?? []).length} rows`,
  );

  // ---- the removal ---------------------------------------------------------
  const removed = await owner.client.rpc('remove_experience_member', {
    p_experience_id: experience.id,
    p_user_id: target.id,
  });
  check('the admin removes the target', !removed.error, removed.error?.message ?? 'removed');
  check('…and the target can no longer read the experience', !(await isMember(target, experience.id)), 'locked out');
  check('…while the bystander is untouched', await isMember(bystander, experience.id), 'still a member');

  // ---- F-190 itself: the token the target still holds ----------------------
  const rejoin = await target.client.rpc('join_experience_by_token', { p_token: invite.token });
  check('the removed member cannot rejoin with the link they hold', !!rejoin.error, rejoin.error?.message ?? 'REJOINED');
  check('…and is measurably still not a member', !(await isMember(target, experience.id)), 'still locked out');

  // The record itself is client-invisible in both directions: reads see
  // nothing, and the removed member cannot delete their own ban.
  const peek = await owner.client.from('experience_member_removals').select('user_id').eq('experience_id', experience.id);
  check('the removal record is not readable, even by the admin', (peek.data ?? []).length === 0 && !peek.error?.message?.includes('does not exist'), peek.error?.message ?? 'empty');

  await target.client.from('experience_member_removals').delete().eq('experience_id', experience.id).eq('user_id', target.id);
  const rejoinAfterTamper = await target.client.rpc('join_experience_by_token', { p_token: invite.token });
  check('the removed member cannot delete their own record and rejoin', !!rejoinAfterTamper.error, rejoinAfterTamper.error?.message ?? 'TAMPER WORKED');

  // ---- the deliberate re-admit path ----------------------------------------
  cleanup.friendshipIds.push(await befriend(owner, target));
  const { data: directed, error: directedError } = await owner.client
    .from('experience_member_invites')
    .insert({ experience_id: experience.id, invitee_id: target.id, invited_by: owner.id })
    .select('id')
    .single();
  if (directedError) throw new Error(`directed invite: ${directedError.message}`);

  const accepted = await target.client.rpc('accept_experience_invite', { p_invite_id: directed.id });
  check('a directed invite re-admits the removed member', !accepted.error && (await isMember(target, experience.id)), accepted.error?.message ?? 'member again');

  // Acceptance must have cleared the record: the shared link works for them
  // again, exactly as it does for anyone else.
  const tokenAfterReadmit = await target.client.rpc('join_experience_by_token', { p_token: invite.token });
  check('re-admission clears the record — the link works again', !tokenAfterReadmit.error, tokenAfterReadmit.error?.message ?? 'accepted');

  // ---- a second removal cycle exercises the record upsert ------------------
  const removedAgain = await owner.client.rpc('remove_experience_member', {
    p_experience_id: experience.id,
    p_user_id: target.id,
  });
  const rejoinAgain = await target.client.rpc('join_experience_by_token', { p_token: invite.token });
  check(
    'a second removal blocks the link again',
    !removedAgain.error && !!rejoinAgain.error && !(await isMember(target, experience.id)),
    removedAgain.error?.message ?? rejoinAgain.error?.message ?? 'REJOINED',
  );
  // ---- leaving voluntarily (F-236) ----------------------------------------
  //
  // Written before the migration that permits it: until then the first check
  // here fails with "Only admins can remove members", which IS the finding.
  //
  // The bystander is the subject rather than the target, because the target is
  // carrying a removal record by this point and the whole question below is
  // what happens when there ISN'T one.
  const selfLeave = await bystander.client.rpc('remove_experience_member', {
    p_experience_id: experience.id,
    p_user_id: bystander.id,
  });
  check('a member can remove themselves', !selfLeave.error, selfLeave.error?.message ?? 'left');
  check('…and can no longer read the experience', !(await isMember(bystander, experience.id)), 'gone');

  // THE assertion that separates leaving from being removed. A voluntary
  // departure deliberately writes no experience_member_removals row, so the
  // link they still hold keeps working — and rejoining is the only way to
  // observe that from a client, since the record is unreadable by design.
  // The precondition is part of the assertion. Without it this passed against
  // the UNMIGRATED database — the leave had failed, so the bystander was still
  // a member, and "can they get back in" was trivially yes. A rejoin check is
  // meaningless unless the leave actually happened.
  const leftBeforeRejoin = !(await isMember(bystander, experience.id));
  const rejoinAfterLeaving = await bystander.client.rpc('join_experience_by_token', { p_token: invite.token });
  check(
    'leaving wrote no removal record — the same link lets them back in',
    leftBeforeRejoin && !rejoinAfterLeaving.error && (await isMember(bystander, experience.id)),
    leftBeforeRejoin
      ? (rejoinAfterLeaving.error?.message ?? 'member again')
      : 'VACUOUS — they never left, so rejoining proves nothing',
  );

  // The owner is pinned by `role <> 'owner'` in the DELETE. Re-checked here
  // against the SELF path specifically: the earlier owner assertion ran while
  // the admin gate would have caught it anyway, so it never exercised this.
  const ownerLeave = await owner.client.rpc('remove_experience_member', {
    p_experience_id: experience.id,
    p_user_id: owner.id,
  });
  check(
    'the owner still cannot leave their own experience',
    !!ownerLeave.error && (await isMember(owner, experience.id)),
    ownerLeave.error?.message ?? 'THE OWNER LEFT',
  );

  // The regression that matters. Relaxing the admin gate to admit self-removal
  // is exactly the edit that could admit removing anyone — so the negative is
  // re-proved after the change, not assumed to have survived it.
  const stillCannotRemoveOthers = await bystander.client.rpc('remove_experience_member', {
    p_experience_id: experience.id,
    p_user_id: owner.id,
  });
  check(
    'a plain member still cannot remove someone else',
    !!stillCannotRemoveOthers.error && (await isMember(owner, experience.id)),
    stillCannotRemoveOthers.error?.message ?? 'REMOVED SOMEONE ELSE',
  );

  // …including someone who is not the owner, where no `role <> 'owner'` pin
  // would mask a broken gate.
  const cannotRemoveAPeer = await bystander.client.rpc('remove_experience_member', {
    p_experience_id: experience.id,
    p_user_id: target.id,
  });
  check(
    '…nor a non-owner peer, where the owner pin would not have saved us',
    !!cannotRemoveAPeer.error,
    cannotRemoveAPeer.error?.message ?? 'REMOVED A PEER',
  );
} finally {
  // ---- cleanup --------------------------------------------------------------
  if (cleanup.experienceId) {
    // Deleting the experience cascades its invites, members and removal rows.
    await owner.client.from('experiences').delete().eq('id', cleanup.experienceId);
    const { data: gone } = await owner.client
      .from('experiences')
      .select('id')
      .eq('id', cleanup.experienceId)
      .maybeSingle();
    check('cleanup: probe experience removed', gone === null, gone ? 'STILL PRESENT — remove by hand' : 'deleted');
  }
  for (const id of cleanup.friendshipIds) {
    await owner.client.from('friendships').delete().eq('id', id);
    await target.client.from('friendships').delete().eq('id', id);
  }

  await Promise.all([owner.client.auth.signOut(), target.client.auth.signOut(), bystander.client.auth.signOut()]);

  console.log(`\n${passed} passed, ${failed} failed of ${passed + failed}`);
  process.exit(failed > 0 ? 1 : 0);
}
