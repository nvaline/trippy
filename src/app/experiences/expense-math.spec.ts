import {
  ExpenseForBalance,
  ExpenseForSettleUp,
  balanceParticipants,
  formatCents,
  isFullySettled,
  netBalances,
  outstandingOnly,
  settleUpPairs,
  settledShareProgress,
  sharesFromAmounts,
  sharesFromPercentages,
  splitEvenly,
  toCents,
} from './expense-math';

const sum = (shares: readonly { amountCents: number }[]) => shares.reduce((t, s) => t + s.amountCents, 0);

describe('splitEvenly', () => {
  it('splits a clean total exactly', () => {
    const shares = splitEvenly(6000, ['a', 'b', 'c']);
    expect(shares.map((s) => s.amountCents)).toEqual([2000, 2000, 2000]);
  });

  it('never loses a cent to rounding', () => {
    // The reason this module works in integer cents: $10 / 3 in floats is
    // 3.3333…, and three of those is $9.99.
    const shares = splitEvenly(1000, ['a', 'b', 'c']);
    expect(sum(shares)).toBe(1000);
    expect(shares.map((s) => s.amountCents)).toEqual([334, 333, 333]);
  });

  it('sums to the total for every awkward combination', () => {
    for (let total = 1; total <= 200; total++) {
      for (let people = 1; people <= 7; people++) {
        const ids = Array.from({ length: people }, (_, i) => `u${i}`);
        expect(sum(splitEvenly(total, ids))).toBe(total);
      }
    }
  });

  it('is deterministic — the same input gives the same split', () => {
    expect(splitEvenly(1000, ['a', 'b', 'c'])).toEqual(splitEvenly(1000, ['a', 'b', 'c']));
  });

  it('gives one participant the whole amount', () => {
    expect(splitEvenly(4599, ['solo'])).toEqual([{ userId: 'solo', amountCents: 4599 }]);
  });

  it('returns nothing for no participants', () => {
    expect(splitEvenly(1000, [])).toEqual([]);
  });
});

describe('sharesFromAmounts', () => {
  it('accepts shares that sum to the total', () => {
    const result = sharesFromAmounts(6000, [
      { userId: 'a', amountCents: 3000 },
      { userId: 'b', amountCents: 2000 },
      { userId: 'c', amountCents: 1000 },
    ]);
    expect(result.error).toBeNull();
    expect(sum(result.shares)).toBe(6000);
  });

  it('names the gap when shares fall short', () => {
    const result = sharesFromAmounts(6000, [{ userId: 'a', amountCents: 5000 }]);
    expect(result.error).toBe('Shares add up to $50.00, which is $10.00 short of the total.');
    expect(result.shares).toEqual([]);
  });

  it('names the excess when shares overshoot', () => {
    const result = sharesFromAmounts(6000, [
      { userId: 'a', amountCents: 5000 },
      { userId: 'b', amountCents: 2500 },
    ]);
    expect(result.error).toBe('Shares add up to $75.00, which is $15.00 more than the total.');
  });

  it('rejects a negative share', () => {
    const result = sharesFromAmounts(1000, [
      { userId: 'a', amountCents: 1500 },
      { userId: 'b', amountCents: -500 },
    ]);
    expect(result.error).toBe("A share can't be negative.");
  });

  it('rejects an empty participant list', () => {
    expect(sharesFromAmounts(1000, []).error).toBe('Choose at least one person to split with.');
  });

  it('allows a zero share for someone who owes nothing', () => {
    const result = sharesFromAmounts(1000, [
      { userId: 'a', amountCents: 1000 },
      { userId: 'b', amountCents: 0 },
    ]);
    expect(result.error).toBeNull();
  });
});

describe('sharesFromPercentages', () => {
  it('converts clean percentages', () => {
    const result = sharesFromPercentages(10000, [
      { userId: 'a', percent: 50 },
      { userId: 'b', percent: 30 },
      { userId: 'c', percent: 20 },
    ]);
    expect(result.error).toBeNull();
    expect(result.shares.map((s) => s.amountCents)).toEqual([5000, 3000, 2000]);
  });

  it('accepts thirds and still sums to the total', () => {
    // 33.33 + 33.33 + 33.34 — the rounding remainder must land somewhere.
    const result = sharesFromPercentages(1000, [
      { userId: 'a', percent: 33.33 },
      { userId: 'b', percent: 33.33 },
      { userId: 'c', percent: 33.34 },
    ]);
    expect(result.error).toBeNull();
    expect(sum(result.shares)).toBe(1000);
  });

  it('rejects percentages that do not total 100', () => {
    expect(sharesFromPercentages(1000, [{ userId: 'a', percent: 90 }]).error).toBe(
      'Percentages add up to 90%, not 100%.',
    );
  });

  it('rejects a negative percentage', () => {
    const result = sharesFromPercentages(1000, [
      { userId: 'a', percent: 120 },
      { userId: 'b', percent: -20 },
    ]);
    expect(result.error).toBe("A percentage can't be negative.");
  });
});

describe('netBalances', () => {
  const expense = (paidBy: string, splits: [string, number][], paid: string[] = []): ExpenseForBalance => ({
    paidBy,
    splits: splits.map(([userId, amountCents]) => ({ userId, amountCents, isPaid: paid.includes(userId) })),
  });

  it('credits the payer and charges the participants', () => {
    const balances = netBalances([expense('ana', [['ana', 2000], ['bo', 2000], ['cy', 2000]])]);
    expect(balances.get('ana')).toBe(4000);
    expect(balances.get('bo')).toBe(-2000);
    expect(balances.get('cy')).toBe(-2000);
  });

  it('always sums to zero', () => {
    const balances = netBalances([
      expense('ana', [['ana', 334], ['bo', 333], ['cy', 333]]),
      expense('bo', [['ana', 1000], ['bo', 1000]]),
      expense('cy', [['cy', 4599]]),
    ]);
    expect([...balances.values()].reduce((a, b) => a + b, 0)).toBe(0);
  });

  it('excludes a settled share from both sides', () => {
    const unsettled = netBalances([expense('ana', [['bo', 2000]])]);
    expect(unsettled.get('ana')).toBe(2000);
    expect(unsettled.get('bo')).toBe(-2000);

    const settled = netBalances([expense('ana', [['bo', 2000]], ['bo'])]);
    expect(settled.get('ana') ?? 0).toBe(0);
    expect(settled.get('bo') ?? 0).toBe(0);
  });

  it("nets out the payer's own share", () => {
    // Paying for yourself alone is not a debt in either direction.
    const balances = netBalances([expense('ana', [['ana', 5000]])]);
    expect(balances.get('ana')).toBe(0);
  });

  it('handles no expenses', () => {
    expect(netBalances([]).size).toBe(0);
  });
});

describe('balanceParticipants', () => {
  it('keeps every member, in roster order, including those with no balance', () => {
    const balances = new Map([['bo', -500], ['ana', 500]]);
    expect(balanceParticipants(['ana', 'bo', 'cy'], balances)).toEqual(['ana', 'bo', 'cy']);
  });

  it('appends a departed participant so the rendered list still sums to zero', () => {
    // 'cy' paid or owed money and then left the experience.
    const balances = netBalances([
      { paidBy: 'ana', splits: [{ userId: 'cy', amountCents: 700, isPaid: false }] },
    ]);
    const ids = balanceParticipants(['ana', 'bo'], balances);
    expect(ids).toEqual(['ana', 'bo', 'cy']);

    const rendered = ids.map((id) => balances.get(id) ?? 0);
    expect(rendered.reduce((a, b) => a + b, 0)).toBe(0);
  });
});

describe('formatting', () => {
  it('renders cents as money', () => {
    expect(formatCents(0)).toBe('$0.00');
    expect(formatCents(4599)).toBe('$45.99');
    expect(formatCents(-2000)).toBe('-$20.00');
    expect(formatCents(5)).toBe('$0.05');
  });

  it('parses dollars to cents without float drift', () => {
    expect(toCents(0.1 + 0.2)).toBe(30);
    expect(toCents(45.99)).toBe(4599);
    expect(toCents(19.99)).toBe(1999);
  });
});

/**
 * Which balances the summary card renders.
 *
 * The card used to list every member, so a settled one contributed a row
 * reading "settled" — three rows of nothing on a five-person trip where two
 * people have a debt between them.
 */
describe('outstandingOnly', () => {
  const row = (id: string, cents: number) => ({ id, cents });

  it('drops the balances worth nothing', () => {
    expect(outstandingOnly([row('a', 2500), row('b', -2500), row('c', 0)])).toEqual([
      row('a', 2500),
      row('b', -2500),
    ]);
  });

  it('keeps both sides, so what is rendered still sums to zero', () => {
    // The property `balanceParticipants` exists to protect. Removing entries
    // worth zero cannot change a sum, which is why this filter is safe where
    // dropping a *participant* would not be.
    const shown = outstandingOnly([row('a', 2500), row('b', -1000), row('c', -1500), row('d', 0)]);
    expect(shown.reduce((total, balance) => total + balance.cents, 0)).toBe(0);
  });

  it('returns nothing at all when everyone is settled', () => {
    expect(outstandingOnly([row('a', 0), row('b', 0)])).toEqual([]);
  });

  it('never returns a single row, because one balance cannot sum to zero', () => {
    // Not a rule it enforces — a rule it inherits. Worth pinning: the template
    // renders the list whenever this is non-empty, and a lone row would be a
    // ledger showing one side of a debt.
    const shown = outstandingOnly([row('a', 2500), row('b', -2500), row('c', 0)]);
    expect(shown.length).not.toBe(1);
  });

  it('keeps a departed participant, who is non-zero by definition', () => {
    expect(outstandingOnly([row('me', 2500), row('gone', -2500)]).map((b) => b.id)).toEqual(['me', 'gone']);
  });
});

/**
 * The design-1f aggregation (settleUpPairs / settledShareProgress /
 * isFullySettled). These are the redesign's only new arithmetic: the cards,
 * the progress bar and the History filter all render straight off them, so
 * every property the templates lean on is pinned here without a TestBed.
 */
describe('settleUpPairs', () => {
  const split = (id: string, userId: string, amountCents: number, isPaid = false) => ({
    id,
    userId,
    amountCents,
    isPaid,
  });

  function expense(description: string, paidBy: string, splits: ReturnType<typeof split>[]): ExpenseForSettleUp {
    return { description, paidBy, splits };
  }

  it('aggregates two shares owed to the same person into one pair, keeping every split id', () => {
    const pairs = settleUpPairs(
      [
        expense('Dinner', 'maya', [split('s1', 'me', 5200), split('s2', 'maya', 5200)]),
        expense('Gas', 'maya', [split('s3', 'me', 1200), split('s4', 'maya', 1200)]),
      ],
      'me',
    );

    expect(pairs).toEqual([
      {
        counterpartyId: 'maya',
        direction: 'iOwe',
        totalCents: 6400,
        splitIds: ['s1', 's3'],
        descriptions: ['Dinner', 'Gas'],
      },
    ]);
  });

  it('separates directions: what I owe them and what they owe me are two cards, never netted', () => {
    // Netting would break the settlement model — mark_split_paid settles
    // specific splits, and a netted card would claim an amount no set of
    // splits adds up to.
    const pairs = settleUpPairs(
      [
        expense('Dinner', 'maya', [split('s1', 'me', 5000)]),
        expense('Taxi', 'me', [split('s2', 'maya', 2000)]),
      ],
      'me',
    );

    expect(pairs.map((p) => `${p.direction}:${p.totalCents}`)).toEqual(['iOwe:5000', 'owesMe:2000']);
  });

  it('sorts debts I owe first, largest first, then debts owed to me, largest first', () => {
    const pairs = settleUpPairs(
      [
        expense('A', 'me', [split('s1', 'ben', 4000)]),
        expense('B', 'maya', [split('s2', 'me', 5200)]),
        expense('C', 'me', [split('s3', 'ada', 9000)]),
        expense('D', 'jake', [split('s4', 'me', 3250)]),
      ],
      'me',
    );

    expect(pairs.map((p) => p.counterpartyId)).toEqual(['maya', 'jake', 'ada', 'ben']);
  });

  it('ignores settled shares, payer-own shares, and third-party debts', () => {
    const pairs = settleUpPairs(
      [
        // Settled: the money moved.
        expense('Dinner', 'maya', [split('s1', 'me', 5000, true)]),
        // Payer's own share: a no-op debt.
        expense('Solo', 'me', [split('s2', 'me', 1000)]),
        // Ben owes Maya: not the viewer's pair to show.
        expense('Lift', 'maya', [split('s3', 'ben', 2000)]),
      ],
      'me',
    );

    expect(pairs).toEqual([]);
  });

  it('deduplicates descriptions but never split ids', () => {
    const pairs = settleUpPairs(
      [
        expense('Groceries', 'me', [split('s1', 'ben', 1000), split('s2', 'ben', 500)]),
      ],
      'me',
    );

    expect(pairs[0].splitIds).toEqual(['s1', 's2']);
    expect(pairs[0].descriptions).toEqual(['Groceries']);
  });
});

describe('settledShareProgress', () => {
  it('counts non-payer shares only, so the bar can actually fill', () => {
    const progress = settledShareProgress([
      {
        description: 'Dinner',
        paidBy: 'maya',
        splits: [
          { id: 's1', userId: 'maya', amountCents: 100, isPaid: false }, // payer's own — excluded
          { id: 's2', userId: 'me', amountCents: 100, isPaid: true },
          { id: 's3', userId: 'ben', amountCents: 100, isPaid: false },
        ],
      },
    ]);

    expect(progress).toEqual({ settled: 1, total: 2 });
  });

  it('reports zero-of-zero for no expenses, which hides the bar', () => {
    expect(settledShareProgress([])).toEqual({ settled: 0, total: 0 });
  });
});

describe('isFullySettled', () => {
  const base = {
    description: 'Dinner',
    paidBy: 'maya',
  };

  it('is settled once every non-payer share is paid, whatever the payer row says', () => {
    expect(
      isFullySettled({
        ...base,
        splits: [
          { id: 's1', userId: 'maya', amountCents: 100, isPaid: false },
          { id: 's2', userId: 'me', amountCents: 100, isPaid: true },
        ],
      }),
    ).toBeTrue();
  });

  it('is not settled while any non-payer share is unpaid', () => {
    expect(
      isFullySettled({
        ...base,
        splits: [{ id: 's2', userId: 'me', amountCents: 100, isPaid: false }],
      }),
    ).toBeFalse();
  });

  it('a payer-only expense is vacuously settled — no debt ever existed', () => {
    expect(
      isFullySettled({ ...base, splits: [{ id: 's1', userId: 'maya', amountCents: 100, isPaid: false }] }),
    ).toBeTrue();
  });
});
