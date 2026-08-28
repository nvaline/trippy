import { TestBed } from '@angular/core/testing';
import { ExpensesStore } from './expenses.store';
import { ExperienceContext } from '../shell/experience-context';
import { AuthService } from '../../core/auth.service';
import { SupabaseService } from '../../core/supabase.service';

/**
 * The REAL store's derived signals, fed by a stubbed fetch (design 1f).
 *
 * The pure functions behind them are pinned in expense-math.spec.ts and every
 * component suite stubs these computeds — which leaves the two lines of glue
 * per computed (the row reshaping, and which way each filter points) covered
 * by nothing. Found by a mutation run, not reasoning: inverting
 * `activeExpenses`' predicate turned zero specs red. This file is that
 * missing seam.
 */
describe('ExpensesStore — derived signals over real rows', () => {
  const settle = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };

  /** Raw PostgREST-shaped rows: amounts as strings, snake_case columns. */
  const rows = [
    {
      id: 'x1',
      description: 'Dinner',
      amount: '40.00',
      expense_date: '2026-08-10',
      paid_by: 'ada',
      split_method: 'even',
      expense_splits: [
        { id: 's1', user_id: 'me', share_amount: '20.00', is_paid: false },
        { id: 's2', user_id: 'ada', share_amount: '20.00', is_paid: false },
      ],
    },
    {
      id: 'x2',
      description: 'Gas',
      amount: '12.00',
      expense_date: '2026-08-09',
      paid_by: 'ada',
      split_method: 'even',
      expense_splits: [{ id: 's3', user_id: 'me', share_amount: '12.00', is_paid: false }],
    },
    {
      id: 'x3',
      description: 'Firewood',
      amount: '15.00',
      expense_date: '2026-08-08',
      paid_by: 'me',
      split_method: 'even',
      expense_splits: [{ id: 's4', user_id: 'ben', share_amount: '15.00', is_paid: true }],
    },
  ];

  let store: ExpensesStore;

  beforeEach(async () => {
    const query: Record<string, unknown> = {};
    Object.assign(query, {
      select: () => query,
      eq: () => query,
      order: () => query,
      then: (resolve: (v: unknown) => unknown) => resolve({ data: rows, error: null }),
    });

    TestBed.configureTestingModule({
      providers: [
        ExpensesStore,
        { provide: SupabaseService, useValue: { client: { from: () => query } } },
        { provide: AuthService, useValue: { userId: () => 'me' } },
        {
          provide: ExperienceContext,
          useValue: {
            experience: { id: 'e1', name: 'Kyoto', members: [] },
            resolveAuthor: (id: string) => ({
              id,
              displayName: id,
              initials: '??',
              color: 'bg-gray-400',
              role: 'member' as const,
            }),
          },
        },
      ],
    });

    store = TestBed.inject(ExpensesStore);
    await settle();
  });

  it('aggregates what I owe per counterparty, from raw fetched rows', () => {
    expect(store.settlePairs()).toEqual([
      {
        counterpartyId: 'ada',
        direction: 'iOwe',
        totalCents: 3200,
        splitIds: ['s1', 's3'],
        descriptions: ['Dinner', 'Gas'],
      },
    ]);
  });

  it('splits the lists the History toggle renders: unsettled stay active, fully settled file away', () => {
    expect(store.activeExpenses().map((e) => e.id)).toEqual(['x1', 'x2']);
    expect(store.settledExpenses().map((e) => e.id)).toEqual(['x3']);
  });

  it('counts progress over non-payer shares and totals the trip spend', () => {
    // s2 is the payer's own share — excluded; s1, s3 unsettled; s4 settled.
    expect(store.settledProgress()).toEqual({ settled: 1, total: 3 });
    expect(store.tripTotalCents()).toBe(6700);
  });
});

/**
 * When a load is LOUD (skeletons) versus QUIET (rows stay on screen).
 *
 * `loading` means "fetching with nothing trustworthy to show", not
 * "fetching": the template unmounts the headline, both settle sections and
 * the whole expense list while it is true, so flipping it on every re-read
 * made the tab blink into skeletons on tab entry, after every mutation, and —
 * where a user finally noticed — during the F-290 pre-confirm check, mid
 * delete gesture. Every component suite stubs `loading`, so only a real store
 * over a deferred fetch can hold this contract.
 */
describe('ExpensesStore — loud first load, quiet re-reads', () => {
  const settle = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };

  const oneRow = [
    {
      id: 'x1',
      description: 'Dinner',
      amount: '40.00',
      expense_date: '2026-08-10',
      paid_by: 'ada',
      split_method: 'even',
      expense_splits: [{ id: 's1', user_id: 'me', share_amount: '40.00', is_paid: false }],
    },
  ];

  let store: ExpensesStore;
  let pending: ((value: unknown) => void)[];

  /** Answers the OLDEST in-flight fetch, the way the network would. */
  async function respond(response: { data: unknown; error: unknown }): Promise<void> {
    pending.shift()!(response);
    await settle();
  }

  beforeEach(() => {
    pending = [];
    const query: Record<string, unknown> = {};
    Object.assign(query, {
      select: () => query,
      eq: () => query,
      order: () => query,
      then: (resolve: (value: unknown) => unknown) => {
        pending.push(resolve as (value: unknown) => void);
      },
    });

    TestBed.configureTestingModule({
      providers: [
        ExpensesStore,
        { provide: SupabaseService, useValue: { client: { from: () => query } } },
        { provide: AuthService, useValue: { userId: () => 'me' } },
        {
          provide: ExperienceContext,
          useValue: { experience: { id: 'e1', name: 'Kyoto', members: [] } },
        },
      ],
    });

    // Construction fires the first load; it is now in flight, unanswered.
    store = TestBed.inject(ExpensesStore);
  });

  it('is loud while the FIRST load is in flight — the store holds nothing yet (F-229)', async () => {
    expect(store.loading()).toBeTrue();
    expect(store.expenses()).toEqual([]);

    await respond({ data: oneRow, error: null });

    expect(store.loading()).toBeFalse();
    expect(store.expenses().length).toBe(1);
  });

  it('re-reads QUIETLY once rows are on screen, and swaps them in one pass', async () => {
    await respond({ data: oneRow, error: null });

    void store.load();
    // In flight: the rows the user was looking at are still there, and the
    // template's loading branches never mount.
    expect(store.loading()).withContext('a re-read must not unmount the tab').toBeFalse();
    expect(store.expenses().length).toBe(1);

    await respond({ data: [], error: null });
    expect(store.expenses().length).toBe(0);
  });

  it('goes loud again after a FAILED load — stale rows must not stand in for "unavailable" (F-218)', async () => {
    await respond({ data: oneRow, error: null });

    void store.load();
    await respond({ data: null, error: { message: 'down' } });
    expect(store.loadFailed()).toBeTrue();

    // The retry: "Balances unavailable" may become "Loading…", never the
    // stale numbers themselves.
    void store.load();
    expect(store.loading()).toBeTrue();

    await respond({ data: oneRow, error: null });
    expect(store.loading()).toBeFalse();
    expect(store.loadFailed()).toBeFalse();
  });

  it('a trip with genuinely no expenses still re-reads quietly', async () => {
    await respond({ data: [], error: null });

    void store.load();
    // Gated on "ever loaded", not on rows existing — otherwise every tab
    // entry on an empty trip flashes "Loading balances…" over "Nothing to
    // split yet".
    expect(store.loading()).toBeFalse();
    await respond({ data: [], error: null });
  });
});
