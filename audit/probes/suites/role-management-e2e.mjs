// Role management across THREE real signed-in users (F-144).
//
// The `admin` role sat in the check constraint and in is_experience_admin()
// from the day the roster was written, with nothing able to assign it — and
// since F-275 that unreachable branch is the gate on the media/ideas DELETE
// policies, delete_comment, the storage delete policy and
// remove_experience_member. This suite proves the branch is now reachable and
// that reaching it grants exactly what F-275 built against it: moderation and
// roster rights, never trip ownership.
//
// Three accounts, and the third matters for the same reason as in
// organiser-moderation-e2e: two can show "the owner may, a member may not",
// but only a third can show a freshly PROMOTED member gains rights while an
// unpromoted peer still lacks them — the difference between "roles work" and
// "everyone got moderation".
//
// The transfer half proves the headline F-144 kept open: an owner can hand
// over and then leave. Both halves of ownership must move together
// (experiences.created_by and the owner role row), so both are asserted.
//
// Dev only, self-contained, cleans up after itself — note cleanup runs as the
// NEW owner, because after the transfer only they can delete the experience,
// which is itself an assertion that created_by really moved.
//
// Run: node audit/probes/suites/role-management-e2e.mjs
// (standalone, not through audit-probe.mjs: that harness signs in one user.)

import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const DEV_PROJECT_REF = 'iyajwrexifaeqqnkepvy';
const DEV_URL = `https://${DEV_PROJECT_REF}.supabase.co`;
const DEV_PUBLISHABLE_KEY = 'sb_publishable_rEN6iJin-cezdCfn705_8A_Z5iXShzT';

if (process.env.SUPABASE_URL && !process.env.SUPABASE_URL.includes(DEV_PROJECT_REF)) {
  console.error('role-management-e2e: SUPABASE_URL points somewhere that is not dev. Refusing to run.');
  process.exit(1);
}

// Split on either line ending: a `.` never matches `\r`, so /(.*)$/ silently
// fails on a CRLF line and reports keys "missing" from a file that has them.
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
    console.error(`role-management-e2e: DEV_USER_${n}_EMAIL/PASSWORD missing from .env.audit`);
    process.exit(1);
  }
  const client = createClient(DEV_URL, DEV_PUBLISHABLE_KEY, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) {
    console.error(`role-management-e2e: ${email} could not sign in: ${error.message}`);
    process.exit(1);
  }
  return { client, id: data.user.id, email };
}

const owner = await signIn(1);
const promotee = await signIn(2);
const bystander = await signIn(3);

console.log(`\nrole-management-e2e · dev (${DEV_PROJECT_REF})`);
console.log(`  owner      ${owner.email}  (creates the trip, promotes, transfers)`);
console.log(`  promotee   ${promotee.email}  (member → admin → member → owner)`);
console.log(`  bystander  ${bystander.email}  (a member throughout, the control)\n`);

const cleanup = { experienceId: null, deleter: null };

/** Read a member's role, as someone who can see the roster. */
async function roleOf(experienceId, userId, asWho = owner) {
  const { data } = await asWho.client
    .from('experience_members')
    .select('role')
    .eq('experience_id', experienceId)
    .eq('user_id', userId)
    .maybeSingle();
  return data?.role ?? null;
}

try {
  // ---- setup ---------------------------------------------------------------
  const { data: created, error: createError } = await owner.client
    .from('experiences')
    .insert({
      name: '[e2e] role management',
      location: 'Lisbon, Portugal',
      start_date: '2026-09-01',
      end_date: '2026-09-05',
      created_by: owner.id,
    })
    .select('id')
    .single();
  if (createError) throw new Error(`setup create experience: ${createError.message}`);
  cleanup.experienceId = created.id;
  cleanup.deleter = owner;

  const { data: invite, error: inviteError } = await owner.client
    .from('experience_invites')
    .insert({ experience_id: created.id, created_by: owner.id })
    .select('token')
    .single();
  if (inviteError) throw new Error(`setup create invite: ${inviteError.message}`);

  for (const who of [promotee, bystander]) {
    const { error } = await who.client.rpc('join_experience_by_token', { p_token: invite.token });
    if (error) throw new Error(`setup join (${who.email}): ${error.message}`);
  }

  check('setup: both joiners hold the member role', await (async () => {
    return (await roleOf(created.id, promotee.id)) === 'member'
      && (await roleOf(created.id, bystander.id)) === 'member';
  })());

  // ---- set_experience_member_role: who may call it -------------------------
  const { error: memberPromotes } = await promotee.client.rpc('set_experience_member_role', {
    p_experience_id: created.id,
    p_user_id: bystander.id,
    p_role: 'admin',
  });
  check('a plain member CANNOT change roles', memberPromotes !== null,
    memberPromotes ? memberPromotes.message : 'NO ERROR — it was allowed');
  check('…and the target really is untouched', (await roleOf(created.id, bystander.id)) === 'member',
    'an RPC error alone could coexist with a half-applied write');

  const { error: promoteError } = await owner.client.rpc('set_experience_member_role', {
    p_experience_id: created.id,
    p_user_id: promotee.id,
    p_role: 'admin',
  });
  check('the owner CAN promote a member to admin', promoteError === null,
    promoteError ? promoteError.message : '');
  check('…and the role reads back as admin', (await roleOf(created.id, promotee.id)) === 'admin');

  const { error: adminPromotes } = await promotee.client.rpc('set_experience_member_role', {
    p_experience_id: created.id,
    p_user_id: bystander.id,
    p_role: 'admin',
  });
  check('an ADMIN still cannot promote — role management is owner-only', adminPromotes !== null,
    adminPromotes ? adminPromotes.message : 'NO ERROR — an admin can grow the admin set');

  // ---- what the promotion actually grants ----------------------------------
  const { data: ideaRow, error: ideaError } = await bystander.client
    .from('ideas')
    .insert({ experience_id: created.id, suggested_by: bystander.id, body: '[e2e] idea an admin moderates' })
    .select('id')
    .single();
  if (ideaError) throw new Error(`post idea: ${ideaError.message}`);

  await promotee.client.from('ideas').delete().eq('id', ideaRow.id);
  const { data: ideaGone } = await owner.client.from('ideas').select('id').eq('id', ideaRow.id).maybeSingle();
  check('the new admin CAN delete someone else\'s idea (F-275\'s policies extend, no rewrite)',
    ideaGone === null);

  const { data: msgRow, error: msgError } = await bystander.client
    .from('chat_messages')
    .insert({ experience_id: created.id, author_id: bystander.id, body: '[e2e] message an admin moderates' })
    .select('id')
    .single();
  if (msgError) throw new Error(`post chat message: ${msgError.message}`);

  const { error: adminDeletesChat } = await promotee.client.rpc('delete_chat_message', {
    p_message_id: msgRow.id,
  });
  check('the new admin CAN delete someone else\'s chat message (the created_by gate is migrated)',
    adminDeletesChat === null, adminDeletesChat ? adminDeletesChat.message : '');

  const { data: tombstone } = await owner.client
    .from('chat_messages')
    .select('body, deleted_at, deleted_by')
    .eq('id', msgRow.id)
    .single();
  check('…tombstoned with deleted_by naming the ADMIN', tombstone?.body === null && tombstone?.deleted_by === promotee.id);

  const { data: ownerMsg, error: ownerMsgError } = await owner.client
    .from('chat_messages')
    .insert({ experience_id: created.id, author_id: owner.id, body: '[e2e] message a member must not touch' })
    .select('id')
    .single();
  if (ownerMsgError) throw new Error(`post owner chat message: ${ownerMsgError.message}`);

  const { error: memberDeletesChat } = await bystander.client.rpc('delete_chat_message', {
    p_message_id: ownerMsg.id,
  });
  check('a plain member still CANNOT delete others\' chat — the alignment widened admins, not everyone',
    memberDeletesChat !== null, memberDeletesChat ? memberDeletesChat.message : 'NO ERROR');

  // ---- the owner row is untouchable here -----------------------------------
  const { error: moveOwner } = await owner.client.rpc('set_experience_member_role', {
    p_experience_id: created.id,
    p_user_id: owner.id,
    p_role: 'member',
  });
  check('the owner\'s own row is refused BY NAME — the "last owner" this RPC exists to protect',
    moveOwner !== null && moveOwner.message.includes('transfer ownership'),
    moveOwner ? moveOwner.message : 'NO ERROR — the trip could be stranded ownerless');

  const { error: mintOwner } = await owner.client.rpc('set_experience_member_role', {
    p_experience_id: created.id,
    p_user_id: bystander.id,
    p_role: 'owner',
  });
  check('\'owner\' is not a value this RPC will write', mintOwner !== null,
    mintOwner ? mintOwner.message : 'NO ERROR — a second owner was minted');

  const { error: ghostTarget } = await owner.client.rpc('set_experience_member_role', {
    p_experience_id: created.id,
    p_user_id: '00000000-0000-0000-0000-000000000000',
    p_role: 'admin',
  });
  check('a non-member target is refused', ghostTarget !== null,
    ghostTarget ? ghostTarget.message : 'NO ERROR');

  // ---- demotion takes the rights back --------------------------------------
  const { error: demoteError } = await owner.client.rpc('set_experience_member_role', {
    p_experience_id: created.id,
    p_user_id: promotee.id,
    p_role: 'member',
  });
  check('the owner CAN demote an admin back to member', demoteError === null,
    demoteError ? demoteError.message : '');

  const { data: idea2, error: idea2Error } = await bystander.client
    .from('ideas')
    .insert({ experience_id: created.id, suggested_by: bystander.id, body: '[e2e] idea a DEMOTED admin must not touch' })
    .select('id')
    .single();
  if (idea2Error) throw new Error(`post idea 2: ${idea2Error.message}`);

  await promotee.client.from('ideas').delete().eq('id', idea2.id);
  const { data: idea2There } = await owner.client.from('ideas').select('id').eq('id', idea2.id).maybeSingle();
  check('…and the demoted admin\'s moderation rights are GONE — the row survived',
    idea2There !== null, 'a filtered DELETE answers 204, so only the surviving row proves refusal');

  // ---- transfer_experience_ownership ---------------------------------------
  const { error: memberTransfers } = await promotee.client.rpc('transfer_experience_ownership', {
    p_experience_id: created.id,
    p_new_owner: promotee.id,
  });
  check('a member cannot transfer ownership to themselves or anyone', memberTransfers !== null,
    memberTransfers ? memberTransfers.message : 'NO ERROR — ownership was taken, not given');

  const { error: transferToGhost } = await owner.client.rpc('transfer_experience_ownership', {
    p_experience_id: created.id,
    p_new_owner: '00000000-0000-0000-0000-000000000000',
  });
  check('ownership cannot land outside the membership (F-187\'s consent boundary)', transferToGhost !== null,
    transferToGhost ? transferToGhost.message : 'NO ERROR');

  const { error: transferToSelf } = await owner.client.rpc('transfer_experience_ownership', {
    p_experience_id: created.id,
    p_new_owner: owner.id,
  });
  check('transfer to yourself is refused', transferToSelf !== null,
    transferToSelf ? transferToSelf.message : 'NO ERROR');

  const { error: transferError } = await owner.client.rpc('transfer_experience_ownership', {
    p_experience_id: created.id,
    p_new_owner: promotee.id,
  });
  check('the owner CAN hand the trip over', transferError === null,
    transferError ? transferError.message : '');
  // Only hand cleanup to the promotee if ownership actually moved: on a
  // fail-first run the transfer errors, the owner still owns the row, and a
  // promotee cleanup DELETE would be RLS-filtered to zero rows — "no error",
  // nothing deleted, an orphan left on dev. That happened; hence the guard.
  if (transferError === null) {
    cleanup.deleter = promotee;
  }

  check('…the new owner holds the owner role', (await roleOf(created.id, promotee.id, promotee)) === 'owner');
  check('…the old owner drops to admin, not out', (await roleOf(created.id, owner.id, promotee)) === 'admin');

  const { data: expRow } = await promotee.client
    .from('experiences')
    .select('created_by')
    .eq('id', created.id)
    .single();
  check('…and created_by moved WITH the role — the two halves of ownership stay one owner',
    expRow?.created_by === promotee.id,
    'isCreator and is_experience_admin read different columns; both must answer the same name');

  // ---- what the transfer makes possible ------------------------------------
  const { error: newOwnerLeaves } = await promotee.client.rpc('remove_experience_member', {
    p_experience_id: created.id,
    p_user_id: promotee.id,
  });
  check('the NEW owner cannot leave — the pin followed the role', newOwnerLeaves !== null,
    newOwnerLeaves ? newOwnerLeaves.message : 'NO ERROR — an ownerless trip');

  const { error: exOwnerLeaves } = await owner.client.rpc('remove_experience_member', {
    p_experience_id: created.id,
    p_user_id: owner.id,
  });
  check('the EX-owner can leave — hand over first, then out: the door F-144 kept open', exOwnerLeaves === null,
    exOwnerLeaves ? exOwnerLeaves.message : '');

  const { data: exOwnerSees } = await owner.client
    .from('experiences')
    .select('id')
    .eq('id', created.id)
    .maybeSingle();
  check('…and the experience is really out of their view', exOwnerSees === null,
    'created_by no longer names them, so the SELECT fallback clause cannot readmit them');
} finally {
  if (cleanup.experienceId && cleanup.deleter) {
    await cleanup.deleter.client.from('experiences').delete().eq('id', cleanup.experienceId);
    // Verified by re-read, not by the absence of an error: a DELETE that RLS
    // filtered to zero rows answers 204 and leaves an orphan on dev.
    const { data: leak } = await cleanup.deleter.client
      .from('experiences')
      .select('id')
      .eq('id', cleanup.experienceId)
      .maybeSingle();
    check('cleanup: the probe experience is removed (by whoever owns it now)', leak === null,
      leak ? `experience ${cleanup.experienceId} SURVIVED cleanup` : '');
  }
}

console.log(`\n${passed} passed, ${failed} failed of ${passed + failed}\n`);
process.exit(failed === 0 ? 0 : 1);
