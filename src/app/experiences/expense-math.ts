/**
 * Money maths for expenses, in **integer cents throughout**.
 *
 * Postgres stores these as numeric(10,2), which is exact. JavaScript numbers are
 * not: 0.1 + 0.2 is 0.30000000000000004, and an expense splitter that adds
 * dollars as floats is the classic way to lose a penny and leave a balance that
 * never reaches zero. Cents go in at the edges and come out at the edges;
 * nothing in between is fractional.
 *
 * Pure and dependency-free so it can be tested without a TestBed, which matters
 * because the interesting cases here are multi-member and the dev project has
 * one user.
 */

export interface Share {
  userId: string;
  amountCents: number;
}

export type SplitMethod = 'even' | 'amount' | 'percentage';

export function toCents(amount: number): number {
  return Math.round(amount * 100);
}

export function fromCents(cents: number): number {
  return cents / 100;
}

export function formatCents(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  return `${sign}$${(Math.abs(cents) / 100).toFixed(2)}`;
}

/**
 * Splits a total as evenly as cents allow, giving the remainder to the earliest
 * participants one cent at a time.
 *
 * $10 across three is 3.34 / 3.33 / 3.33 — the point being that it sums to
 * exactly $10.00 and never $9.99. Somebody has to absorb the odd cent; doing it
 * deterministically means the same input always produces the same split.
 */
export function splitEvenly(totalCents: number, userIds: readonly string[]): Share[] {
  if (userIds.length === 0) {
    return [];
  }

  const base = Math.floor(totalCents / userIds.length);
  let remainder = totalCents - base * userIds.length;

  return userIds.map((userId) => {
    const extra = remainder > 0 ? 1 : 0;
    remainder -= extra;
    return { userId, amountCents: base + extra };
  });
}

export interface ShareValidation {
  shares: Share[];
  /** Null when the shares are usable; otherwise why they aren't, in the user's terms. */
  error: string | null;
}

/** Shares entered as explicit amounts. They must sum to the total exactly. */
export function sharesFromAmounts(totalCents: number, entered: readonly Share[]): ShareValidation {
  if (entered.length === 0) {
    return { shares: [], error: 'Choose at least one person to split with.' };
  }

  if (entered.some((share) => share.amountCents < 0)) {
    return { shares: [], error: "A share can't be negative." };
  }

  const sum = entered.reduce((total, share) => total + share.amountCents, 0);
  if (sum !== totalCents) {
    const difference = sum - totalCents;
    return {
      shares: [],
      // Naming the gap and its direction is the difference between a message
      // that helps and one that just says no.
      error:
        difference > 0
          ? `Shares add up to ${formatCents(sum)}, which is ${formatCents(difference)} more than the total.`
          : `Shares add up to ${formatCents(sum)}, which is ${formatCents(-difference)} short of the total.`,
    };
  }

  return { shares: [...entered], error: null };
}

/**
 * Shares entered as percentages, which must total 100.
 *
 * Percentages are converted to cents and the rounding remainder is distributed
 * the same way splitEvenly does it, because three people at 33.33% each would
 * otherwise land a cent short of the total.
 */
export function sharesFromPercentages(
  totalCents: number,
  entered: readonly { userId: string; percent: number }[],
): ShareValidation {
  if (entered.length === 0) {
    return { shares: [], error: 'Choose at least one person to split with.' };
  }

  if (entered.some((entry) => entry.percent < 0)) {
    return { shares: [], error: "A percentage can't be negative." };
  }

  // Compared in hundredths of a percent so 33.33 + 33.33 + 33.34 is accepted
  // without floating-point noise deciding otherwise.
  const totalPercent = Math.round(entered.reduce((total, entry) => total + entry.percent, 0) * 100);
  if (totalPercent !== 10000) {
    return { shares: [], error: `Percentages add up to ${totalPercent / 100}%, not 100%.` };
  }

  const shares = entered.map((entry) => ({
    userId: entry.userId,
    amountCents: Math.floor((totalCents * Math.round(entry.percent * 100)) / 10000),
  }));

  let remainder = totalCents - shares.reduce((total, share) => total + share.amountCents, 0);
  for (const share of shares) {
    if (remainder <= 0) {
      break;
    }
    share.amountCents += 1;
    remainder -= 1;
  }

  return { shares, error: null };
}

export interface ExpenseForBalance {
  paidBy: string;
  splits: readonly { userId: string; amountCents: number; isPaid: boolean }[];
}

/**
 * Net position per member, in cents: positive is owed to them, negative is owed
 * by them. Always sums to zero.
 *
 * A settled share is excluded from both sides — the money moved, so it no longer
 * represents a debt. The payer's own share is naturally a no-op: they are
 * credited the amount and charged their portion of it.
 */
/**
 * The user ids whose balances should be rendered: every current member in
 * roster order (so the list is stable), then anyone else who still carries a
 * balance. A participant who has left the experience still owes or is owed
 * their share — dropping them from the rendered list is what would stop it
 * summing to zero while netBalances itself still does.
 */
export function balanceParticipants(
  memberIds: readonly string[],
  balances: ReadonlyMap<string, number>,
): string[] {
  const known = new Set(memberIds);
  const departed = [...balances.keys()].filter((id) => !known.has(id));
  return [...memberIds, ...departed];
}

/**
 * The balances worth rendering: the ones that are not zero.
 *
 * Separate from `balanceParticipants` above, which answers "who belongs in this
 * ledger" — including a departed participant who still owes something. This
 * answers the narrower question the summary card asks: who currently owes or is
 * owed anything at all.
 *
 * Safe in a way that dropping a *participant* is not. `netBalances` always sums
 * to zero, and removing entries worth zero cannot change a sum — so the rendered
 * rows still balance, which is the property `balanceParticipants` exists to
 * protect. It also means the result is never a single row: one non-zero balance
 * could not sum to zero by itself.
 */
export function outstandingOnly<T extends { cents: number }>(balances: readonly T[]): T[] {
  return balances.filter((balance) => balance.cents !== 0);
}

export function netBalances(expenses: readonly ExpenseForBalance[]): Map<string, number> {
  const balances = new Map<string, number>();
  const add = (userId: string, cents: number) => balances.set(userId, (balances.get(userId) ?? 0) + cents);

  for (const expense of expenses) {
    for (const split of expense.splits) {
      if (split.isPaid) {
        continue;
      }
      add(expense.paidBy, split.amountCents);
      add(split.userId, -split.amountCents);
    }
  }

  return balances;
}
