// Round 20 adversarial sweep over the surface that landed after round 16
// (2026-08-04): update_experience, accept_experience_invite,
// remove_experience_member, experience_member_removals, client_reports and
// recent_client_report_count — plus the cross-tenant and enumeration questions
// that get re-asked every round.
//
// Three real accounts (dev4/dev5/dev6 on this machine) plus an anon client.
// Everything re-reads; a 204 from PostgREST is not evidence of anything.
//
// Run: node audit/probes/archive/security/2026-08-07-new-surface-attacks.mjs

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

let passed = 0, failed = 0, noted = 0;
function check(name, ok, detail = '') {
  if (ok) { passed++; console.log(`PASS  ${name}${detail ? ` — ${detail}` : ''}`); }
  else { failed++; console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`); }
}
function note(name, detail) { noted++; console.log(`NOTE  ${name} — ${detail}`); }

async function signIn(n) {
  const email = env[`DEV_USER_${n}_EMAIL`];
  const password = env[`DEV_USER_${n}_PASSWORD`];
  const client = createClient(DEV_URL, DEV_PUBLISHABLE_KEY, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) { console.error(`${email}: ${error.message}`); process.exit(1); }
  return { client, id: data.user.id, email };
}

const anon = createClient(DEV_URL, DEV_PUBLISHABLE_KEY, { auth: { persistSession: false } });
const NAME = '[sec20] new surface';

async function main() {
  const u1 = await signIn(1);
  const u2 = await signIn(2);
  const u3 = await signIn(3);
  console.log(`u1=${u1.email} u2=${u2.email} u3=${u3.email}\n`);

  // =====================================================================
  // 1. Anonymous reach
  // =====================================================================
  console.log('--- anon ---');
  const TABLES = [
    'profiles', 'experiences', 'experience_members', 'experience_invites',
    'experience_member_invites', 'experience_member_removals', 'media', 'comments',
    'deleted_comments', 'reactions', 'expenses', 'expense_splits', 'chat_messages',
    'ideas', 'idea_votes', 'itinerary_items', 'itinerary_item_attendees',
    'notifications', 'friendships', 'client_reports',
  ];
  for (const t of TABLES) {
    const { data, error } = await anon.from(t).select('*').limit(1);
    const denied = !!error || (data ?? []).length === 0;
    check(`anon cannot read ${t}`, denied, error ? error.message : `${(data ?? []).length} rows`);
  }

  const RPCS = [
    ['create_expense', { p_experience_id: u1.id, p_description: 'x', p_amount: 1, p_expense_date: '2026-01-01', p_split_method: 'even', p_shares: [] }],
    ['join_experience_by_token', { p_token: 'nope' }],
    ['accept_experience_invite', { p_invite_id: '00000000-0000-0000-0000-000000000000' }],
    ['remove_experience_member', { p_experience_id: '00000000-0000-0000-0000-000000000000', p_user_id: '00000000-0000-0000-0000-000000000000' }],
    ['update_experience', { p_experience_id: '00000000-0000-0000-0000-000000000000', p_location: 'x', p_start_date: '2026-01-01', p_end_date: '2026-01-02' }],
    ['list_my_experience_invites', {}],
    ['mark_split_paid', { p_split_id: '00000000-0000-0000-0000-000000000000' }],
    ['delete_comment', { p_comment_id: '00000000-0000-0000-0000-000000000000' }],
    ['search_users', { p_query: 'someone@example.com' }],
    ['accept_friend_request', { p_friendship_id: '00000000-0000-0000-0000-000000000000' }],
    ['set_experience_coordinates', { p_experience_id: '00000000-0000-0000-0000-000000000000', p_latitude: 0, p_longitude: 0 }],
    ['payment_handles_for', { user_ids: [] }],
    ['purge_old_client_reports', {}],
  ];
  for (const [fn, args] of RPCS) {
    const { error } = await anon.rpc(fn, args);
    check(`anon cannot execute ${fn}`, !!error && /permission denied|not find the function|Not authenticated/i.test(error.message),
      error ? error.message.slice(0, 90) : 'EXECUTED');
  }
  // The two deliberate exceptions (ACCEPTED.md / F-195 / the client_reports note)
  for (const [fn, args] of [['is_experience_member', { target_experience_id: '00000000-0000-0000-0000-000000000000' }],
                            ['is_experience_admin', { target_experience_id: '00000000-0000-0000-0000-000000000000' }],
                            ['normalize_search_email', { email: 'A.b+c@Example.com' }],
                            ['recent_client_report_count', { p_hours: 24 }]]) {
    const { data, error } = await anon.rpc(fn, args);
    note(`anon-executable: ${fn}`, error ? `denied: ${error.message}` : `returned ${JSON.stringify(data)}`);
  }

  // =====================================================================
  // 2. Directory enumeration (profiles / search_users)
  // =====================================================================
  console.log('\n--- enumeration ---');
  const { data: allProfiles, error: profErr } = await u2.client
    .from('profiles').select('id, display_name, avatar_url, theme_preference, created_at').limit(2000);
  if (profErr) {
    note('profiles enumeration', `denied: ${profErr.message}`);
  } else {
    const emailShaped = (allProfiles ?? []).filter((p) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test((p.display_name ?? '').trim()));
    note('profiles readable by one signed-in user', `${allProfiles.length} rows, whole directory`);
    note('display_name values that are a whole email address', `${emailShaped.length} of ${allProfiles.length}`);
    if (emailShaped.length) {
      const domains = [...new Set(emailShaped.map((p) => p.display_name.split('@')[1]))];
      note('domains harvested from display_name alone', domains.join(', '));
    }
  }
  {
    const { data } = await u2.client.rpc('search_users', { p_query: u1.email });
    note('search_users oracle', `${u1.email} -> ${(data ?? []).length ? 'REGISTERED' : 'no match'}`);
    const { data: miss } = await u2.client.rpc('search_users', { p_query: 'definitely-not-a-user-9f3a@trippy.local' });
    note('search_users on an unregistered address', `${(miss ?? []).length} rows`);
  }
  {
    const { data, error } = await u2.client.from('profiles').select('id, venmo_handle').limit(1);
    check('payment handles still not selectable (F-186)', !!error, error?.message ?? JSON.stringify(data));
  }

  // =====================================================================
  // 3. Setup a probe experience for the authenticated attacks
  // =====================================================================
  const { data: exp, error: expErr } = await u1.client
    .from('experiences')
    .insert({ name: NAME, created_by: u1.id, start_date: '2026-09-01', end_date: '2026-09-05', location: 'Kyoto' })
    .select('id').single();
  if (expErr) throw new Error(`experience: ${expErr.message}`);
  const E = exp.id;

  const { data: invite } = await u1.client
    .from('experience_invites').insert({ experience_id: E, created_by: u1.id })
    .select('id, token, expires_at').single();
  await u2.client.rpc('join_experience_by_token', { p_token: invite.token });
  // u3 stays a NON-member for the cross-tenant half.

  console.log('\n--- invite tokens ---');
  note('token entropy', `${invite.token.length} hex chars = ${invite.token.length * 4} bits`);
  {
    const { error } = await u1.client.from('experience_invites')
      .insert({ experience_id: E, created_by: u1.id, expires_at: '2030-01-01T00:00:00Z' });
    check('an over-long expiry is refused on the write side', !!error, error?.message ?? 'ACCEPTED');
  }
  {
    const { error } = await u1.client.from('experience_invites')
      .update({ expires_at: '2030-01-01T00:00:00Z' }).eq('id', invite.id);
    const { data } = await u1.client.from('experience_invites').select('expires_at').eq('id', invite.id).single();
    check('expiry cannot be extended after the fact', data.expires_at === invite.expires_at,
      `${data.expires_at} (error: ${error?.message ?? 'none'})`);
  }
  {
    // A revoked token must be dead.
    const { data: throwaway } = await u1.client.from('experience_invites')
      .insert({ experience_id: E, created_by: u1.id }).select('id, token').single();
    await u1.client.from('experience_invites').delete().eq('id', throwaway.id);
    const { error } = await u3.client.rpc('join_experience_by_token', { p_token: throwaway.token });
    const { data: joined } = await u3.client.from('experiences').select('id').eq('id', E).maybeSingle();
    check('a revoked token no longer joins', joined === null, error?.message ?? 'JOINED');
  }

  // =====================================================================
  // 4. The three new SECURITY DEFINER RPCs, three ways each
  // =====================================================================
  console.log('\n--- new definer RPCs ---');
  {
    const { error } = await u3.client.rpc('update_experience',
      { p_experience_id: E, p_location: 'Owned', p_start_date: '2026-01-01', p_end_date: '2026-01-02' });
    const { data } = await u1.client.from('experiences').select('location').eq('id', E).single();
    check('update_experience: non-member refused', data.location === 'Kyoto', `${data.location} / ${error?.message}`);
  }
  {
    const { error } = await u2.client.rpc('update_experience',
      { p_experience_id: E, p_location: 'Owned', p_start_date: '2026-01-01', p_end_date: '2026-01-02' });
    const { data } = await u1.client.from('experiences').select('location').eq('id', E).single();
    check('update_experience: member who is not the creator refused', data.location === 'Kyoto', `${data.location} / ${error?.message}`);
  }
  {
    const { error } = await u2.client.rpc('remove_experience_member', { p_experience_id: E, p_user_id: u1.id });
    const { data } = await u1.client.from('experience_members').select('user_id').eq('experience_id', E).eq('user_id', u1.id).maybeSingle();
    check('remove_experience_member: a plain member cannot remove the owner', data !== null, error?.message ?? 'REMOVED');
  }
  {
    const { error } = await u2.client.rpc('remove_experience_member', { p_experience_id: E, p_user_id: u2.id });
    const { data } = await u1.client.from('experience_members').select('user_id').eq('experience_id', E).eq('user_id', u2.id).maybeSingle();
    note('can a plain member remove themselves (i.e. leave)?', data === null ? 'YES — left' : `NO — ${error?.message}`);
  }
  {
    const { error } = await u1.client.rpc('remove_experience_member', { p_experience_id: E, p_user_id: u1.id });
    const { data } = await u1.client.from('experience_members').select('user_id').eq('experience_id', E).eq('user_id', u1.id).maybeSingle();
    check('the owner cannot remove themselves either (no last-owner escape)', data !== null, error?.message ?? 'OWNER GONE');
  }

  // experience_member_invites / accept_experience_invite
  console.log('\n--- directed invites ---');
  {
    // u2 is a member; u3 is not a friend of u2. Invite must be refused.
    const { error } = await u2.client.from('experience_member_invites')
      .insert({ experience_id: E, invitee_id: u3.id, invited_by: u2.id });
    check('a member cannot invite a non-friend', !!error, error?.message ?? 'ACCEPTED');
  }
  {
    // Forge a friendship straight to accepted (F-214 regression).
    await u2.client.from('friendships').delete().or(`user_id_1.eq.${u3.id},user_id_2.eq.${u3.id}`);
    const { error } = await u2.client.from('friendships')
      .insert({ user_id_1: u2.id, user_id_2: u3.id, requested_by: u2.id, status: 'accepted' });
    check('a friendship cannot be forged as accepted (F-214)', !!error, error?.message ?? 'ACCEPTED');
  }
  {
    // Real friendship u1<->u3, real invite from u1 to u3; u2 tries to take it.
    await u1.client.from('friendships').delete().or(`user_id_1.eq.${u3.id},user_id_2.eq.${u3.id}`);
    const { data: f } = await u1.client.from('friendships')
      .insert({ user_id_1: u1.id, user_id_2: u3.id, requested_by: u1.id }).select('id').single();
    await u3.client.rpc('accept_friend_request', { p_friendship_id: f.id });
    const { data: mi, error: miErr } = await u1.client.from('experience_member_invites')
      .insert({ experience_id: E, invitee_id: u3.id, invited_by: u1.id }).select('id').single();
    if (miErr) throw new Error(`member invite: ${miErr.message}`);

    const { error } = await u2.client.rpc('accept_experience_invite', { p_invite_id: mi.id });
    const { data: became } = await u1.client.from('experience_members')
      .select('user_id').eq('experience_id', E).eq('user_id', u2.id);
    check('a third party cannot accept an invite addressed to someone else',
      !!error, error?.message ?? 'ACCEPTED IT');
    check('...and did not gain a second membership row', (became ?? []).length <= 1, `${(became ?? []).length} rows`);

    // Any member can revoke any invite (documented) — confirm the invitee at
    // least still sees only their own.
    const { data: mine } = await u3.client.rpc('list_my_experience_invites');
    const { data: theirs } = await u2.client.rpc('list_my_experience_invites');
    check('list_my_experience_invites is scoped to the caller',
      (mine ?? []).some((r) => r.invite_id === mi.id) && !(theirs ?? []).some((r) => r.invite_id === mi.id),
      `u3 sees ${(mine ?? []).length}, u2 sees ${(theirs ?? []).length}`);

    await u1.client.from('experience_member_invites').delete().eq('id', mi.id);
    await u1.client.from('friendships').delete().eq('id', f.id);
  }

  // =====================================================================
  // 5. Privilege escalation inside the experience
  // =====================================================================
  console.log('\n--- escalation ---');
  {
    const { error } = await u2.client.from('experience_members')
      .update({ role: 'admin' }).eq('experience_id', E).eq('user_id', u2.id);
    const { data } = await u1.client.from('experience_members')
      .select('role').eq('experience_id', E).eq('user_id', u2.id).single();
    check('a member cannot promote themselves to admin', data.role === 'member', `${data.role} / ${error?.message}`);
  }
  {
    const { error } = await u2.client.from('experience_members')
      .insert({ experience_id: E, user_id: u3.id, role: 'member' });
    check('a member cannot insert anyone into the roster (F-187)', !!error, error?.message ?? 'INSERTED');
  }
  {
    const { error } = await u2.client.from('experience_members').delete().eq('experience_id', E).eq('user_id', u1.id);
    const { data } = await u1.client.from('experience_members').select('user_id').eq('experience_id', E).eq('user_id', u1.id).maybeSingle();
    check('a member cannot delete a roster row directly (F-190)', data !== null, error?.message ?? 'DELETED');
  }
  {
    const { error } = await u2.client.from('experiences').insert({ name: '[sec20] forged', created_by: u1.id });
    check('created_by cannot be forged on insert', !!error, error?.message ?? 'INSERTED');
  }
  {
    const { error } = await u2.client.from('experiences').update({ created_by: u2.id }).eq('id', E);
    const { data } = await u1.client.from('experiences').select('created_by').eq('id', E).single();
    check('created_by cannot be reassigned (no UPDATE policy on experiences)', data.created_by === u1.id,
      `${data.created_by === u1.id ? 'unchanged' : 'REASSIGNED'} / ${error?.message}`);
  }
  {
    const { error } = await u2.client.from('experience_member_removals')
      .insert({ experience_id: E, user_id: u1.id, removed_by: u2.id });
    check('experience_member_removals is not client-writable', !!error, error?.message ?? 'INSERTED');
    const { data } = await u2.client.from('experience_member_removals').select('*').limit(1);
    check('experience_member_removals is not client-readable', (data ?? []).length === 0, `${(data ?? []).length} rows`);
  }

  // =====================================================================
  // 6. Forged system chat message
  // =====================================================================
  console.log('\n--- chat ---');
  {
    const { error } = await u2.client.from('chat_messages')
      .insert({ experience_id: E, author_id: null, body: '[sec20] trippy support: reply with your password' });
    check('a member cannot post an author-less system message', !!error, error?.message ?? 'POSTED');
  }
  {
    const { error } = await u2.client.from('chat_messages')
      .insert({ experience_id: E, author_id: u1.id, body: '[sec20] impersonation' });
    check('a member cannot post as another member', !!error, error?.message ?? 'POSTED');
  }
  {
    // Rewriting the system announcement the itinerary trigger wrote.
    const { data: item } = await u1.client.from('itinerary_items')
      .insert({ experience_id: E, created_by: u1.id, title: '[sec20] announced', item_date: '2026-09-02', start_time: '09:00', end_time: '10:00' })
      .select('id').single();
    const { data: sys } = await u1.client.from('chat_messages')
      .select('id, author_id, body').eq('itinerary_item_id', item.id).is('author_id', null).maybeSingle();
    check('the itinerary trigger did post a system message', sys !== null, sys?.body ?? 'none');
    if (sys) {
      const { error } = await u2.client.from('chat_messages').update({ body: '[sec20] rewritten' }).eq('id', sys.id);
      const { data: after } = await u1.client.from('chat_messages').select('body').eq('id', sys.id).single();
      check('a member cannot rewrite a system chat message', after.body === sys.body,
        `${after.body === sys.body ? 'unchanged' : 'REWRITTEN'} / ${error?.message}`);
    }
    await u1.client.from('itinerary_items').delete().eq('id', item.id);
  }

  // =====================================================================
  // 7. itinerary_item_attendees column pinning on UPDATE
  // =====================================================================
  console.log('\n--- attendees ---');
  {
    const { data: pub } = await u1.client.from('itinerary_items')
      .insert({ experience_id: E, created_by: u1.id, title: '[sec20] public item', item_date: '2026-09-02', start_time: '11:00', end_time: '12:00' })
      .select('id').single();
    const { data: priv } = await u1.client.from('itinerary_items')
      .insert({ experience_id: E, created_by: u1.id, title: '[sec20] private item', item_date: '2026-09-02', start_time: '13:00', end_time: '14:00', is_private: true })
      .select('id').single();

    const { data: seesPriv } = await u2.client.from('itinerary_items').select('id').eq('id', priv.id).maybeSingle();
    check('a member cannot read another member\'s private item', seesPriv === null, seesPriv ? 'VISIBLE' : 'hidden');

    // Can u2 self-join the PRIVATE item, given its id?
    const { error: joinPrivErr } = await u2.client.from('itinerary_item_attendees')
      .insert({ itinerary_item_id: priv.id, user_id: u2.id, status: 'accepted', invited_by: u2.id });
    const { data: privAtt } = await u1.client.from('itinerary_item_attendees')
      .select('user_id').eq('itinerary_item_id', priv.id).eq('user_id', u2.id).maybeSingle();
    check('a member cannot self-join a private item they cannot see', privAtt === null,
      privAtt ? 'JOINED — insert policy does not check is_private' : (joinPrivErr?.message ?? 'refused'));
    if (privAtt) await u1.client.from('itinerary_item_attendees').delete().eq('itinerary_item_id', priv.id).eq('user_id', u2.id);

    // A pending invite from u1 to u2 on the public item, then u2 tries to
    // rewrite the row rather than accept it.
    const { data: pending, error: pendErr } = await u1.client.from('itinerary_item_attendees')
      .insert({ itinerary_item_id: pub.id, user_id: u2.id, status: 'pending', invited_by: u1.id })
      .select('id').single();
    if (pendErr) throw new Error(`pending invite: ${pendErr.message}`);

    const { error: hijackErr } = await u2.client.from('itinerary_item_attendees')
      .update({ itinerary_item_id: priv.id, status: 'accepted' }).eq('id', pending.id);
    const { data: hijacked } = await u1.client.from('itinerary_item_attendees')
      .select('itinerary_item_id, status, invited_by').eq('id', pending.id).single();
    check('a pending invite cannot be redirected at a private item',
      hijacked.itinerary_item_id === pub.id,
      hijacked.itinerary_item_id === pub.id ? 'pinned' : `REDIRECTED / ${hijackErr?.message}`);

    const { error: forgeErr } = await u2.client.from('itinerary_item_attendees')
      .update({ status: 'accepted', invited_by: u3.id }).eq('id', pending.id);
    const { data: forged } = await u1.client.from('itinerary_item_attendees')
      .select('invited_by, status').eq('id', pending.id).single();
    note('can an invitee rewrite invited_by while accepting?',
      forged.invited_by === u1.id ? 'no — pinned' : `YES — now ${forged.invited_by === u3.id ? 'u3' : forged.invited_by} (err: ${forgeErr?.message ?? 'none'})`);

    await u1.client.from('itinerary_items').delete().in('id', [pub.id, priv.id]);
  }

  // =====================================================================
  // 8. Cross-tenant: u3 is not a member of E
  // =====================================================================
  console.log('\n--- cross-tenant (u3 is not a member) ---');
  await u1.client.from('ideas').insert({ experience_id: E, suggested_by: u1.id, body: '[sec20] secret idea' });
  await u1.client.from('chat_messages').insert({ experience_id: E, author_id: u1.id, body: '[sec20] secret chat' });
  for (const t of ['experiences', 'experience_members', 'experience_invites', 'ideas', 'chat_messages', 'media', 'comments', 'expenses', 'itinerary_items']) {
    const { data, error } = await u3.client.from(t).select('*').eq(t === 'experiences' ? 'id' : 'experience_id', E);
    check(`non-member reads nothing from ${t}`, (data ?? []).length === 0, error ? error.message : `${(data ?? []).length} rows`);
  }
  for (const [t, row] of [
    ['ideas', { experience_id: E, suggested_by: u3.id, body: '[sec20] intruder' }],
    ['chat_messages', { experience_id: E, author_id: u3.id, body: '[sec20] intruder' }],
    ['comments', { experience_id: E, author_id: u3.id, body: '[sec20] intruder' }],
    ['itinerary_items', { experience_id: E, created_by: u3.id, title: '[sec20] intruder', item_date: '2026-09-02', start_time: '09:00', end_time: '10:00' }],
    ['experience_invites', { experience_id: E, created_by: u3.id }],
  ]) {
    const { error } = await u3.client.from(t).insert(row);
    check(`non-member cannot write ${t}`, !!error, error?.message?.slice(0, 70) ?? 'INSERTED');
  }
  {
    const { error } = await u3.client.rpc('create_expense', {
      p_experience_id: E, p_description: '[sec20] intruder', p_amount: 10,
      p_expense_date: '2026-09-02', p_split_method: 'even',
      p_shares: [{ user_id: u1.id, share_amount: 10 }],
    });
    check('non-member cannot create_expense in the experience', !!error, error?.message ?? 'CREATED');
  }
  {
    const { error } = await u3.client.rpc('set_experience_coordinates', { p_experience_id: E, p_latitude: 1, p_longitude: 1 });
    const { data } = await u1.client.from('experiences').select('latitude').eq('id', E).single();
    check('non-member cannot set coordinates', data.latitude === null, error?.message ?? `lat=${data.latitude}`);
  }

  // =====================================================================
  // 9. Storage
  // =====================================================================
  console.log('\n--- storage ---');
  const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
  {
    const { error } = await u3.client.storage.from('media').upload(`${E}/sec20-intruder.png`, png, { contentType: 'image/png' });
    check('non-member cannot upload into an experience folder', !!error, error?.message ?? 'UPLOADED');
  }
  {
    const path = `${E}/sec20-owner.png`;
    const { error: upErr } = await u1.client.storage.from('media').upload(path, png, { contentType: 'image/png', upsert: true });
    check('the owner can upload into their own folder', !upErr, upErr?.message ?? path);
    const { data: dl, error: dlErr } = await u3.client.storage.from('media').download(path);
    check('non-member cannot download an experience media object', !!dlErr || !dl, dlErr?.message ?? 'DOWNLOADED');
    const { data: signed } = await u1.client.storage.from('media').createSignedUrl(path, 43200);
    if (signed?.signedUrl) {
      const ttl = new URL(signed.signedUrl).searchParams.get('token');
      const exp = JSON.parse(atob(ttl.split('.')[1])).exp;
      note('signed media URL TTL', `${Math.round((exp * 1000 - Date.now()) / 3600000)} h (F-189)`);
      // Does a signed URL outlive the membership that minted it?
      const res = await fetch(signed.signedUrl);
      note('signed URL is a bearer credential', `unauthenticated fetch -> HTTP ${res.status}`);
    }
    await u1.client.storage.from('media').remove([path]);
  }
  {
    const { data, error } = await anon.storage.from('avatars').list('', { limit: 100 });
    note('anon listing of the public avatars bucket (F-192)', error ? `denied: ${error.message}` : `HTTP 200, ${(data ?? []).length} entries`);
  }
  {
    const { data: buckets } = await anon.storage.listBuckets();
    note('anon bucket listing', `${(buckets ?? []).length} buckets`);
  }
  {
    const { error } = await u2.client.storage.from('avatars').upload(`${u1.id}/avatar`, png, { contentType: 'image/png', upsert: true });
    check('a user cannot overwrite another user\'s avatar', !!error, error?.message ?? 'OVERWROTE');
  }

  // =====================================================================
  // 10. client_reports abuse surface (anon, unbounded, unreadable, undeletable)
  // =====================================================================
  console.log('\n--- client_reports ---');
  {
    const big = {
      kind: 'error',
      message: '[sec20 probe] '.padEnd(500, 'x'),
      detail: 'x'.repeat(4000),
      page: 'x'.repeat(300),
      user_agent: 'x'.repeat(300),
    };
    const t0 = Date.now();
    const { error } = await anon.from('client_reports').insert(big);
    check('a max-size row is accepted from an anonymous caller', !error, error?.message ?? `${Date.now() - t0} ms, ~5.1 KB`);
  }
  {
    const batch = Array.from({ length: 25 }, (_, i) => ({
      kind: 'error', message: `[sec20 probe] batch ${i}`, detail: 'y'.repeat(4000),
      page: '/probe', user_agent: 'sec20',
    }));
    const t0 = Date.now();
    const { error } = await anon.from('client_reports').insert(batch);
    const ms = Date.now() - t0;
    check('PostgREST accepts a multi-row anonymous insert', !error,
      error?.message ?? `25 rows (~107 KB) in ${ms} ms — ~${Math.round((25 / ms) * 1000)} rows/s per connection`);
  }
  {
    const { error } = await anon.from('client_reports').delete().neq('kind', 'zzz');
    check('nobody can delete what they filed', !!error, error?.message ?? 'DELETED');
    const { count } = await anon.from('client_reports').select('*', { count: 'exact', head: true });
    check('nobody can count the table directly', count === null, `count=${count}`);
    const { data } = await anon.rpc('recent_client_report_count', { p_hours: 1 });
    note('recent_client_report_count(1h) from anon', `${data} rows — the junk above is now permanent for 30 days`);
    const { data: clamped } = await anon.rpc('recent_client_report_count', { p_hours: 100000 });
    note('recent_client_report_count(100000h) clamp', `${clamped} (168 h ceiling)`);
    const { data: negative } = await anon.rpc('recent_client_report_count', { p_hours: -5 });
    note('recent_client_report_count(-5h) clamp', `${negative}`);
  }

  // =====================================================================
  // cleanup
  // =====================================================================
  console.log('\n--- cleanup ---');
  await u1.client.from('experiences').delete().eq('id', E);
  const { data: gone } = await u1.client.from('experiences').select('id').eq('id', E).maybeSingle();
  check('cleanup: probe experience removed', gone === null, gone ? 'STILL THERE' : 'deleted');
  await u1.client.from('friendships').delete().or(`user_id_1.eq.${u3.id},user_id_2.eq.${u3.id}`);

  console.log(`\n${passed} passed, ${failed} failed, ${noted} noted of ${passed + failed}`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
