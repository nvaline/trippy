// End-to-end account deletion (F-243), against a throwaway account.
//
// The subject of this suite is destroyed by it, so it cannot reuse a DEV_USER:
// it signs one up. Dev has open signups with email confirmation off, which is
// what makes that possible and is also why this is dev-only.
//
// What the design is, and therefore what these assertions defend:
//
//   Deleting an account ANONYMISES rather than cascades. The auth user, the
//   email, the password and every purely-personal row are destroyed; the
//   profile row SURVIVES as a scrubbed shell so that expenses, photos, chat
//   and splits keep resolving. That is a deliberate trade — cascading would
//   delete an expense the departing user paid and silently rewrite what every
//   other member owes, with nothing left to say why the numbers moved.
//
//   So the load-bearing assertion here is not "the account is gone". It is
//   "the account is gone AND the survivor's money did not move".
//
// Run: node audit/probes/suites/account-deletion-e2e.mjs

import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const DEV_PROJECT_REF = 'iyajwrexifaeqqnkepvy';
const DEV_URL = `https://${DEV_PROJECT_REF}.supabase.co`;
const DEV_PUBLISHABLE_KEY = 'sb_publishable_rEN6iJin-cezdCfn705_8A_Z5iXShzT';

if (process.env.SUPABASE_URL && !process.env.SUPABASE_URL.includes(DEV_PROJECT_REF)) {
  console.error('account-deletion-e2e: SUPABASE_URL points somewhere that is not dev. Refusing to run.');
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

function fresh() {
  return createClient(DEV_URL, DEV_PUBLISHABLE_KEY, { auth: { persistSession: false } });
}

async function signIn(n) {
  const email = env[`DEV_USER_${n}_EMAIL`];
  const password = env[`DEV_USER_${n}_PASSWORD`];
  if (!email || !password) {
    console.error(`account-deletion-e2e: DEV_USER_${n}_EMAIL/PASSWORD missing from .env.audit`);
    process.exit(1);
  }
  const client = fresh();
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) {
    console.error(`account-deletion-e2e: ${email} could not sign in: ${error.message}`);
    process.exit(1);
  }
  return { client, id: data.user.id, email };
}

/** A brand-new account, because this suite destroys its subject. */
async function signUpThrowaway() {
  const email = `probe-delete-${randomUUID().slice(0, 8)}@trippy.local`;
  const password = `Probe!${randomUUID().slice(0, 12)}`;
  const client = fresh();
  const { data, error } = await client.auth.signUp({ email, password });
  if (error || !data.user) {
    console.error(`account-deletion-e2e: could not create a throwaway account: ${error?.message}`);
    process.exit(1);
  }
  // Confirmation is off on dev, so signUp returns a session; if it ever is not,
  // sign in explicitly rather than assuming.
  if (!data.session) {
    const { error: signInError } = await client.auth.signInWithPassword({ email, password });
    if (signInError) {
      console.error(`account-deletion-e2e: throwaway account cannot sign in: ${signInError.message}`);
      process.exit(1);
    }
  }
  return { client, id: data.user.id, email, password };
}

const survivor = await signIn(1);
const subject = await signUpThrowaway();

console.log(`account-deletion-e2e · dev (${DEV_PROJECT_REF})`);
console.log(`  survivor: ${survivor.email}\n  subject:  ${subject.email} (created for this run)\n`);

const cleanup = { sharedId: null, soloId: null };

try {
  // ---- setup ---------------------------------------------------------------
  //
  // Two experiences, because ownership has two outcomes: one the subject owns
  // WITH the survivor in it (must transfer), one they own ALONE (must go).
  const { data: shared, error: sharedError } = await subject.client
    .from('experiences')
    .insert({
      name: '[e2e] deletion — shared',
      location: 'Test',
      start_date: '2026-09-01',
      end_date: '2026-09-03',
      created_by: subject.id,
    })
    .select('id')
    .single();
  if (sharedError) throw new Error(`create shared experience: ${sharedError.message}`);
  cleanup.sharedId = shared.id;

  const { data: solo, error: soloError } = await subject.client
    .from('experiences')
    .insert({
      name: '[e2e] deletion — solo',
      location: 'Test',
      start_date: '2026-09-01',
      end_date: '2026-09-03',
      created_by: subject.id,
    })
    .select('id')
    .single();
  if (soloError) throw new Error(`create solo experience: ${soloError.message}`);
  cleanup.soloId = solo.id;

  // A real avatar_url and payment handles, so the scrub assertions below have
  // something to remove. Without this they pass against a profile that never
  // had any — a green check that proves nothing.
  await subject.client
    .from('profiles')
    .update({
      avatar_url: 'https://example.test/avatar.png',
      venmo_handle: 'probe-venmo',
      cashapp_handle: 'probe-cashapp',
      paypal_handle: 'probe-paypal',
    })
    .eq('id', subject.id);

  const { data: invite } = await subject.client
    .from('experience_invites')
    .insert({ experience_id: shared.id, created_by: subject.id })
    .select('token')
    .single();

  // A token for the SOLO experience, minted while its owner still exists. It
  // is the only way to observe that experience's fate after the deletion: the
  // survivor was never a member, so a plain select returns zero rows whether
  // it was deleted or is merely invisible to them. Attempting the join asks
  // the server about the row itself.
  const { data: soloInvite } = await subject.client
    .from('experience_invites')
    .insert({ experience_id: solo.id, created_by: subject.id })
    .select('token')
    .single();
  const joined = await survivor.client.rpc('join_experience_by_token', { p_token: invite.token });
  if (joined.error) throw new Error(`survivor join: ${joined.error.message}`);

  // An expense the SUBJECT paid, split with the survivor. This is the row that
  // a cascading delete would take with it — and taking it would change what
  // the survivor owes, which is the harm this design exists to avoid.
  // paid_by is auth.uid() inside create_expense, so this is the SUBJECT's
  // expense — the row a cascading delete would take, along with the survivor's
  // share of it.
  const expense = await subject.client.rpc('create_expense', {
    p_experience_id: shared.id,
    p_description: '[e2e] dinner',
    p_amount: 50,
    p_expense_date: '2026-09-02',
    p_split_method: 'even',
    p_shares: [
      { user_id: subject.id, share_amount: 25 },
      { user_id: survivor.id, share_amount: 25 },
    ],
  });
  if (expense.error) throw new Error(`create expense: ${expense.error.message}`);

  const owed = async () => {
    const { data } = await survivor.client
      .from('expense_splits')
      .select('share_amount, expenses!inner(experience_id)')
      .eq('user_id', survivor.id)
      .eq('expenses.experience_id', shared.id);
    return (data ?? []).reduce((sum, row) => sum + Number(row.share_amount), 0);
  };
  const before = await owed();
  check('setup: the survivor owes something on an expense the subject paid', before === 25, `${before}`);

  // ---- the deletion --------------------------------------------------------
  const deleted = await subject.client.rpc('delete_my_account');
  check('the account deletes itself', !deleted.error, deleted.error?.message ?? 'deleted');

  // ---- what must be gone ---------------------------------------------------
  const reSignIn = await fresh().auth.signInWithPassword({ email: subject.email, password: subject.password });
  check('the credentials no longer work', !!reSignIn.error, reSignIn.error?.message ?? 'STILL SIGNS IN');

  const { data: membership } = await survivor.client
    .from('experience_members')
    .select('user_id')
    .eq('experience_id', shared.id)
    .eq('user_id', subject.id);
  check('their membership is gone', (membership ?? []).length === 0, `${(membership ?? []).length} row(s)`);

  // NOT a select as the survivor: they were never a member, so zero rows is
  // what a surviving experience returns too. The join is the question the
  // server can actually answer.
  const soloJoin = await survivor.client.rpc('join_experience_by_token', { p_token: soloInvite.token });
  check(
    'an experience they owned alone is gone',
    !!soloJoin.error,
    soloJoin.error?.message ?? 'JOINED — the solo experience outlived its only member',
  );

  // ---- what must SURVIVE ---------------------------------------------------
  //
  // THE assertion. Anonymising rather than cascading exists so that other
  // people's money does not move when someone leaves the product.
  const after = await owed();
  check('the survivor still owes exactly what they owed', after === before, `${before} -> ${after}`);

  const { data: profile } = await survivor.client
    .from('profiles')
    .select('display_name, avatar_url')
    .eq('id', subject.id)
    .maybeSingle();
  check(
    'the profile survives as an anonymous shell',
    profile?.display_name === 'Deleted user',
    profile ? `display_name=${profile.display_name}` : 'PROFILE GONE — every expense FK just broke',
  );
  check(
    'the avatar the subject had is gone from the shell',
    profile !== null && profile.avatar_url === null,
    profile?.avatar_url ?? 'null',
  );

  // The payment handles are not in the profiles select grant (F-186), so they
  // cannot be read from a client at all — which means this suite cannot prove
  // they were scrubbed. `scripts/promised-capabilities.test.mjs` pins the SQL
  // instead. Recorded here so the gap is a known one rather than an oversight.
  const { data: cleared } = await survivor.client
    .from('profiles')
    .select('display_name')
    .eq('id', subject.id)
    .maybeSingle();
  check('the shell is readable by other members, so their rows still render', cleared !== null, 'readable');

  // Ownership had to move, or the survivor is standing in an experience nobody
  // owns — which is exactly the state remove_experience_member refuses to create.
  const { data: nowOwner } = await survivor.client
    .from('experience_members')
    .select('role')
    .eq('experience_id', shared.id)
    .eq('user_id', survivor.id)
    .maybeSingle();
  check('the shared experience passed to the remaining member', nowOwner?.role === 'owner', `role=${nowOwner?.role}`);

  const { data: createdBy } = await survivor.client
    .from('experiences')
    .select('created_by')
    .eq('id', shared.id)
    .maybeSingle();
  check(
    '…and created_by moved with the role, not just the role',
    createdBy?.created_by === survivor.id,
    'both read by different code paths (isCreator vs is_experience_admin)',
  );
} finally {
  // ---- cleanup -------------------------------------------------------------
  // The survivor owns the shared experience by now, so they are the one who
  // can delete it.
  if (cleanup.sharedId) {
    await survivor.client.from('experiences').delete().eq('id', cleanup.sharedId);
  }
  if (cleanup.soloId) {
    await survivor.client.from('experiences').delete().eq('id', cleanup.soloId);
  }
  const { data: left } = await survivor.client
    .from('experiences')
    .select('id')
    .in('id', [cleanup.sharedId, cleanup.soloId].filter(Boolean));
  check('cleanup: probe experiences removed', (left ?? []).length === 0, `${(left ?? []).length} left`);

  // The subject's profile shell is deliberately NOT removed: it is what the
  // surviving rows point at, and this suite's own expense rows are gone with
  // the experience by now. Left in place, it is one anonymous row in dev.
  await survivor.client.auth.signOut();

  console.log(`\n${passed} passed, ${failed} failed of ${passed + failed}`);
  process.exit(failed > 0 ? 1 : 0);
}
