import { Injectable, computed, inject, signal } from '@angular/core';
import { AuthService } from '../../core/auth.service';
import { describeRpcWriteError, describeWriteError, isStaleStateError } from '../../core/supabase-error';
import { SupabaseService } from '../../core/supabase.service';
import { ExperienceMember } from '../../dashboard/experience';
import { ExperienceContext } from '../shell/experience-context';
import { toSplitMethod } from '../../core/db-enums';
import {
  ExpenseForSettleUp,
  Share,
  SplitMethod,
  balanceParticipants,
  isFullySettled,
  netBalances,
  outstandingOnly,
  settleUpPairs,
  settledShareProgress,
  toCents,
} from './expense-math';
import { PaymentHandles } from './payment-links';
import { RefreshGate } from '../shared/refresh-gate';

/**
 * Rows carry the *id* of a person, never a resolved `ExperienceMember` (F-293).
 *
 * These used to hold the resolved object, captured by `load()` inside its
 * `.map()`. `ExperienceContext.resolveAuthor` answers synchronously and returns
 * an `Unknown user` placeholder for an id the cached roster does not have yet,
 * so a batch mapped while the roster was mid-refresh froze that placeholder and
 * nothing ever re-read it. `balances` below calls the same resolver inside a
 * `computed()` and therefore corrected itself, which is how the bug became
 * visible: one screen, one person, "paid by Unknown user" on the row and their
 * real name in the balances directly above it.
 *
 * Keeping the id means the name, initials and colour are resolved where they are
 * rendered, so they follow the roster instead of a snapshot of it. `ShoppingStore`
 * has always done this (`assignedTo: string | null`); this is the rest of the app
 * catching up.
 */
export interface ExpenseSplit {
  id: string;
  memberId: string;
  amountCents: number;
  isPaid: boolean;
}

export interface Expense {
  id: string;
  description: string;
  amountCents: number;
  date: string;
  paidById: string;
  splitMethod: SplitMethod;
  splits: ExpenseSplit[];
}

/**
 * The exception, deliberately: `balances` is a `computed()` that re-resolves on
 * every evaluation, so a member object here follows the roster rather than
 * freezing against it. This is the half that always worked.
 */
export interface MemberBalance {
  member: ExperienceMember;
  /** Positive: owed to them. Negative: owed by them. */
  cents: number;
}

const EXPENSE_SELECT =
  'id, description, amount, expense_date, paid_by, split_method, expense_splits ( id, user_id, share_amount, is_paid )';

/**
 * The experience's shared costs: who paid, who owes, and what's settled.
 *
 * Both writes go through security-definer RPCs rather than table access —
 * create_expense so an expense and its splits can't half-exist and so the
 * shares are checked to sum to the total, and mark_split_paid so settling
 * touches only is_paid/paid_at. See supabase/schema.sql.
 *
 * Amounts arrive from PostgREST as strings (numeric(10,2) is not a JS number),
 * and are converted to integer cents at this boundary. Nothing downstream deals
 * in fractions.
 */
@Injectable()
export class ExpensesStore {
  private readonly supabase = inject(SupabaseService);
  private readonly authService = inject(AuthService);
  private readonly context = inject(ExperienceContext);

  readonly expenses = signal<Expense[]>([]);
  readonly loading = signal(false);
  readonly loadFailed = signal(false);
  readonly error = signal<string | null>(null);
  readonly saving = signal(false);

  private readonly refreshGate = new RefreshGate(() => void this.load());

  constructor() {
    if (this.context.experience) {
      this.load();
      this.refreshGate.markLoaded();
    }
  }

  /**
   * Re-read, on tab entry and when the window regains visibility. This store is
   * constructed once per entry into the experience route, so without this
   * nothing re-reads and two members can hold different balances indefinitely
   * (F-113). Rate-limited by the gate.
   */
  refresh(): void {
    this.refreshGate.run();
  }

  private member(userId: string): ExperienceMember {
    return this.context.resolveAuthor(userId);
  }

  /**
   * Payment handles by user id, for building settle-up deep links.
   *
   * Fetched on demand rather than folded into the experience roster: handles
   * are only needed once someone is actually settling up, and widening the
   * members query would put payment identifiers into every page load of every
   * experience. `profiles` is readable by any authenticated user
   * (audit/ACCEPTED.md), so this is a scope choice, not a permission one.
   *
   * A failure here is deliberately quiet — the links are an accelerator, and
   * the settle-up list still renders amounts and the mark-paid control without
   * them.
   */
  readonly handles = signal<Record<string, PaymentHandles>>({});

  async loadHandles(userIds: readonly string[]): Promise<void> {
    const missing = [...new Set(userIds)].filter((id) => !(id in this.handles()));
    if (missing.length === 0) {
      return;
    }

    // Through the RPC rather than a table select: since F-186 the handle
    // columns carry no select grant, and the function returns rows only for
    // people the caller currently shares an experience with. A settle-up
    // payee always qualifies.
    const { data } = await this.supabase.client.rpc('payment_handles_for', {
      user_ids: missing,
    });

    if (!data) {
      return;
    }

    this.handles.update((current) => {
      const next = { ...current };
      for (const row of data) {
        next[row.id] = {
          venmo: row.venmo_handle,
          cashapp: row.cashapp_handle,
          paypal: row.paypal_handle,
          zelle: row.zelle_handle,
        };
      }
      // Record a miss as "no handles" so a payee without a profile row doesn't
      // re-query on every change detection pass.
      for (const id of missing) {
        next[id] ??= { venmo: null, cashapp: null, paypal: null, zelle: null };
      }
      return next;
    });
  }

  /**
   * True once any load has SETTLED (success or failure). What gates the quiet
   * re-read below — deliberately not `expenses().length > 0`, so a trip with
   * genuinely no expenses doesn't flash "Loading balances…" on every tab
   * entry either.
   */
  private everLoaded = false;

  async load(): Promise<void> {
    const experience = this.context.experience;
    if (!experience) {
      return;
    }

    // `loading` means "fetching with nothing trustworthy on screen", not
    // "fetching". The template unmounts the headline, both settle sections and
    // the whole expense list while it is true — right for a first load, and a
    // full-screen blink for every re-read after it: tab entry (F-113), the
    // F-290 pre-confirm check (where it fired mid-gesture, under the user's
    // finger), and the post-mutation reconciles. A quiet re-read keeps showing
    // the rows already on screen, which is what the user was looking at
    // anyway; the swap lands in one change-detection pass.
    //
    // Two cases stay LOUD, and each is an invariant, not a nicety:
    //  - never loaded: the store holds nothing, and rendering it would show
    //    "$0.00 · settled up" built from an empty array (F-229);
    //  - last load FAILED: the rows on screen are marked stale by "Balances
    //    unavailable" (F-218), and a quiet retry would swap that marker for
    //    the stale numbers themselves for the length of the fetch.
    const quiet = this.everLoaded && !this.loadFailed();
    if (!quiet) {
      this.loading.set(true);
      this.loadFailed.set(false);
    }

    const { data, error } = await this.supabase.client
      .from('expenses')
      .select(EXPENSE_SELECT)
      .eq('experience_id', experience.id)
      .order('expense_date', { ascending: false });

    this.loading.set(false);
    this.everLoaded = true;

    if (error || !data) {
      this.loadFailed.set(true);
      return;
    }

    this.loadFailed.set(false);

    this.expenses.set(
      data.map((row) => ({
        id: row.id,
        description: row.description,
        amountCents: toCents(Number(row.amount)),
        date: row.expense_date,
        paidById: row.paid_by,
        splitMethod: toSplitMethod(row.split_method),
        splits: row.expense_splits.map((split) => ({
          id: split.id,
          memberId: split.user_id,
          amountCents: toCents(Number(split.share_amount)),
          isPaid: split.is_paid,
        })),
      })),
    );
  }

  /** Net position per member, in the experience's member order so the list is stable. */
  readonly balances = computed<MemberBalance[]>(() => {
    const byUser = netBalances(
      this.expenses().map((expense) => ({
        paidBy: expense.paidById,
        splits: expense.splits.map((split) => ({
          userId: split.memberId,
          amountCents: split.amountCents,
          isPaid: split.isPaid,
        })),
      })),
    );

    const memberIds = (this.context.experience?.members ?? []).map((member) => member.id);

    return balanceParticipants(memberIds, byUser).map((id) => ({
      member: this.member(id),
      cents: byUser.get(id) ?? 0,
    }));
  });

  /**
   * The balance list as it is rendered: only people who actually owe or are
   * owed something.
   *
   * A settled member contributed one row reading "settled" — on a five-person
   * trip where two people have a debt between them, that is three rows of
   * nothing between the reader and the two that matter, and the card is a
   * summary.
   *
   * Filtering zeros is safe in the way that dropping *members* would not be:
   * `netBalances` always sums to zero, and removing entries worth nothing
   * cannot change that sum — so the rendered rows still balance. The departed
   * participants `balanceParticipants` deliberately keeps are unaffected, since
   * they are only kept when they still carry a balance, which is to say a
   * non-zero one.
   *
   * Length is therefore 0 or at least 2, never 1: a single non-zero entry could
   * not sum to zero on its own.
   */
  readonly outstandingBalances = computed(() => outstandingOnly(this.balances()));

  /** The signed-in user's id, so callers can ask for their own handles too. */
  readonly myUserId = computed(() => this.authService.userId());

  /**
   * True when someone owes me and I have published no way to be paid.
   *
   * Lives here rather than in the tab because the store already holds both
   * halves — the current user and the loaded handles map — and injecting
   * AuthService into the tab pulled the real Supabase client into every one of
   * that component's specs, hanging them on a 5s timeout. Measured, not
   * theorised: ten specs went red the moment it was added there.
   *
   * Null until my own handles have actually been loaded, so the nudge is hidden
   * while the answer is unknown rather than flashing on and off. An unprompted
   * "add your payment details" on a screen about money is worse when wrong than
   * absent when right.
   */
  readonly myHandlesMissing = computed(() => {
    const userId = this.authService.userId();
    const mine = userId ? this.handles()[userId] : undefined;
    if (!mine) {
      return false;
    }
    // Every value, not a list of the four we have today. A fifth payment
    // option would otherwise have to remember to appear here, and forgetting
    // leaves the nudge nagging someone who *can* already be paid — which no
    // spec would catch, since every expenses spec stubs this signal rather
    // than the store. `handles()` holds PaymentHandles objects and nothing
    // else, so its values are exactly the handles.
    return Object.values(mine).every((handle) => !handle);
  });

  readonly myBalanceCents = computed(() => {
    const userId = this.authService.userId();
    return this.balances().find((balance) => balance.member.id === userId)?.cents ?? 0;
  });

  /** The rows reshaped for the pure settle-up math (design 1f). */
  private readonly forSettleUp = computed<ExpenseForSettleUp[]>(() =>
    this.expenses().map((expense) => ({
      description: expense.description,
      paidBy: expense.paidById,
      splits: expense.splits.map((split) => ({
        id: split.id,
        userId: split.memberId,
        amountCents: split.amountCents,
        isPaid: split.isPaid,
      })),
    })),
  );

  /**
   * The who-pays-whom cards (design 1f): everything outstanding between me and
   * each counterparty, aggregated per person and per direction. Never netted
   * across directions — `settleUpPairs` documents why.
   */
  readonly settlePairs = computed(() => settleUpPairs(this.forSettleUp(), this.authService.userId() ?? ''));

  /** Group settling progress for the headline's bar: settled vs total non-payer shares. */
  readonly settledProgress = computed(() => settledShareProgress(this.forSettleUp()));

  /** Total spend across every expense — the tab's quiet context line. */
  readonly tripTotalCents = computed(() =>
    this.expenses().reduce((sum, expense) => sum + expense.amountCents, 0),
  );

  /** Expenses with anything still unsettled — the default "All expenses" list. */
  readonly activeExpenses = computed(() => {
    const shaped = this.forSettleUp();
    return this.expenses().filter((_, i) => !isFullySettled(shaped[i]));
  });

  /** Fully-settled expenses — the History view. */
  readonly settledExpenses = computed(() => {
    const shaped = this.forSettleUp();
    return this.expenses().filter((_, i) => isFullySettled(shaped[i]));
  });

  /**
   * Unsettled shares the current user owes someone else — the settle-up list.
   *
   * The mirror of owedToMe below, and deliberately share-by-share rather than
   * netted: mark_split_paid settles one split, so a payment that lines up with
   * exactly one split is one the payee can confirm without arithmetic.
   */
  readonly iOwe = computed(() => {
    const userId = this.authService.userId();
    return this.expenses()
      .filter((expense) => expense.paidById !== userId)
      .flatMap((expense) =>
        expense.splits
          .filter((split) => !split.isPaid && split.memberId === userId)
          .map((split) => ({ expense, split })),
      );
  });

  /** Unsettled shares other members owe the current user, which are the ones they can mark paid. */
  readonly owedToMe = computed(() => {
    const userId = this.authService.userId();
    return this.expenses()
      .filter((expense) => expense.paidById === userId)
      .flatMap((expense) =>
        expense.splits
          .filter((split) => !split.isPaid && split.memberId !== userId)
          .map((split) => ({ expense, split })),
      );
  });

  async addExpense(input: {
    description: string;
    amountCents: number;
    date: string;
    splitMethod: SplitMethod;
    shares: Share[];
  }): Promise<boolean> {
    const experience = this.context.experience;
    if (!experience || this.saving()) {
      return false;
    }

    this.saving.set(true);
    this.error.set(null);

    const { error } = await this.supabase.client.rpc('create_expense', {
      p_experience_id: experience.id,
      p_description: input.description,
      p_amount: input.amountCents / 100,
      p_expense_date: input.date,
      p_split_method: input.splitMethod,
      p_shares: input.shares.map((share) => ({ user_id: share.userId, share_amount: share.amountCents / 100 })),
    });

    this.saving.set(false);

    if (error) {
      // A participant removed between opening the form and submitting it makes
      // create_expense refuse by name, and the form keeps offering them until
      // this re-read (F-287).
      if (isStaleStateError(error)) {
        await this.load();
      }
      this.error.set(describeRpcWriteError(error, "Couldn't add that expense. Try again."));
      return false;
    }

    await this.load();
    return true;
  }

  /**
   * Split ids with a mark-paid request in flight (F-116).
   *
   * mark_split_paid is deliberately not re-runnable, so a double-click's
   * second call fails and rendered "Couldn't mark that as paid. Try again."
   * beside a row that had just settled correctly — the alarming half of a
   * successful action. The guard is here rather than only on the button
   * because the store is what knows the request is outstanding.
   */
  readonly settling = signal<ReadonlySet<string>>(new Set());

  async markSplitPaid(splitId: string): Promise<boolean> {
    if (this.settling().has(splitId)) {
      return false;
    }

    this.error.set(null);
    this.settling.update((ids) => new Set(ids).add(splitId));

    try {
      const { error } = await this.supabase.client.rpc('mark_split_paid', { p_split_id: splitId });

      if (error) {
        // The RPC's own P0001 text surfaces ("No unsettled share to mark
        // paid") — F-116 observed that message being thrown away in favour of
        // "Try again" beside a row that had just settled correctly (F-155).
        //
        // The re-read is F-116's remaining half (F-287): the `settling` guard
        // above can only stop a double-click in THIS session, so when the share
        // was settled from another device this client got the right message and
        // went on rendering the share unsettled beside it. Re-read first — load()
        // does not clear `error`, but the ordering is the house rule now.
        if (isStaleStateError(error)) {
          await this.load();
        }
        this.error.set(describeRpcWriteError(error, "Couldn't mark that as paid. Try again."));
        return false;
      }

      await this.load();
      return true;
    } finally {
      // Released in a finally so a thrown error cannot leave the row stuck
      // disabled with no way back.
      this.settling.update((ids) => {
        const next = new Set(ids);
        next.delete(splitId);
        return next;
      });
    }
  }

  /**
   * Settles every split behind an aggregated who-pays-whom card (design 1f).
   *
   * Sequential rather than parallel because each success re-loads, and
   * parallel calls would race their re-reads; it stops on the first failure —
   * the error is on screen, the failed split and everything after it stay
   * unsettled, and the card simply recomputes with the remainder. In-flight
   * ids are skipped rather than aborting, matching the per-split guard.
   */
  async markSplitsPaid(splitIds: readonly string[]): Promise<void> {
    for (const splitId of splitIds) {
      if (this.settling().has(splitId)) {
        continue;
      }
      if (!(await this.markSplitPaid(splitId))) {
        return;
      }
    }
  }

  readonly deletingExpenseId = signal<string | null>(null);

  async deleteExpense(id: string): Promise<void> {
    this.deletingExpenseId.set(id);
    this.error.set(null);

    const { error } = await this.supabase.client.from('expenses').delete().eq('id', id);

    this.deletingExpenseId.set(null);

    if (error) {
      if (isStaleStateError(error)) {
        await this.load();
      }
      this.error.set(describeWriteError(error, "Couldn't delete that expense. Try again."));
      return;
    }

    // Splits cascade, so a reload is the whole story.
    await this.load();
  }
}
