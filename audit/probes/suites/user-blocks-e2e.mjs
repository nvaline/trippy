// user_blocks (store roadmap AS-10): the directed block's asymmetry, executed.
//
// Dev only, standalone, two real accounts. A directed pair's whole contract is
// asymmetric — the blocker can see and manage the row, the BLOCKED party must
// see nothing and change nothing — and that needs two live sessions, which the
// audit-probe harness structurally cannot provide.
//
// A PostgREST delete/update that RLS filtered to zero rows still answers 204,
// so "no error" proves nothing: every denial here is asserted by re-reading as
// the other account.
//
// One assertion pins a DESIGN DECISION rather than a boundary: blocked-author
// content is still server-readable by the blocker. Filtering is client-side
// (the stores' computed seams), deliberately — the schema comment on
// user_blocks records why. This suite exists to say we knew, so a future
// security pass finds a recorded tradeoff instead of a surprise.
//
// Run: node audit/probes/suites/user-blocks-e2e.mjs
// (standalone, not through audit-probe.mjs: that harness signs in one user.)

import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const DEV_PROJECT_REF = 'iyajwrexifaeqqnkepvy';
const DEV_URL = `https://${DEV_PROJECT_REF}.supabase.co`;
const DEV_PUBLISHABLE_KEY = 'sb_publishable_rEN6iJin-cezdCfn705_8A_Z5iXShzT';

if (process.env.SUPABASE_URL && !process.env.SUPABASE_URL.includes(DEV_PROJECT_REF)) {
  console.error('user-blocks-e2e: SUPABASE_URL points somewhere that is not dev. Refusing to run.');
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
    console.error(`user-blocks-e2e: DEV_USER_${n}_EMAIL/PASSWORD missing from .env.audit`);
    process.exit(1);
  }
  const client = createClient(DEV_URL, DEV_PUBLISHABLE_KEY, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) {
    console.error(`user-blocks-e2e: ${email} could not sign in: ${error.message}`);
    process.exit(1);
  }
  return { client, id: data.user.id, email };
}

const u1 = await signIn(1); // the blocker
const u2 = await signIn(2); // the blocked

try {
  // Clean slate — this suite may have died mid-run before.
  await u1.client.from('user_blocks').delete().eq('blocked_id', u2.id);

  // ---- the blocker's own rights ------------------------------------------
  {
    const { error } = await u1.client.from('user_blocks').insert({ blocked_id: u2.id });
    check('blocker can insert a block', !error, error?.message ?? '');

    const { data } = await u1.client.from('user_blocks').select('blocked_id');
    check(
      'blocker sees their own list',
      (data ?? []).some((row) => row.blocked_id === u2.id),
    );
  }

  {
    const { error } = await u1.client.from('user_blocks').insert({ blocked_id: u2.id });
    check('a duplicate block is refused by the primary key', error?.code === '23505', error?.code ?? 'no error');
  }

  {
    const { error } = await u1.client.from('user_blocks').insert({ blocked_id: u1.id });
    // Two spellings guard this and the POLICY answers first — RLS WITH CHECK
    // is evaluated before table constraints, so the named
    // user_blocks_no_self_block constraint is unobservable from here while
    // the policy stands. That is the belt working over the braces, measured:
    // the constraint's day comes only if a policy rewrite drops the
    // blocked_id <> auth.uid() clause, at which point it answers by name.
    check(
      'self-block is refused (policy first; the named constraint is the backstop)',
      !!error && /row-level security|42501|user_blocks_no_self_block/i.test(`${error.code} ${error.message}`),
      error?.message ?? 'no error',
    );
  }

  {
    const { error } = await u1.client.from('user_blocks').insert({ blocker_id: u2.id, blocked_id: u1.id });
    check(
      'a forged blocker_id is refused by policy',
      !!error && /42501|row-level security/i.test(`${error.code} ${error.message}`),
      error?.code ?? 'no error',
    );
  }

  // ---- the blocked party's nothing ---------------------------------------
  {
    const { data } = await u2.client.from('user_blocks').select('blocker_id');
    check('the blocked party cannot see the block — blocks are silent', (data ?? []).length === 0);
  }

  {
    // 204 trap: the delete "succeeds" filtered to zero rows. The proof is the
    // blocker's re-read.
    await u2.client.from('user_blocks').delete().eq('blocker_id', u1.id);
    const { data } = await u1.client.from('user_blocks').select('blocked_id').eq('blocked_id', u2.id);
    check('the blocked party cannot delete the block (re-read, not 204)', (data ?? []).length === 1);
  }

  {
    const { error } = await u1.client
      .from('user_blocks')
      .update({ created_at: new Date().toISOString() })
      .eq('blocked_id', u2.id);
    // Privilege, not policy: update is REVOKED (the F-276 double spelling for
    // the one verb this table never uses).
    check(
      'update is denied by privilege, not filtered by policy',
      !!error && /42501|permission denied/i.test(`${error.code} ${error.message}`),
      error?.code ?? 'no error',
    );
  }

  // ---- the recorded tradeoff ---------------------------------------------
  {
    // Both dev users are members of the seeded Kyoto experience. A message u2
    // posts is still SERVER-readable by u1 while blocked: filtering is
    // client-side by design. This assertion pins that the tradeoff was made
    // knowingly — if it ever starts failing, someone moved the boundary
    // server-side, and the schema comment plus the iOS plan should move too.
    const { data: exps } = await u2.client.from('experiences').select('id, name').ilike('name', '%[seed]%').limit(1);
    if (!exps || exps.length === 0) {
      console.log('SKIP  server-readability pin — no seeded experience for dev2');
    } else {
      const expId = exps[0].id;
      const { data: sent, error: sendError } = await u2.client
        .from('chat_messages')
        .insert({ experience_id: expId, author_id: u2.id, body: '[blocks-e2e] still server-readable' })
        .select('id')
        .single();
      if (sendError || !sent) {
        console.log(`SKIP  server-readability pin — could not post (${sendError?.message})`);
      } else {
        const { data: readBack } = await u1.client.from('chat_messages').select('id').eq('id', sent.id);
        check(
          'blocked-author content is still server-readable (client filtering is the design)',
          (readBack ?? []).length === 1,
        );
        // Cleanup must go through delete_chat_message: chat_messages has NO
        // delete policy (F-146), so a raw .delete() is RLS-filtered to zero
        // rows and "succeeds" — which is exactly how this suite's first
        // version leaked its probe messages into the seeded chat. Tombstoned,
        // not removed (the RPC's contract), and verified by re-read.
        await u2.client.rpc('delete_chat_message', { p_message_id: sent.id });
        const { data: afterCleanup } = await u2.client.from('chat_messages').select('body').eq('id', sent.id).single();
        check(
          'cleanup: the probe message is tombstoned, verified by re-read',
          afterCleanup !== null && afterCleanup.body === null,
        );
      }
    }
  }

  // ---- unblock ------------------------------------------------------------
  {
    const { error } = await u1.client.from('user_blocks').delete().eq('blocked_id', u2.id);
    const { data } = await u1.client.from('user_blocks').select('blocked_id').eq('blocked_id', u2.id);
    check('the blocker can unblock, verified by re-read', !error && (data ?? []).length === 0);
  }
} finally {
  // Belt and braces: never leave a block between the shared dev accounts.
  await u1.client.from('user_blocks').delete().eq('blocked_id', u2.id);
  await u1.client.auth.signOut();
  await u2.client.auth.signOut();
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
