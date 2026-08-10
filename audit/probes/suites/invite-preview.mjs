// What an invite link tells a stranger before they have an account (F-245).
//
// This adds the FIFTH anon-executable RPC in the schema (F-195 tracks the set),
// so the question it has to answer is not "does it work" but "does it reveal
// more than the token already does".
//
// It does not, and the reasoning is worth stating because it is what makes the
// whole feature safe: the token is `encode(gen_random_bytes(16), 'hex')` — 128
// bits, so guessing is not a threat model — and anyone holding a valid one can
// already JOIN and read the entire experience. A preview returning the trip
// name and the inviter's display name is therefore strictly *less* than the
// capability the link already grants. The assertions below pin that boundary
// rather than assuming it.
//
// Run: node audit/probes/suites/invite-preview.mjs

import { readFileSync } from 'node:fs';
import { randomUUID, randomBytes } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const DEV_PROJECT_REF = 'iyajwrexifaeqqnkepvy';
const DEV_URL = `https://${DEV_PROJECT_REF}.supabase.co`;
const DEV_PUBLISHABLE_KEY = 'sb_publishable_rEN6iJin-cezdCfn705_8A_Z5iXShzT';

if (process.env.SUPABASE_URL && !process.env.SUPABASE_URL.includes(DEV_PROJECT_REF)) {
  console.error('invite-preview: SUPABASE_URL points somewhere that is not dev. Refusing to run.');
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

const fresh = () => createClient(DEV_URL, DEV_PUBLISHABLE_KEY, { auth: { persistSession: false } });

async function signIn(n) {
  const email = env[`DEV_USER_${n}_EMAIL`];
  const password = env[`DEV_USER_${n}_PASSWORD`];
  const client = fresh();
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) {
    console.error(`invite-preview: ${email} could not sign in: ${error.message}`);
    process.exit(1);
  }
  return { client, id: data.user.id, email };
}

const owner = await signIn(1);
const outsider = await signIn(2);
const anon = fresh();

console.log(`invite-preview · dev (${DEV_PROJECT_REF})`);
console.log(`  owner:    ${owner.email}\n  outsider: ${outsider.email}\n`);

const cleanup = { experienceId: null };

try {
  const { data: experience, error: createError } = await owner.client
    .from('experiences')
    .insert({
      name: '[e2e] invite preview',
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
  if (inviteError) throw new Error(`create invite: ${inviteError.message}`);

  // An already-expired one, created alongside so both paths are real rows.
  const { data: stale, error: staleError } = await owner.client
    .from('experience_invites')
    .insert({
      experience_id: experience.id,
      created_by: owner.id,
      token: randomBytes(16).toString('hex'),
      expires_at: '2020-01-01T00:00:00Z',
    })
    .select('token')
    .single();
  if (staleError) throw new Error(`create expired invite: ${staleError.message}`);

  // ---- the whole point: a stranger, with no account -----------------------
  const preview = await anon.rpc('preview_experience_invite', { p_token: invite.token });
  const row = preview.data?.[0];
  check(
    'a signed-out stranger can preview a valid invite',
    !preview.error && row?.status === 'valid',
    preview.error?.message ?? `status=${row?.status}`,
  );
  check(
    '…and it names the experience and the inviter',
    row?.experience_name === '[e2e] invite preview' && !!row?.inviter_name,
    `${row?.experience_name} / ${row?.inviter_name}`,
  );
  check('…and reports how many people are already in', row?.member_count === 1, `${row?.member_count}`);

  // THE boundary assertion. Everything above is visible to anyone who follows
  // the link; anything MORE would be a capability the token does not grant.
  const fields = Object.keys(row ?? {}).sort();
  check(
    'it returns exactly four fields, and no ids',
    JSON.stringify(fields) === JSON.stringify(['experience_name', 'inviter_name', 'member_count', 'status']),
    fields.join(', '),
  );

  // ---- what it must refuse ------------------------------------------------
  const unknown = await anon.rpc('preview_experience_invite', { p_token: randomUUID().replace(/-/g, '') });
  check(
    'an unknown token reveals nothing',
    unknown.data?.[0]?.status === 'invalid' && !unknown.data?.[0]?.experience_name,
    `status=${unknown.data?.[0]?.status}`,
  );

  const expired = await anon.rpc('preview_experience_invite', { p_token: stale.token });
  check(
    'an expired token says so',
    expired.data?.[0]?.status === 'expired',
    `status=${expired.data?.[0]?.status}`,
  );
  // The precondition is part of the assertion: "no name was returned" is
  // trivially true when NOTHING was returned, which is what it reported against
  // a database with no such function at all.
  const expiredRow = expired.data?.[0];
  check(
    '…and stops naming the trip once it has expired',
    expiredRow?.status === 'expired' && !expiredRow.experience_name && !expiredRow.inviter_name,
    expiredRow?.status === 'expired'
      ? 'minimal disclosure: a dead token answers no more questions'
      : 'VACUOUS — nothing came back at all, so revealing nothing proves nothing',
  );

  // ---- the preview is not a way in ----------------------------------------
  const stillOut = await anon.from('experiences').select('id').eq('id', experience.id);
  check(
    'previewing does not make the experience readable',
    (stillOut.data ?? []).length === 0,
    'RLS unchanged',
  );

  const joinAsAnon = await anon.rpc('join_experience_by_token', { p_token: invite.token });
  check(
    'and a stranger still cannot join without an account',
    !!joinAsAnon.error,
    joinAsAnon.error?.message ?? 'JOINED WHILE SIGNED OUT',
  );

  // Pairing rule: a signed-in non-member gets the same preview and no more.
  const asOutsider = await outsider.client.rpc('preview_experience_invite', { p_token: invite.token });
  check(
    'a signed-in non-member sees the same preview, not more',
    asOutsider.data?.[0]?.status === 'valid' &&
      Object.keys(asOutsider.data[0]).length === 4 &&
      (await outsider.client.from('experiences').select('id').eq('id', experience.id)).data?.length === 0,
    'preview yes, membership no',
  );
} finally {
  if (cleanup.experienceId) {
    await owner.client.from('experiences').delete().eq('id', cleanup.experienceId);
    const { data: left } = await owner.client.from('experiences').select('id').eq('id', cleanup.experienceId);
    check('cleanup: probe experience removed', (left ?? []).length === 0, `${(left ?? []).length} left`);
  }
  await Promise.all([owner.client.auth.signOut(), outsider.client.auth.signOut()]);
  console.log(`\n${passed} passed, ${failed} failed of ${passed + failed}`);
  process.exit(failed > 0 ? 1 : 0);
}
