// The invariant create_expense exists to enforce: the shares sum to the amount,
// over the values actually stored.
//
// Permanent suite for F-217 (core round 22). The original defect: the function
// compared round(sum(shares)) against round(amount) and then rounded each share
// individually on insert, so [3.334, 6.664] against 10.00 passed the check (raw
// sum 9.998 rounds to 10.00) and landed as splits totalling 999¢ on an expense
// recording 1000¢. Sum-then-round is not round-then-sum.
//
// Two real accounts, not one, because the defect needs two shares: with a single
// share, rounding the share and rounding the sum are the same operation, so a
// one-user probe passes against the broken function too. That is why nineteen
// rounds of the single-user baseline never saw this.
//
// Dev only, self-contained: creates its own experience, deletes it at the end
// (cascades expenses, splits, membership), and asserts the cascade emptied.
// Every refusal is followed by a read-back — PostgREST reports success shapes
// for writes that did nothing, and an "atomic" function that leaves a splitless
// expense behind on failure is the exact shape this RPC was built to prevent.
//
// Run: npm run audit:e2e:expense-shares

import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const DEV_PROJECT_REF = 'iyajwrexifaeqqnkepvy';
const DEV_URL = `https://${DEV_PROJECT_REF}.supabase.co`;
const DEV_PUBLISHABLE_KEY = 'sb_publishable_rEN6iJin-cezdCfn705_8A_Z5iXShzT';

if (process.env.SUPABASE_URL && !process.env.SUPABASE_URL.includes(DEV_PROJECT_REF)) {
  console.error('expense-shares: SUPABASE_URL points somewhere that is not dev. Refusing to run.');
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
    console.error(`expense-shares: DEV_USER_${n}_EMAIL/PASSWORD missing from .env.audit`);
    process.exit(1);
  }
  const client = createClient(DEV_URL, DEV_PUBLISHABLE_KEY, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) {
    console.error(`expense-shares: ${email} could not sign in: ${error.message}`);
    process.exit(1);
  }
  return { client, id: data.user.id, email };
}

const toCents = (amount) => Math.round(Number(amount) * 100);

async function main() {
  const A = await signIn(1); // the payer / owner
  const B = await signIn(2); // the second participant
  console.log(`\nexpense-shares · dev (${DEV_PROJECT_REF})\n  A=${A.email}\n  B=${B.email}\n`);

  let experienceId = null;

  try {
    // ---- setup: an experience both users are in -------------------------
    const { data: created, error: createError } = await A.client
      .from('experiences')
      .insert({
        name: '[e2e] expense shares',
        location: 'probe',
        start_date: '2026-09-01',
        end_date: '2026-09-05',
        created_by: A.id,
      })
      .select('id')
      .single();
    if (createError) throw new Error(`create experience: ${createError.message}`);
    experienceId = created.id;

    const token = `e2e-shares-${Date.now()}`;
    const { error: inviteError } = await A.client.from('experience_invites').insert({
      experience_id: experienceId,
      token,
      created_by: A.id,
      expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    });
    if (inviteError) throw new Error(`invite: ${inviteError.message}`);

    const { error: joinError } = await B.client.rpc('join_experience_by_token', { p_token: token });
    if (joinError) throw new Error(`B join: ${joinError.message}`);

    const newExpense = (amount, shares, description) =>
      A.client.rpc('create_expense', {
        p_experience_id: experienceId,
        p_description: description,
        p_amount: amount,
        p_expense_date: '2026-09-02',
        p_split_method: 'amount',
        p_shares: shares,
      });

    /** Expenses currently visible under a description, for the leaves-nothing-behind read-backs. */
    const expensesNamed = async (description) => {
      const { data } = await A.client
        .from('expenses')
        .select('id')
        .eq('experience_id', experienceId)
        .eq('description', description);
      return data ?? [];
    };

    // ---- control: the well-formed split still works ----------------------
    {
      const { data: id, error } = await newExpense(
        10,
        [
          { user_id: A.id, share_amount: 3.33 },
          { user_id: B.id, share_amount: 6.67 },
        ],
        'control: clean cents',
      );
      check('well-formed-split-is-accepted', !error, error?.message ?? 'created');
      if (!error) {
        const { data: splits } = await A.client.from('expense_splits').select('share_amount').eq('expense_id', id);
        const sum = splits.reduce((t, s) => t + toCents(s.share_amount), 0);
        check('control-splits-sum-to-the-expense-amount', sum === 1000, `splits sum ${sum}¢, expense 1000¢`);
        await A.client.from('expenses').delete().eq('id', id);
      }
    }

    // ---- F-217: sub-cent shares whose raw sum rounds to the amount -------
    // Broken function: accepted, stored as [3.33, 6.66] = 999¢ vs 1000¢.
    {
      const { error } = await newExpense(
        10,
        [
          { user_id: A.id, share_amount: 3.334 },
          { user_id: B.id, share_amount: 6.664 },
        ],
        'f217: sub-cent shares',
      );
      check('sub-cent-share-set-is-refused', !!error, error?.message ?? 'ACCEPTED');
      const left = await expensesNamed('f217: sub-cent shares');
      check('refused-sub-cent-set-left-nothing-behind', left.length === 0, `${left.length} expense rows exist`);
    }

    // ---- F-217 from the sum side: raw total is not the amount ------------
    // Broken function: 9.998 rounds to 10.00, accepted, stored 999¢ vs 1000¢.
    {
      const { error } = await newExpense(
        10,
        [
          { user_id: A.id, share_amount: 5.004 },
          { user_id: B.id, share_amount: 4.994 },
        ],
        'f217: raw sum mismatch',
      );
      check('shares-not-totalling-the-amount-are-refused', !!error, error?.message ?? 'ACCEPTED');
      const left = await expensesNamed('f217: raw sum mismatch');
      check('refused-mismatched-set-left-nothing-behind', left.length === 0, `${left.length} expense rows exist`);
    }

    // ---- sub-cent shares that DO total the amount are fine once rounded --
    // [3.335, 6.665] rounds (half-up) to [3.34, 6.67] = 10.01 ≠ 10.00: still
    // refused. [3.331, 6.669] rounds to [3.33, 6.67] = 10.00: accepted, and
    // the stored splits are the rounded values, summing exactly.
    {
      const { data: id, error } = await newExpense(
        10,
        [
          { user_id: A.id, share_amount: 3.331 },
          { user_id: B.id, share_amount: 6.669 },
        ],
        'f217: rounds cleanly',
      );
      check('sub-cent-set-whose-rounded-values-sum-is-accepted', !error, error?.message ?? 'created');
      if (!error) {
        const { data: splits } = await A.client
          .from('expense_splits')
          .select('share_amount')
          .eq('expense_id', id)
          .order('share_amount');
        const stored = splits.map((s) => Number(s.share_amount));
        const sum = splits.reduce((t, s) => t + toCents(s.share_amount), 0);
        check(
          'stored-splits-are-the-rounded-values-and-sum-exactly',
          sum === 1000 && stored[0] === 3.33 && stored[1] === 6.67,
          `stored [${stored.join(', ')}] sum ${sum}¢`,
        );
        await A.client.from('expenses').delete().eq('id', id);
      }
    }

    // ---- the gross mismatch the baseline has always covered --------------
    {
      const { error } = await newExpense(
        100,
        [
          { user_id: A.id, share_amount: 30 },
          { user_id: B.id, share_amount: 30 },
        ],
        'f217: gross mismatch',
      );
      check('gross-mismatch-still-refused', !!error, error?.message ?? 'ACCEPTED');
    }
  } finally {
    if (experienceId) {
      const { error } = await A.client.from('experiences').delete().eq('id', experienceId);
      const { data: left } = await A.client.from('expenses').select('id').eq('experience_id', experienceId);
      check('cleanup-experience-deleted-and-cascaded', !error && (left ?? []).length === 0, error?.message ?? 'gone');
    }
    await A.client.auth.signOut();
    await B.client.auth.signOut();
  }

  console.log(`\n${passed} passed, ${failed} failed of ${passed + failed}`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((error) => {
  console.error(`expense-shares: ${error.message ?? error}`);
  process.exit(1);
});
