import { TestBed } from '@angular/core/testing';
import { ExpensesStore } from './expenses.store';
import { ExperienceContext } from './experience-context';
import { AuthService } from '../core/auth.service';
import { SupabaseService } from '../core/supabase.service';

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
