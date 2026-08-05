// The edit boundary across THREE real signed-in users (F-142, F-145).
//
// The single-user suites (experience-edit.mjs, itinerary-edit.mjs) prove that
// the *creator* can edit and that the pinned columns are unwritable. Neither
// can prove the clause the features actually rest on: that someone else —
// including a fellow member, who can see everything — cannot edit at all.
// Reading the RPC's `created_by = auth.uid()` and the item's update policy is
// not the same as attempting the write, which is the whole premise of this
// directory.
//
// Three accounts rather than two, for the same reason the invite flow needed
// three: two can show "the creator may, a stranger may not", but only a third
// separates *member who is not the creator* from *non-member*. Those are
// different clauses — the experience RPC checks creation, while the itinerary
// policy checks creation on top of a membership-gated table — and a two-account
// run would leave the more likely attacker (a fellow traveller) untested.
//
// Dev only, self-contained, and every assertion re-reads the row: a PostgREST
// UPDATE that RLS filtered to zero rows answers 204, so "no error" proves
// nothing at all here.
//
// Run: node audit/probes/suites/edit-permissions-e2e.mjs
// (standalone, not through audit-probe.mjs: that harness signs in one user.)

import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const DEV_PROJECT_REF = 'iyajwrexifaeqqnkepvy';
const DEV_URL = `https://${DEV_PROJECT_REF}.supabase.co`;
const DEV_PUBLISHABLE_KEY = 'sb_publishable_rEN6iJin-cezdCfn705_8A_Z5iXShzT';

if (process.env.SUPABASE_URL && !process.env.SUPABASE_URL.includes(DEV_PROJECT_REF)) {
  console.error('edit-permissions-e2e: SUPABASE_URL points somewhere that is not dev. Refusing to run.');
  process.exit(1);
}

// Split on either line ending: a `.` never matches `\r`, so /(.*)$/ silently
// fails on a CRLF line and reports keys "missing" from a file that contains
// them. Same guard invite-flow-e2e.mjs carries, and the same reason.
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
    console.error(`edit-permissions-e2e: DEV_USER_${n}_EMAIL/PASSWORD missing from .env.audit`);
    process.exit(1);
  }
  const client = createClient(DEV_URL, DEV_PUBLISHABLE_KEY, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) {
    console.error(`edit-permissions-e2e: ${email} could not sign in: ${error.message}`);
    process.exit(1);
  }
  return { client, id: data.user.id, email };
}

const ORIGINAL = {
  name: '[e2e] edit permissions',
  location: 'Kyoto, Japan',
  start: '2026-08-11',
  end: '2026-08-13',
  title: '[e2e] original event',
  date: '2026-08-11',
  startTime: '09:00:00',
  endTime: '10:00:00',
};

const owner = await signIn(1);
const member = await signIn(2);
const outsider = await signIn(3);

console.log(`\nedit-permissions-e2e · dev (${DEV_PROJECT_REF})`);
console.log(`  owner    ${owner.email}`);
console.log(`  member   ${member.email}  (in the experience, did not create it)`);
console.log(`  outsider ${outsider.email} (not a member)\n`);

const cleanup = { experienceId: null };

try {
  // ---- setup: an experience owned by `owner`, with `member` joined ---------
  const { data: created, error: createError } = await owner.client
    .from('experiences')
    .insert({
      name: ORIGINAL.name,
      location: ORIGINAL.location,
      start_date: ORIGINAL.start,
      end_date: ORIGINAL.end,
      created_by: owner.id,
    })
    .select('id')
    .single();
  if (createError) throw new Error(`setup create experience: ${createError.message}`);
  cleanup.experienceId = created.id;

  // Joined the way a real member does: through the invite token, not by
  // inserting a membership row (which F-187 correctly made impossible).
  const { data: invite, error: inviteError } = await owner.client
    .from('experience_invites')
    .insert({ experience_id: created.id, created_by: owner.id })
    .select('token')
    .single();
  if (inviteError) throw new Error(`setup create invite: ${inviteError.message}`);

  const { error: joinError } = await member.client.rpc('join_experience_by_token', { p_token: invite.token });
  if (joinError) throw new Error(`setup member join: ${joinError.message}`);

  const { data: memberSees } = await member.client
    .from('experiences')
    .select('id')
    .eq('id', created.id)
    .maybeSingle();
  check('setup: the member can see the experience', memberSees !== null, 'membership is real, so a denial below is about editing');

  const { data: outsiderSees } = await outsider.client
    .from('experiences')
    .select('id')
    .eq('id', created.id)
    .maybeSingle();
  check('setup: the outsider cannot see the experience', outsiderSees === null);

  const { data: item, error: itemError } = await owner.client
    .from('itinerary_items')
    .insert({
      experience_id: created.id,
      created_by: owner.id,
      title: ORIGINAL.title,
      item_date: ORIGINAL.date,
      start_time: ORIGINAL.startTime,
      end_time: ORIGINAL.endTime,
      is_private: false,
    })
    .select('id')
    .single();
  if (itemError) throw new Error(`setup create itinerary item: ${itemError.message}`);

  const { data: memberSeesItem } = await member.client
    .from('itinerary_items')
    .select('id')
    .eq('id', item.id)
    .maybeSingle();
  check('setup: the member can see the itinerary item', memberSeesItem !== null, 'so the edit denial is not just invisibility');

  // ---- F-142: only the creator may edit the experience --------------------
  const memberEdit = await member.client.rpc('update_experience', {
    p_experience_id: created.id,
    p_location: 'Osaka, Japan',
    p_start_date: '2026-08-01',
    p_end_date: '2026-08-02',
  });
  check(
    'a member who did not create the experience cannot edit it',
    !!memberEdit.error,
    memberEdit.error?.message ?? 'EDIT SUCCEEDED',
  );

  const outsiderEdit = await outsider.client.rpc('update_experience', {
    p_experience_id: created.id,
    p_location: 'Nowhere',
    p_start_date: '2026-08-01',
    p_end_date: '2026-08-02',
  });
  check(
    'a non-member cannot edit the experience',
    !!outsiderEdit.error,
    outsiderEdit.error?.message ?? 'EDIT SUCCEEDED',
  );

  const { data: afterExperienceAttacks } = await owner.client
    .from('experiences')
    .select('name, location, start_date, end_date')
    .eq('id', created.id)
    .single();
  check(
    'neither attempt changed the experience',
    afterExperienceAttacks.name === ORIGINAL.name &&
      afterExperienceAttacks.location === ORIGINAL.location &&
      afterExperienceAttacks.start_date === ORIGINAL.start &&
      afterExperienceAttacks.end_date === ORIGINAL.end,
    JSON.stringify(afterExperienceAttacks),
  );

  // ---- F-145: only the creator may edit the itinerary item ----------------
  const memberItemEdit = await member.client
    .from('itinerary_items')
    .update({ title: '[e2e] retitled by a member', start_time: '20:00:00', end_time: '21:00:00' })
    .eq('id', item.id)
    .select('id');
  check(
    'a member cannot edit an itinerary item they did not create',
    !!memberItemEdit.error || (memberItemEdit.data?.length ?? 0) === 0,
    memberItemEdit.error?.message ?? `update matched ${memberItemEdit.data?.length ?? 0} rows`,
  );

  const outsiderItemEdit = await outsider.client
    .from('itinerary_items')
    .update({ title: '[e2e] retitled by an outsider' })
    .eq('id', item.id)
    .select('id');
  check(
    'a non-member cannot edit an itinerary item',
    !!outsiderItemEdit.error || (outsiderItemEdit.data?.length ?? 0) === 0,
    outsiderItemEdit.error?.message ?? `update matched ${outsiderItemEdit.data?.length ?? 0} rows`,
  );

  const { data: afterItemAttacks } = await owner.client
    .from('itinerary_items')
    .select('title, start_time, end_time')
    .eq('id', item.id)
    .single();
  check(
    'neither attempt changed the itinerary item',
    afterItemAttacks.title === ORIGINAL.title &&
      afterItemAttacks.start_time === ORIGINAL.startTime &&
      afterItemAttacks.end_time === ORIGINAL.endTime,
    JSON.stringify(afterItemAttacks),
  );

  // The system chat message is derived from the item by trigger, so a silent
  // edit would have rewritten it even if the row above looked untouched.
  const { data: messages } = await owner.client
    .from('chat_messages')
    .select('body')
    .eq('itinerary_item_id', item.id)
    .is('author_id', null);
  check(
    'the system chat message still describes the original event',
    messages?.length === 1 && messages[0].body.includes(ORIGINAL.title),
    messages?.[0]?.body ?? `${messages?.length ?? 0} messages`,
  );

  // ---- and the owner still can, which is the half that proves the rest -----
  const ownerEdit = await owner.client.rpc('update_experience', {
    p_experience_id: created.id,
    p_location: 'Osaka, Japan',
    p_start_date: '2026-08-12',
    p_end_date: '2026-08-14',
  });
  const { data: afterOwnerEdit } = await owner.client
    .from('experiences')
    .select('name, location, latitude, longitude')
    .eq('id', created.id)
    .single();
  check(
    'the creator can still edit the experience',
    !ownerEdit.error && afterOwnerEdit.location === 'Osaka, Japan',
    ownerEdit.error?.message ?? afterOwnerEdit.location,
  );
  check(
    'even the creator cannot rename the experience',
    afterOwnerEdit.name === ORIGINAL.name,
    afterOwnerEdit.name,
  );

  const ownerItemEdit = await owner.client
    .from('itinerary_items')
    .update({ title: '[e2e] retitled by the owner' })
    .eq('id', item.id)
    .select('id');
  const { data: afterOwnerItemEdit } = await owner.client
    .from('itinerary_items')
    .select('title')
    .eq('id', item.id)
    .single();
  check(
    'the creator can still edit the itinerary item',
    !ownerItemEdit.error && afterOwnerItemEdit.title === '[e2e] retitled by the owner',
    ownerItemEdit.error?.message ?? afterOwnerItemEdit.title,
  );

  // A member seeing a stale title would be a cache bug rather than a policy
  // one, but it is free to check while three clients are open.
  const { data: memberSeesEdit } = await member.client
    .from('itinerary_items')
    .select('title')
    .eq('id', item.id)
    .single();
  check(
    "the member sees the owner's edit",
    memberSeesEdit.title === '[e2e] retitled by the owner',
    memberSeesEdit.title,
  );
} finally {
  if (cleanup.experienceId) {
    // Cascades the invite, membership, itinerary item, attendees and the
    // system chat message.
    await owner.client.from('experiences').delete().eq('id', cleanup.experienceId);
    const { data: gone } = await owner.client
      .from('experiences')
      .select('id')
      .eq('id', cleanup.experienceId)
      .maybeSingle();
    check('cleanup: probe experience removed', gone === null, gone ? 'STILL PRESENT — remove by hand' : 'deleted');
  }

  await Promise.all([owner.client.auth.signOut(), member.client.auth.signOut(), outsider.client.auth.signOut()]);

  console.log(`\n${passed} passed, ${failed} failed of ${passed + failed}`);
  process.exit(failed > 0 ? 1 : 0);
}
