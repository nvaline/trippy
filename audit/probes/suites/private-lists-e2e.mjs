// Private shopping lists: the boundary, executed against dev.
//
// Owner decision 2026-08-25: "private means private" — no owner/admin
// exception. So the interesting account here is not the stranger, it is the
// FELLOW MEMBER, who passes every membership check the old policies made and
// must still see nothing.
//
// Reading the policy proves nothing (house rule): a `for all` policy with no
// `with check` reads as restrictive and pins nothing, and an unqualified column
// inside a policy subquery silently resolves to the wrong table. Both have
// shipped here. So every denial below is asserted by RE-READING as the other
// account — PostgREST answers 204 for an UPDATE that RLS filtered to zero rows,
// which is indistinguishable from success at the status code.
//
// Three accounts, because two cannot express the question: the creator, another
// MEMBER of the same experience (the one privacy is actually about), and a
// non-member, who must be refused by membership before privacy is even reached.
//
// Run: node audit/probes/suites/private-lists-e2e.mjs

import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const DEV_PROJECT_REF = 'iyajwrexifaeqqnkepvy';
const DEV_URL = `https://${DEV_PROJECT_REF}.supabase.co`;
const DEV_PUBLISHABLE_KEY = 'sb_publishable_rEN6iJin-cezdCfn705_8A_Z5iXShzT';

if (process.env.SUPABASE_URL && !process.env.SUPABASE_URL.includes(DEV_PROJECT_REF)) {
  console.error('private-lists-e2e: SUPABASE_URL points somewhere that is not dev. Refusing to run.');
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
    console.error(`private-lists-e2e: DEV_USER_${n}_EMAIL/PASSWORD missing from .env.audit`);
    process.exit(1);
  }
  const client = createClient(DEV_URL, DEV_PUBLISHABLE_KEY, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error || !data.user) {
    console.error(`private-lists-e2e: sign-in failed for ${email}: ${error?.message}`);
    process.exit(1);
  }
  return { client, id: data.user.id, email };
}

/** Re-read a list as somebody, by id. The arbiter for every denial here. */
async function seesList(who, listId) {
  const { data } = await who.client.from('shopping_lists').select('id').eq('id', listId);
  return (data ?? []).length === 1;
}

/** Re-read an item as somebody, by id. */
async function seesItem(who, itemId) {
  const { data } = await who.client.from('shopping_items').select('id').eq('id', itemId);
  return (data ?? []).length === 1;
}

const creator = await signIn(1);
const member = await signIn(2);
const stranger = await signIn(3);
console.log(`signed in: ${creator.email} (creator), ${member.email} (member), ${stranger.email} (stranger)\n`);

const cleanup = { experienceId: null };

try {
  // ---- setup: a throwaway trip, never the seeded one ----------------------
  const { data: experience, error: createError } = await creator.client
    .from('experiences')
    .insert({
      name: '[e2e] private shopping lists',
      location: 'Test',
      start_date: '2026-09-01',
      end_date: '2026-09-03',
      created_by: creator.id,
    })
    .select('id')
    .single();
  if (createError) throw new Error(`create experience: ${createError.message}`);
  cleanup.experienceId = experience.id;

  const { data: invite, error: inviteError } = await creator.client
    .from('experience_invites')
    .insert({ experience_id: experience.id, created_by: creator.id })
    .select('token')
    .single();
  if (inviteError) throw new Error(`create invite: ${inviteError.message}`);

  const joined = await member.client.rpc('join_experience_by_token', { p_token: invite.token });
  if (joined.error) throw new Error(`member join: ${joined.error.message}`);

  // Setup verified by re-read, not by the absence of an error: a staging step
  // that quietly failed would make every assertion below pass for free.
  const { data: roster } = await creator.client
    .from('experience_members')
    .select('user_id')
    .eq('experience_id', experience.id);
  check(
    'setup: creator and member are both in the experience',
    (roster ?? []).length === 2 && (roster ?? []).some((r) => r.user_id === member.id),
    `${(roster ?? []).length} members`,
  );

  // ---- a SHARED list is the control ---------------------------------------
  const { data: shared, error: sharedError } = await creator.client
    .from('shopping_lists')
    .insert({ experience_id: experience.id, created_by: creator.id, name: '[e2e] shared' })
    .select('id, is_private')
    .single();
  if (sharedError) throw new Error(`create shared list: ${sharedError.message}`);

  check('a new list defaults to shared', shared.is_private === false, `is_private=${shared.is_private}`);
  check('the member can see a shared list', await seesList(member, shared.id));

  // ---- the private list ----------------------------------------------------
  const { data: priv, error: privError } = await creator.client
    .from('shopping_lists')
    .insert({
      experience_id: experience.id,
      created_by: creator.id,
      name: '[e2e] private',
      is_private: true,
    })
    .select('id')
    .single();
  if (privError) throw new Error(`create private list: ${privError.message}`);

  check('the creator can see their own private list', await seesList(creator, priv.id));
  check('a fellow MEMBER cannot see it — the whole point', !(await seesList(member, priv.id)));
  check('a non-member cannot see it either', !(await seesList(stranger, priv.id)));

  // The list must not leak through a full-table read of the experience.
  const { data: memberLists } = await member.client
    .from('shopping_lists')
    .select('id, name')
    .eq('experience_id', experience.id);
  check(
    'it is absent from the member\'s list of the trip\'s lists',
    (memberLists ?? []).length === 1 && (memberLists ?? [])[0].id === shared.id,
    `member sees ${(memberLists ?? []).length}: ${(memberLists ?? []).map((l) => l.name).join(', ')}`,
  );

  // ---- its ITEMS are the half a column-only fix would have missed ----------
  const { data: item, error: itemError } = await creator.client
    .from('shopping_items')
    .insert({ list_id: priv.id, added_by: creator.id, name: '[e2e] secret gift' })
    .select('id')
    .single();
  if (itemError) throw new Error(`create private item: ${itemError.message}`);

  check('the creator can read their private list\'s item', await seesItem(creator, item.id));
  check('the member CANNOT read it', !(await seesItem(member, item.id)));

  const { data: memberItems } = await member.client.from('shopping_items').select('id').eq('list_id', priv.id);
  check('nor reach it by querying the list id directly', (memberItems ?? []).length === 0);

  // ---- and cannot write to it ---------------------------------------------
  const intrusion = await member.client
    .from('shopping_items')
    .insert({ list_id: priv.id, added_by: member.id, name: '[e2e] intruder' })
    .select('id');
  const { data: afterInsert } = await creator.client.from('shopping_items').select('id').eq('list_id', priv.id);
  check(
    'the member cannot ADD an item to it',
    Boolean(intrusion.error) && (afterInsert ?? []).length === 1,
    intrusion.error?.code ?? `no error; list now holds ${(afterInsert ?? []).length}`,
  );

  const rename = await member.client.from('shopping_items').update({ name: '[e2e] renamed' }).eq('id', item.id);
  const { data: afterRename } = await creator.client.from('shopping_items').select('name').eq('id', item.id).single();
  check(
    'nor RENAME one — verified by re-read, since a filtered update answers 204',
    afterRename.name === '[e2e] secret gift',
    `name is now "${afterRename.name}"${rename.error ? ` (${rename.error.code})` : ' (204, no error)'}`,
  );

  const removal = await member.client.from('shopping_items').delete().eq('id', item.id);
  check(
    'nor DELETE one',
    await seesItem(creator, item.id),
    removal.error?.code ?? 'no error, but the row survived',
  );

  const checkOff = await member.client.rpc('set_shopping_item_checked', { p_item_id: item.id, p_checked: true });
  const { data: afterCheck } = await creator.client.from('shopping_items').select('checked_at').eq('id', item.id).single();
  check(
    'nor check it off through the RPC — the definer guard IS the boundary (F-193)',
    Boolean(checkOff.error) && afterCheck.checked_at === null,
    checkOff.error?.message ?? 'no error from the RPC',
  );

  // ---- assignment falls out of the same helper ----------------------------
  const assign = await creator.client
    .from('shopping_items')
    .update({ assigned_to: member.id })
    .eq('id', item.id);
  const { data: afterAssign } = await creator.client
    .from('shopping_items')
    .select('assigned_to')
    .eq('id', item.id)
    .single();
  check(
    'the creator cannot assign a member who cannot see the list',
    afterAssign.assigned_to === null,
    assign.error?.code ?? `assigned_to is now ${afterAssign.assigned_to}`,
  );

  const selfAssign = await creator.client
    .from('shopping_items')
    .update({ assigned_to: creator.id })
    .eq('id', item.id);
  const { data: afterSelf } = await creator.client
    .from('shopping_items')
    .select('assigned_to')
    .eq('id', item.id)
    .single();
  check(
    'but CAN assign themselves — the rule is access, not a ban on assignment',
    !selfAssign.error && afterSelf.assigned_to === creator.id,
    selfAssign.error?.message ?? 'assigned to the creator',
  );

  // ---- flipping back restores everything ----------------------------------
  const unshare = await creator.client.from('shopping_lists').update({ is_private: false }).eq('id', priv.id);
  check(
    'the creator can flip it back to shared',
    !unshare.error && (await seesList(member, priv.id)),
    unshare.error?.message ?? 'member can see it now',
  );
  check('and its items come back with it', await seesItem(member, item.id));

  // ---- a member cannot make someone else's list private, or their own ------
  const hijack = await member.client.from('shopping_lists').update({ is_private: true }).eq('id', shared.id);
  const { data: afterHijack } = await creator.client
    .from('shopping_lists')
    .select('is_private')
    .eq('id', shared.id)
    .single();
  check(
    'a non-creator cannot flip someone else\'s list private',
    afterHijack.is_private === false,
    hijack.error?.code ?? `is_private is now ${afterHijack.is_private}`,
  );
} finally {
  // Cleanup, verified by re-read: RLS filters a delete to zero rows and reports
  // success, so "no error" is not evidence the trip is gone.
  if (cleanup.experienceId) {
    await creator.client.from('experiences').delete().eq('id', cleanup.experienceId);
    const { data: left } = await creator.client.from('experiences').select('id').eq('id', cleanup.experienceId);
    check('cleanup: the staged trip is gone, verified by re-read', (left ?? []).length === 0);
  }
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
