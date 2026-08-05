// End-to-end invite flow across THREE real signed-in users (F-150, F-214).
//
// The per-user probe suite (member-invites.mjs) can only prove denials: one
// client cannot manufacture an accepted friendship without committing the
// forgery F-214 closed. This suite has three real accounts, so it proves the
// half that matters most — that the feature actually works — alongside the
// denials, and it covers the three paths nothing had ever executed: accept,
// decline, and revoke.
//
// Dev only, and self-contained: it creates its own experience, cleans up
// after itself, and asserts on state read back rather than on call success.
// A PostgREST delete/update that RLS filtered to zero rows still answers 204,
// so "no error" proves nothing — every assertion here re-reads.
//
// Run: node audit/probes/suites/invite-flow-e2e.mjs
// (standalone, not through audit-probe.mjs: that harness signs in one user.)

import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const DEV_PROJECT_REF = 'iyajwrexifaeqqnkepvy';
const DEV_URL = `https://${DEV_PROJECT_REF}.supabase.co`;
const DEV_PUBLISHABLE_KEY = 'sb_publishable_rEN6iJin-cezdCfn705_8A_Z5iXShzT';

if (process.env.SUPABASE_URL && !process.env.SUPABASE_URL.includes(DEV_PROJECT_REF)) {
  console.error('invite-flow-e2e: SUPABASE_URL points somewhere that is not dev. Refusing to run.');
  process.exit(1);
}

// Split on either line ending, and trim: a `.` never matches `\r`, so the
// usual /(.*)$/ silently fails on a CRLF line — which is exactly how the
// first run of this suite reported the keys "missing" from a file that
// plainly contained them. check-live-schema.mjs carries the same fragile
// pattern; it survives only because nothing has appended CRLF to that file.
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
    console.error(`invite-flow-e2e: DEV_USER_${n}_EMAIL/PASSWORD missing from .env.audit`);
    process.exit(1);
  }
  const client = createClient(DEV_URL, DEV_PUBLISHABLE_KEY, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) {
    console.error(`invite-flow-e2e: ${email} could not sign in: ${error.message}`);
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

const [one, two, three] = [await signIn(1), await signIn(2), await signIn(3)];
console.log(`invite-flow-e2e · dev (${DEV_PROJECT_REF})`);
console.log(`  user 1: ${one.email}\n  user 2: ${two.email}\n  user 3: ${three.email}\n`);

const cleanup = { experienceId: null, friendshipIds: [] };

try {
  // ---- setup: user 1 owns an experience; 1&2 are friends, 1&3 are not ----
  const { data: experience, error: createError } = await one.client
    .from('experiences')
    .insert({
      name: '[e2e] invite flow',
      location: 'Test',
      start_date: '2026-09-01',
      end_date: '2026-09-03',
      created_by: one.id,
    })
    .select('id')
    .single();
  if (createError) throw new Error(`create experience: ${createError.message}`);
  cleanup.experienceId = experience.id;
  cleanup.friendshipIds.push(await befriend(one, two));

  // ---- the denial: a non-friend cannot be invited ------------------------
  const nonFriend = await one.client.from('experience_member_invites').insert({
    experience_id: experience.id,
    invitee_id: three.id,
    invited_by: one.id,
  });
  check('non-friend cannot be invited', !!nonFriend.error, nonFriend.error?.message ?? 'INSERT SUCCEEDED');

  // ---- the permission: a friend can be, and sees it ----------------------
  const invited = await one.client
    .from('experience_member_invites')
    .insert({ experience_id: experience.id, invitee_id: two.id, invited_by: one.id })
    .select('id')
    .single();
  check('friend can be invited', !invited.error, invited.error?.message ?? `invite ${invited.data?.id}`);

  const { data: seen } = await two.client.rpc('list_my_experience_invites');
  const mine = (seen ?? []).find((i) => i.experience_id === experience.id);
  check('invitee sees the invitation, with names', !!mine, mine ? `"${mine.experience_name}" from ${mine.invited_by_name}` : 'not listed');

  // The invitee is not a member yet — the card is all they get.
  const { data: preview } = await two.client.from('experiences').select('id').eq('id', experience.id).maybeSingle();
  check('invitee is not a member before accepting', preview === null, preview ? 'CAN READ THE EXPERIENCE' : 'experience not readable');

  // A third party must not see other people's invitations.
  const { data: nosy } = await three.client.rpc('list_my_experience_invites');
  const leaked = (nosy ?? []).some((i) => i.experience_id === experience.id);
  check('a third party sees nothing of it', !leaked, leaked ? 'LEAKED' : 'none');

  // ---- duplicate and self-invite -----------------------------------------
  const dup = await one.client.from('experience_member_invites').insert({
    experience_id: experience.id,
    invitee_id: two.id,
    invited_by: one.id,
  });
  check('a duplicate invite is refused', !!dup.error, dup.error?.message ?? 'SECOND INSERT SUCCEEDED');

  const selfInvite = await one.client.from('experience_member_invites').insert({
    experience_id: experience.id,
    invitee_id: one.id,
    invited_by: one.id,
  });
  check('inviting yourself is refused', !!selfInvite.error, selfInvite.error?.message ?? 'SELF-INVITE SUCCEEDED');

  // ---- the invitee cannot promote themselves -----------------------------
  const forcedJoin = await two.client.from('experience_members').insert({
    experience_id: experience.id,
    user_id: two.id,
    role: 'owner',
  });
  check('an invitee cannot write themselves into the roster', !!forcedJoin.error, forcedJoin.error?.message ?? 'DIRECT MEMBER INSERT SUCCEEDED');

  // ---- DECLINE (never executed before) ------------------------------------
  const { error: declineError } = await two.client
    .from('experience_member_invites')
    .delete()
    .eq('id', invited.data.id);
  const { data: afterDecline } = await two.client.rpc('list_my_experience_invites');
  const stillThere = (afterDecline ?? []).some((i) => i.experience_id === experience.id);
  check('invitee can decline, and the invite is gone', !declineError && !stillThere, stillThere ? 'STILL LISTED' : 'removed');

  const { data: memberAfterDecline } = await two.client
    .from('experiences')
    .select('id')
    .eq('id', experience.id)
    .maybeSingle();
  check('declining does not join', memberAfterDecline === null, memberAfterDecline ? 'BECAME A MEMBER' : 'still not a member');

  // A declined invite must be re-sendable — the whole reason there is no
  // 'declined' status and decline is a row delete.
  const resent = await one.client
    .from('experience_member_invites')
    .insert({ experience_id: experience.id, invitee_id: two.id, invited_by: one.id })
    .select('id')
    .single();
  check('a declined invite can be sent again', !resent.error, resent.error?.message ?? `invite ${resent.data?.id}`);

  // ---- REVOKE (never executed before) -------------------------------------
  await one.client.from('experience_member_invites').delete().eq('id', resent.data.id);
  const { data: afterRevoke } = await two.client.rpc('list_my_experience_invites');
  check(
    'inviter can revoke, and it disappears for the invitee',
    !(afterRevoke ?? []).some((i) => i.experience_id === experience.id),
    'gone',
  );

  const revokedAccept = await two.client.rpc('accept_experience_invite', { p_invite_id: resent.data.id });
  check('a revoked invite cannot be accepted', !!revokedAccept.error, revokedAccept.error?.message ?? 'ACCEPTED A REVOKED INVITE');

  // ---- ACCEPT (the happy path) --------------------------------------------
  const final = await one.client
    .from('experience_member_invites')
    .insert({ experience_id: experience.id, invitee_id: two.id, invited_by: one.id })
    .select('id')
    .single();
  if (final.error) throw new Error(`final invite: ${final.error.message}`);

  const { data: joinedId, error: acceptError } = await two.client.rpc('accept_experience_invite', {
    p_invite_id: final.data.id,
  });
  check('invitee accepts', !acceptError && joinedId === experience.id, acceptError?.message ?? `joined ${joinedId}`);

  const { data: joined } = await two.client.from('experiences').select('id, name').eq('id', experience.id).maybeSingle();
  check('accepting makes them a real member', joined?.id === experience.id, joined ? `can read "${joined.name}"` : 'STILL NOT A MEMBER');

  const { data: roster } = await one.client
    .from('experience_members')
    .select('user_id, role')
    .eq('experience_id', experience.id);
  const theirRow = (roster ?? []).find((m) => m.user_id === two.id);
  check('they join as member, not owner', theirRow?.role === 'member', `role=${theirRow?.role ?? 'ABSENT'}`);

  const { data: consumed } = await two.client.rpc('list_my_experience_invites');
  check(
    'the invite is consumed by accepting',
    !(consumed ?? []).some((i) => i.experience_id === experience.id),
    'no longer listed',
  );

  // ---- an existing member cannot be re-invited -----------------------------
  const reinvite = await one.client.from('experience_member_invites').insert({
    experience_id: experience.id,
    invitee_id: two.id,
    invited_by: one.id,
  });
  check('an existing member cannot be re-invited', !!reinvite.error, reinvite.error?.message ?? 'RE-INVITE SUCCEEDED');

  // ---- the new member inherits the feature, not the roster -----------------
  cleanup.friendshipIds.push(await befriend(two, three));
  const byNewMember = await two.client
    .from('experience_member_invites')
    .insert({ experience_id: experience.id, invitee_id: three.id, invited_by: two.id })
    .select('id')
    .single();
  check('a newly joined member can invite their own friend', !byNewMember.error, byNewMember.error?.message ?? `invite ${byNewMember.data?.id}`);

  // ...but a non-member still cannot invite into it, even being someone's friend.
  const byOutsider = await three.client.from('experience_member_invites').insert({
    experience_id: experience.id,
    invitee_id: two.id,
    invited_by: three.id,
  });
  check('a non-member cannot invite into it', !!byOutsider.error, byOutsider.error?.message ?? 'OUTSIDER INVITE SUCCEEDED');

  // ---- F-214 regression, with a real second party --------------------------
  const forged = await three.client.from('friendships').insert({
    user_id_1: three.id,
    user_id_2: one.id,
    requested_by: three.id,
    status: 'accepted',
  });
  check('a friendship still cannot be forged as accepted', !!forged.error, forged.error?.message ?? 'FORGERY SUCCEEDED');
} finally {
  // ---- cleanup -------------------------------------------------------------
  if (cleanup.experienceId) {
    // Deleting the experience cascades its invites and members.
    await one.client.from('experiences').delete().eq('id', cleanup.experienceId);
    const { data: gone } = await one.client
      .from('experiences')
      .select('id')
      .eq('id', cleanup.experienceId)
      .maybeSingle();
    check('cleanup: probe experience removed', gone === null, gone ? 'STILL PRESENT — remove by hand' : 'deleted');
  }
  for (const id of cleanup.friendshipIds) {
    await one.client.from('friendships').delete().eq('id', id);
    await two.client.from('friendships').delete().eq('id', id);
  }

  await Promise.all([one.client.auth.signOut(), two.client.auth.signOut(), three.client.auth.signOut()]);

  console.log(`\n${passed} passed, ${failed} failed of ${passed + failed}`);
  process.exit(failed > 0 ? 1 : 0);
}
