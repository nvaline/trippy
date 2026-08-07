// Money & data integrity, end to end, across TWO real signed-in users.
//
// Round 22 (trippy-auditor, core lane). One-shot evidence for the money
// invariants the core lane's report tabulates, plus the membership-lifecycle
// questions that had never been asked of the expense tables: what happens to a
// debt when its debtor is removed from the experience, and re-admitted.
//
// Two accounts because every interesting money invariant has two sides. The
// baseline suite runs as one user, which is why "mark_split_paid is restricted
// to the payer" had only ever been argued from the SQL — a single user is
// always the payer.
//
// Dev only, self-contained: it creates its own experience and deletes it at the
// end, which cascades expenses, splits, membership and the removal record.
// Every assertion re-reads the row — PostgREST answers 204 for a write RLS
// filtered to zero rows, so "no error" proves nothing.
//
// Run: node audit/probes/archive/core/2026-08-07-money-invariants.mjs

import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const DEV_PROJECT_REF = 'iyajwrexifaeqqnkepvy';
const DEV_URL = `https://${DEV_PROJECT_REF}.supabase.co`;
const DEV_PUBLISHABLE_KEY = 'sb_publishable_rEN6iJin-cezdCfn705_8A_Z5iXShzT';

if (process.env.SUPABASE_URL && !process.env.SUPABASE_URL.includes(DEV_PROJECT_REF)) {
  console.error('money-invariants: SUPABASE_URL points somewhere that is not dev. Refusing to run.');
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
    console.error(`money-invariants: DEV_USER_${n}_EMAIL/PASSWORD missing from .env.audit`);
    process.exit(1);
  }
  const client = createClient(DEV_URL, DEV_PUBLISHABLE_KEY, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) {
    console.error(`money-invariants: ${email} could not sign in: ${error.message}`);
    process.exit(1);
  }
  return { client, id: data.user.id, email };
}

/** The app's own netBalances, transcribed from src/app/experiences/expense-math.ts. */
function netBalances(expenses) {
  const balances = new Map();
  const add = (userId, cents) => balances.set(userId, (balances.get(userId) ?? 0) + cents);
  for (const expense of expenses) {
    for (const split of expense.splits) {
      if (split.isPaid) continue;
      add(expense.paidBy, split.amountCents);
      add(split.userId, -split.amountCents);
    }
  }
  return balances;
}

const toCents = (amount) => Math.round(Number(amount) * 100);

/** Every expense in one experience, in the shape the store builds. */
async function readExpenses(user, experienceId) {
  const { data, error } = await user.client
    .from('expenses')
    .select('id, description, amount, paid_by, expense_splits ( id, user_id, share_amount, is_paid )')
    .eq('experience_id', experienceId);
  if (error) throw new Error(`readExpenses: ${error.message}`);
  return (data ?? []).map((row) => ({
    id: row.id,
    description: row.description,
    amountCents: toCents(row.amount),
    paidBy: row.paid_by,
    splits: row.expense_splits.map((s) => ({
      id: s.id,
      userId: s.user_id,
      amountCents: toCents(s.share_amount),
      isPaid: s.is_paid,
    })),
  }));
}

async function main() {
  const A = await signIn(1); // the payer / owner
  const B = await signIn(2); // the debtor
  console.log(`\nmoney-invariants · dev (${DEV_PROJECT_REF})\n  A=${A.email}\n  B=${B.email}\n`);

  let experienceId = null;

  try {
    // ---- setup: an experience both users are in -------------------------
    const { data: created, error: createError } = await A.client
      .from('experiences')
      .insert({
        name: '[audit-r22] money invariants',
        location: 'probe',
        start_date: '2026-09-01',
        end_date: '2026-09-05',
        created_by: A.id,
      })
      .select('id')
      .single();
    if (createError) throw new Error(`create experience: ${createError.message}`);
    experienceId = created.id;

    const token = `r22-money-${Date.now()}`;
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

    // ---- control: a well-formed two-way split ---------------------------
    {
      const { data: id, error } = await newExpense(
        10,
        [
          { user_id: A.id, share_amount: 3.33 },
          { user_id: B.id, share_amount: 6.67 },
        ],
        'control: clean cents',
      );
      if (error) {
        check('control-well-formed-split-is-accepted', false, error.message);
      } else {
        const { data: splits } = await A.client.from('expense_splits').select('share_amount').eq('expense_id', id);
        const sum = splits.reduce((t, s) => t + toCents(s.share_amount), 0);
        check(
          'control-splits-sum-to-the-expense-amount',
          sum === 1000,
          `splits sum ${sum}¢, expense 1000¢`,
        );
        await A.client.from('expenses').delete().eq('id', id);
      }
    }

    // ---- the invariant create_expense exists to enforce ------------------
    // round(sum) is compared against round(amount), but each share is rounded
    // INDIVIDUALLY on insert. Sum-then-round is not round-then-sum, so shares
    // carrying sub-cent precision pass the equality check and then land as
    // values that do not add up to the amount the expense records.
    {
      const { data: id, error } = await newExpense(
        10,
        [
          { user_id: A.id, share_amount: 3.334 },
          { user_id: B.id, share_amount: 6.664 },
        ],
        'sub-cent shares',
      );
      if (error) {
        check(
          'create-expense-rejects-sub-cent-shares',
          true,
          `refused: ${error.message}`,
        );
      } else {
        const { data: row } = await A.client.from('expenses').select('amount').eq('id', id).single();
        const { data: splits } = await A.client
          .from('expense_splits')
          .select('share_amount')
          .eq('expense_id', id);
        const sum = splits.reduce((t, s) => t + toCents(s.share_amount), 0);
        const amount = toCents(row.amount);
        check(
          'create-expense-rejects-sub-cent-shares',
          sum === amount,
          `ACCEPTED: expense ${amount}¢, splits [${splits.map((s) => s.share_amount).join(', ')}] sum ${sum}¢ — off by ${sum - amount}¢`,
        );
        await A.client.from('expenses').delete().eq('id', id);
      }
    }

    // The same gap seen from the sum side: a share set whose raw total is not
    // the amount at all (9.998 vs 10.00) is admitted, because the comparison
    // rounds the sum first.
    {
      const { data: id, error } = await newExpense(
        10,
        [
          { user_id: A.id, share_amount: 5.004 },
          { user_id: B.id, share_amount: 4.994 },
        ],
        'shares that do not total the amount',
      );
      if (error) {
        check('create-expense-rejects-shares-that-do-not-total-the-amount', true, `refused: ${error.message}`);
      } else {
        const { data: splits } = await A.client
          .from('expense_splits')
          .select('share_amount')
          .eq('expense_id', id);
        const sum = splits.reduce((t, s) => t + toCents(s.share_amount), 0);
        check(
          'create-expense-rejects-shares-that-do-not-total-the-amount',
          false,
          `ACCEPTED: raw shares total 9.998, stored splits [${splits.map((s) => s.share_amount).join(', ')}] sum ${sum}¢ vs 1000¢`,
        );
        await A.client.from('expenses').delete().eq('id', id);
      }
    }

    // ---- the guards that DO hold ----------------------------------------
    {
      const { error } = await newExpense(
        10,
        [
          { user_id: A.id, share_amount: 15 },
          { user_id: B.id, share_amount: -5 },
        ],
        'negative share',
      );
      check('create-expense-refuses-a-negative-share', !!error, error?.message ?? 'ACCEPTED');
    }
    {
      const { error } = await newExpense(
        10,
        [
          { user_id: A.id, share_amount: 5 },
          { user_id: A.id, share_amount: 5 },
        ],
        'duplicate participant',
      );
      check(
        'create-expense-refuses-a-duplicated-participant',
        !!error,
        error ? `${error.code}: ${error.message}` : 'ACCEPTED',
      );
    }

    // ---- the live expense used for the lifecycle probes ------------------
    const { data: liveId, error: liveError } = await newExpense(
      40,
      [
        { user_id: A.id, share_amount: 15 },
        { user_id: B.id, share_amount: 25 },
      ],
      'dinner',
    );
    if (liveError) throw new Error(`live expense: ${liveError.message}`);

    const bSplitId = (
      await A.client.from('expense_splits').select('id').eq('expense_id', liveId).eq('user_id', B.id).single()
    ).data.id;

    // ---- balances sum to zero -------------------------------------------
    {
      const balances = netBalances(await readExpenses(A, experienceId));
      const total = [...balances.values()].reduce((t, c) => t + c, 0);
      check(
        'balances-sum-to-zero',
        total === 0,
        `A=${balances.get(A.id)}¢ B=${balances.get(B.id)}¢ total=${total}¢`,
      );
      check(
        'the-payers-own-share-nets-to-zero-in-their-balance',
        balances.get(A.id) === 2500,
        `A paid 4000¢ and owes 1500¢ of it; balance reads ${balances.get(A.id)}¢, expected 2500¢`,
      );
    }

    // ---- mark_split_paid is restricted to the payer ----------------------
    {
      const { error } = await B.client.rpc('mark_split_paid', { p_split_id: bSplitId });
      const { data: after } = await A.client.from('expense_splits').select('is_paid').eq('id', bSplitId).single();
      check(
        'mark-split-paid-refused-for-the-debtor',
        !!error && after.is_paid === false,
        `error=${error?.message ?? 'none'} is_paid=${after.is_paid}`,
      );
    }

    // ---- mark_split_paid touches only is_paid / paid_at ------------------
    {
      const before = (
        await A.client
          .from('expense_splits')
          .select('id, expense_id, user_id, share_amount, is_paid, paid_at')
          .eq('id', bSplitId)
          .single()
      ).data;
      const { error } = await A.client.rpc('mark_split_paid', { p_split_id: bSplitId });
      const after = (
        await A.client
          .from('expense_splits')
          .select('id, expense_id, user_id, share_amount, is_paid, paid_at')
          .eq('id', bSplitId)
          .single()
      ).data;

      const unchanged =
        before.id === after.id &&
        before.expense_id === after.expense_id &&
        before.user_id === after.user_id &&
        before.share_amount === after.share_amount;
      check(
        'mark-split-paid-allowed-for-the-payer',
        !error && after.is_paid === true && after.paid_at !== null,
        `is_paid=${after.is_paid} paid_at=${after.paid_at ? 'set' : 'null'}`,
      );
      check(
        'mark-split-paid-touches-only-is-paid-and-paid-at',
        unchanged,
        `share_amount ${before.share_amount} → ${after.share_amount}`,
      );

      const second = await A.client.rpc('mark_split_paid', { p_split_id: bSplitId });
      check('mark-split-paid-is-not-re-runnable', !!second.error, second.error?.message ?? 'ACCEPTED twice');
    }

    // ---- a settled share leaves both sides ------------------------------
    {
      const balances = netBalances(await readExpenses(A, experienceId));
      const total = [...balances.values()].reduce((t, c) => t + c, 0);
      check(
        'settled-share-is-excluded-from-both-balances',
        (balances.get(B.id) ?? 0) === 0 && (balances.get(A.id) ?? 0) === 0 && total === 0,
        `A=${balances.get(A.id) ?? 0}¢ B=${balances.get(B.id) ?? 0}¢`,
      );
    }

    // ---- a second, unsettled debt for the removal probes -----------------
    const { data: openId, error: openError } = await newExpense(
      30,
      [
        { user_id: A.id, share_amount: 10 },
        { user_id: B.id, share_amount: 20 },
      ],
      'taxi',
    );
    if (openError) throw new Error(`open expense: ${openError.message}`);

    // ---- removal: does the debt survive? --------------------------------
    {
      const { error } = await A.client.rpc('remove_experience_member', {
        p_experience_id: experienceId,
        p_user_id: B.id,
      });
      check('owner-can-remove-the-debtor', !error, error?.message ?? 'removed');

      const { data: split } = await A.client
        .from('expense_splits')
        .select('share_amount, is_paid')
        .eq('expense_id', openId)
        .eq('user_id', B.id)
        .maybeSingle();
      check(
        'removed-members-unsettled-split-survives-removal',
        !!split && toCents(split.share_amount) === 2000 && split.is_paid === false,
        split ? `${split.share_amount} unpaid` : 'SPLIT GONE',
      );

      const balances = netBalances(await readExpenses(A, experienceId));
      const total = [...balances.values()].reduce((t, c) => t + c, 0);
      check(
        'balances-still-sum-to-zero-after-the-debtor-is-removed',
        total === 0,
        `A=${balances.get(A.id) ?? 0}¢ B(removed)=${balances.get(B.id) ?? 0}¢ total=${total}¢`,
      );
    }

    // ---- what the removed debtor can still see / do ----------------------
    {
      const { data } = await B.client.from('expenses').select('id').eq('experience_id', experienceId);
      check(
        'removed-debtor-can-no-longer-see-the-debt',
        (data ?? []).length === 0,
        `${(data ?? []).length} expenses visible to B after removal`,
      );
    }

    // ---- the settle-up link for a removed debtor -------------------------
    {
      const { data } = await A.client.rpc('payment_handles_for', { user_ids: [B.id] });
      check(
        'payment-handles-for-stops-returning-a-removed-debtor',
        (data ?? []).length === 0,
        `${(data ?? []).length} rows — A can${(data ?? []).length ? '' : 'not'} build a request link for the debt B still owes`,
      );
    }

    // ---- a new expense cannot name the removed member -------------------
    {
      const { error } = await newExpense(
        10,
        [
          { user_id: A.id, share_amount: 5 },
          { user_id: B.id, share_amount: 5 },
        ],
        'after removal',
      );
      check(
        'create-expense-refuses-a-removed-member-as-participant',
        !!error,
        error?.message ?? 'ACCEPTED',
      );
    }

    // ---- re-admission restores the same debt ----------------------------
    {
      // The deliberate re-admit path (F-190): a friend invite, accepted.
      await A.client.from('friendships').delete().or(`user_id_1.eq.${B.id},user_id_2.eq.${B.id}`);
      const { data: friendship, error: fErr } = await A.client
        .from('friendships')
        .insert({ user_id_1: A.id, user_id_2: B.id, requested_by: A.id })
        .select('id')
        .single();
      if (fErr) throw new Error(`friendship: ${fErr.message}`);
      const { error: acceptErr } = await B.client.rpc('accept_friend_request', { p_friendship_id: friendship.id });
      if (acceptErr) throw new Error(`accept friendship: ${acceptErr.message}`);

      const { data: invite, error: iErr } = await A.client
        .from('experience_member_invites')
        .insert({ experience_id: experienceId, invitee_id: B.id, invited_by: A.id })
        .select('id')
        .single();
      if (iErr) throw new Error(`member invite: ${iErr.message}`);

      const { error: joinErr } = await B.client.rpc('accept_experience_invite', { p_invite_id: invite.id });
      check('re-admitted-through-a-friend-invite', !joinErr, joinErr?.message ?? 'rejoined');

      const balances = netBalances(await readExpenses(A, experienceId));
      check(
        're-admitted-member-owes-exactly-what-they-owed-before',
        (balances.get(B.id) ?? 0) === -2000,
        `B=${balances.get(B.id) ?? 0}¢, expected -2000¢`,
      );

      const { data: seen } = await B.client.from('expenses').select('id').eq('experience_id', experienceId);
      check(
        're-admitted-member-can-see-the-debt-again',
        (seen ?? []).length === 2,
        `${(seen ?? []).length} expenses visible to B`,
      );

      await A.client.from('friendships').delete().eq('id', friendship.id);
    }

    // ---- delete-and-re-add discards settlement, silently -----------------
    {
      const before = await readExpenses(A, experienceId);
      const settled = before.find((e) => e.description === 'dinner');
      const settledSplits = settled.splits.filter((s) => s.isPaid).length;
      const { error } = await A.client.from('expenses').delete().eq('id', settled.id);
      const { data: after } = await A.client.from('expense_splits').select('id').eq('expense_id', settled.id);
      check(
        'deleting-an-expense-removes-its-splits-including-settled-ones',
        !error && (after ?? []).length === 0,
        `${settledSplits} settled split(s) deleted with the expense, no warning available to the client`,
      );
    }
  } finally {
    if (experienceId) {
      const { error } = await A.client.from('experiences').delete().eq('id', experienceId);
      const { data: left } = await A.client.from('expenses').select('id').eq('experience_id', experienceId);
      check(
        'cleanup-experience-deleted-and-cascaded',
        !error && (left ?? []).length === 0,
        error?.message ?? 'gone',
      );
    }
    await A.client.auth.signOut();
    await B.client.auth.signOut();
  }

  console.log(`\n${passed} passed, ${failed} failed of ${passed + failed}`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((error) => {
  console.error(`money-invariants: ${error.message ?? error}`);
  process.exit(1);
});
