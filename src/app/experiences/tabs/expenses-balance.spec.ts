import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ExpensesTabComponent } from './expenses-tab.component';
import { ExpensesStore } from '../expenses.store';
import { ExperienceContext } from '../experience-context';
import { SettlePair } from '../expense-math';
import { expensesStoreStub, receiptScanServiceStub } from '../../../testing/store-stubs';
import { ReceiptScanService } from '../../core/receipt-scan.service';

/**
 * The balance headline must not render a failed fetch as a fact (F-218), and
 * must not claim anything while the fetch is in flight (F-229).
 *
 * On a first-load failure `expenses()` is empty, so `myBalanceCents()` is 0 —
 * indistinguishable from everyone genuinely being settled up. On a refresh
 * failure the signals keep their previous contents, so the headline would show
 * a stale number with nothing marking it stale. Both must yield "Balances
 * unavailable", never "Everyone's settled up" or an amount.
 *
 * Since design 1f the headline is the huge signed amount plus a direction
 * sub-line and the group progress bar; those get their wording pinned here too,
 * because the sub-line is the sentence a user acts on.
 */
describe('ExpensesTabComponent — balance headline (design 1f)', () => {
  let fixture: ComponentFixture<ExpensesTabComponent>;
  let loadFailed: ReturnType<typeof signal<boolean>>;
  let loading: ReturnType<typeof signal<boolean>>;

  const me = { id: 'me', displayName: 'Me', initials: 'ME', color: 'bg-rose-500', role: 'member' as const };
  const ada = { id: 'u2', displayName: 'Ada Lovelace', initials: 'AB', color: 'bg-indigo-500', role: 'member' as const };

  /**
   * One expense, fully paid. The headline's "settled up" branch needs an
   * expense to exist before the phrase means anything (F-100), so every fixture
   * carries this unless a spec opts out with `hasExpenses: false`.
   */
  const settledExpense = {
    id: 'x1',
    description: 'Dinner',
    amountCents: 4000,
    date: '2026-08-10',
    paidById: ada.id,
    splitMethod: 'even' as const,
    splits: [{ id: 's1', memberId: ada.id, amountCents: 4000, isPaid: true }],
  };

  async function setup(options: {
    loadFailed: boolean;
    loading?: boolean;
    balanceCents?: number;
    /** Whether any expense exists at all — settled-up is a *result*, and needs one (F-100). */
    hasExpenses?: boolean;
    pairs?: SettlePair[];
    progress?: { settled: number; total: number };
  }): Promise<void> {
    loadFailed = signal(options.loadFailed);
    loading = signal(options.loading ?? false);

    await TestBed.configureTestingModule({
      imports: [ExpensesTabComponent],
      providers: [
        { provide: ReceiptScanService, useValue: receiptScanServiceStub() },
        {
          provide: ExpensesStore,
          useValue: expensesStoreStub({
            expenses: signal(options.hasExpenses === false ? [] : [settledExpense]),
            load: () => Promise.resolve(),
            loading,
            loadFailed,
            myBalanceCents: signal(options.balanceCents ?? 0),
            settlePairs: signal(options.pairs ?? []),
            settledProgress: signal(options.progress ?? { settled: 0, total: 0 }),
          }),
        },
        {
          provide: ExperienceContext,
          useValue: {
            experienceId: 'e1',
            experience: { id: 'e1', name: 'Kyoto', members: [me, ada] },
            isMe: (m: { id: string }) => m.id === 'me',
            isDeparted: () => false,
            me: () => me,
            resolveAuthor: (id: string) =>
              [me, ada].find((m) => m.id === id) ?? {
                id,
                displayName: 'Unknown user',
                initials: '?',
                color: 'bg-gray-400',
                role: 'member' as const,
              },
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ExpensesTabComponent);
    fixture.detectChanges();
  }

  const text = () => fixture.nativeElement.textContent as string;

  function pair(direction: 'iOwe' | 'owesMe', counterpartyId: string, totalCents: number): SettlePair {
    return { counterpartyId, direction, totalCents, splitIds: ['s-' + counterpartyId], descriptions: ['Dinner'] };
  }

  it('renders a positive balance signed, with the owed-to-you sub-line', async () => {
    await setup({ loadFailed: false, balanceCents: 2500, pairs: [pair('owesMe', 'u2', 2500)] });
    expect(text()).toContain('+$25.00');
    expect(text()).toContain('1 person owes you');
    expect(text()).not.toContain('Balances unavailable');
  });

  it('renders a negative balance signed, pointing at the cards below', async () => {
    await setup({ loadFailed: false, balanceCents: -2500, pairs: [pair('iOwe', 'u2', 2500)] });
    expect(text()).toContain('−$25.00');
    expect(text()).toContain('You owe 1 person · pay below to settle');
  });

  it('says both directions when traffic runs both ways, even at a net of zero', async () => {
    // Net zero with debts outstanding is NOT settled up — the sub-line is what
    // stops the $0.00 reading as "done".
    await setup({
      loadFailed: false,
      balanceCents: 0,
      pairs: [pair('iOwe', 'u2', 2000), pair('owesMe', 'u3', 2000)],
    });
    expect(text()).toContain('$0.00');
    expect(text()).toContain('You owe 1 person');
    expect(text()).toContain('1 person owes you');
    expect(text()).not.toContain("Everyone's settled up");
  });

  it('says settled up only when a successful load says so', async () => {
    // With an expense on file, a zero balance and no outstanding pairs,
    // "settled up" is a real result.
    await setup({ loadFailed: false });
    expect(text()).toContain("Everyone's settled up");
  });

  it('does not claim settled up before there is anything to settle', async () => {
    // F-100: settled-up is a result, and a group that has spent nothing has
    // not reached it.
    await setup({ loadFailed: false, hasExpenses: false });
    expect(text()).not.toContain("Everyone's settled up");
    expect(text()).toContain('Nothing to split yet');
  });

  it('shows the group progress bar with its shares caption', async () => {
    await setup({ loadFailed: false, progress: { settled: 6, total: 10 } });
    expect(text()).toContain('6 of 10 shares settled');
    const bar = fixture.nativeElement.querySelector('[role="progressbar"]') as HTMLElement;
    expect(bar).not.toBeNull();
    expect(bar.getAttribute('aria-valuenow')).toBe('6');
    expect(bar.getAttribute('aria-valuemax')).toBe('10');
    // The fill is 60% wide — the one visual property that carries the number.
    expect((bar.firstElementChild as HTMLElement).style.width).toBe('60%');
  });

  it('hides the progress bar when there are no shares to settle', async () => {
    await setup({ loadFailed: false, progress: { settled: 0, total: 0 } });
    expect(fixture.nativeElement.querySelector('[role="progressbar"]')).toBeNull();
  });

  it('never claims settled up on a failed first load', async () => {
    await setup({ loadFailed: true });
    expect(text()).toContain('Balances unavailable');
    expect(text()).not.toContain("Everyone's settled up");
    expect(text()).toContain("Couldn't load the expenses");
  });

  it('marks a stale balance unavailable on a failed refresh', async () => {
    // Refresh failure: the store keeps its previous contents, so the computed
    // balance is non-zero — but the number is stale and must not be shown.
    await setup({ loadFailed: true, balanceCents: 2500, pairs: [pair('owesMe', 'u2', 2500)] });
    expect(text()).toContain('Balances unavailable');
    expect(text()).not.toContain('+$25.00');
    expect(text()).not.toContain('owes you');
  });

  it('recovers when a later refresh succeeds', async () => {
    await setup({ loadFailed: true, balanceCents: 2500, pairs: [pair('owesMe', 'u2', 2500)] });
    loadFailed.set(false);
    fixture.detectChanges();
    expect(text()).toContain('+$25.00');
    expect(text()).not.toContain('Balances unavailable');
  });

  // F-229: myBalanceCents() reads 0 while the fetch is in flight too, so the
  // headline would claim everyone was settled up above "Loading expenses…".
  it('never claims settled up while the fetch is still in flight', async () => {
    await setup({ loadFailed: false, loading: true });
    expect(text()).toContain('Loading balances…');
    expect(text()).not.toContain("Everyone's settled up");
  });

  it('shows the balance once loading finishes', async () => {
    await setup({ loadFailed: false, loading: true, balanceCents: 2500, pairs: [pair('owesMe', 'u2', 2500)] });
    loading.set(false);
    fixture.detectChanges();
    expect(text()).toContain('+$25.00');
    expect(text()).not.toContain('Loading balances…');
  });

  // The F-106 fold: the dashboard's equivalent failure has always offered a
  // retry, while this one told the user to reload the browser themselves.
  it('offers a retry on failure rather than asking for a page reload', async () => {
    await setup({ loadFailed: true });
    expect(text()).not.toContain('reload the page');
    const retry = Array.from(fixture.nativeElement.querySelectorAll('button')).find(
      (b) => (b as HTMLButtonElement).textContent!.trim() === 'Try again',
    );
    expect(retry).toBeDefined();
  });

  it('shows the trip total and the History pill only once expenses exist and loaded', async () => {
    await setup({ loadFailed: false, hasExpenses: false });
    expect(text()).not.toContain('History');

    // With an expense, the slim top row carries the trip's total spend.
    await TestBed.resetTestingModule();
    await setup({ loadFailed: false });
    expect(text()).toContain('History');
  });
});
