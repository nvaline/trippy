import { ComponentFixture, TestBed } from '@angular/core/testing';
import { computed, signal } from '@angular/core';
import { ExpensesTabComponent } from './expenses-tab.component';
import { ExpensesStore, MemberBalance } from '../expenses.store';
import { ExperienceContext } from '../experience-context';
import { expensesStoreStub, receiptScanServiceStub } from '../../../testing/store-stubs';
import { ReceiptScanService } from '../../core/receipt-scan.service';

/**
 * The balance card must not render a failed fetch as a fact (F-218).
 *
 * On a first-load failure `expenses()` is empty, so `myBalanceCents()` is 0 —
 * indistinguishable from everyone genuinely being settled up. On a refresh
 * failure the signals keep their previous contents, so the card would show a
 * stale balance with nothing marking it stale. Both must yield "Balances
 * unavailable", never "Everyone's settled up" or a number.
 */
describe('ExpensesTabComponent — balance card under load failure', () => {
  let fixture: ComponentFixture<ExpensesTabComponent>;
  let loadFailed: ReturnType<typeof signal<boolean>>;
  let loading: ReturnType<typeof signal<boolean>>;
  let myBalanceCents: ReturnType<typeof signal<number>>;
  let balances: ReturnType<typeof signal<MemberBalance[]>>;
  let load: jasmine.Spy;

  const member = { id: 'u2', displayName: 'Ada Lovelace', initials: 'AB', color: 'bg-indigo-500', role: 'member' as const };

  /**
   * One expense, fully paid. The balance card's "settled up" branch needs an
   * expense to exist before the phrase means anything (F-100), so every fixture
   * carries this unless a spec opts out with `hasExpenses: false`.
   */
  const settledExpense = {
    id: 'x1',
    description: 'Dinner',
    amountCents: 4000,
    date: '2026-08-10',
    paidById: member.id,
    splitMethod: 'even' as const,
    splits: [{ id: 's1', memberId: member.id, amountCents: 4000, isPaid: true }],
  };

  async function setup(options: {
    loadFailed: boolean;
    loading?: boolean;
    balanceCents?: number;
    /** Whether any expense exists at all — settled-up is a *result*, and needs one (F-100). */
    hasExpenses?: boolean;
  }): Promise<void> {
    loadFailed = signal(options.loadFailed);
    loading = signal(options.loading ?? false);
    load = jasmine.createSpy('load').and.resolveTo(undefined);
    myBalanceCents = signal(options.balanceCents ?? 0);
    balances = signal<MemberBalance[]>(
      options.balanceCents
        ? [
            { member: { id: 'me', displayName: 'Me', initials: 'ME', color: 'bg-rose-500', role: 'member' as const }, cents: options.balanceCents },
            { member, cents: -options.balanceCents },
          ]
        : [],
    );

    await TestBed.configureTestingModule({
      imports: [ExpensesTabComponent],
      providers: [
        { provide: ReceiptScanService, useValue: receiptScanServiceStub() },
        {
          provide: ExpensesStore,
          useValue: expensesStoreStub({
            expenses: signal(options.hasExpenses === false ? [] : [settledExpense]),
            load,
            loading,
            loadFailed,
            myBalanceCents: myBalanceCents.asReadonly(),
            balances: balances.asReadonly(),
            // The list renders from this now — zero balances are filtered out
            // upstream. Mirrors the store rather than reusing `balances`, so a
            // fixture carrying a settled member would exercise the filter.
            outstandingBalances: computed(() => balances().filter((b) => b.cents !== 0)),
          }),
        },
        {
          provide: ExperienceContext,
          useValue: {
            experienceId: 'e1',
            experience: { id: 'e1', name: 'Kyoto', members: [] },
            isMe: (m: { id: string }) => m.id === 'me',
            isDeparted: () => false,
            // The roster here is deliberately empty, so this exercises the
            // placeholder branch the real resolver takes for an unknown id.
            resolveAuthor: (id: string) =>
              id === member.id
                ? member
                : { id, displayName: 'Unknown user', initials: '?', color: 'bg-gray-400', role: 'member' as const },
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ExpensesTabComponent);
    fixture.detectChanges();
  }

  const text = () => fixture.nativeElement.textContent as string;

  /** The per-member balance rows, scoped so assertions cannot match the expense list. */
  function balanceRows(): HTMLElement[] {
    const list = fixture.nativeElement.querySelector('ul[aria-label="Outstanding balances"]') as HTMLUListElement | null;
    return list ? Array.from(list.querySelectorAll('li')) : [];
  }

  it('renders the balance normally when the load succeeded', async () => {
    await setup({ loadFailed: false, balanceCents: 2500 });
    expect(text()).toContain("You're owed");
    expect(text()).not.toContain('Balances unavailable');
  });

  it('says settled up only when a successful load says so', async () => {
    // With an expense on file and a zero balance, "settled up" is a real
    // result. The fixture carries one deliberately: with none, the card
    // correctly says something else — see the next spec.
    await setup({ loadFailed: false });
    expect(text()).toContain("Everyone's settled up");
  });

  it('does not claim settled up before there is anything to settle', async () => {
    // F-100: the card announced "Everyone's settled up" directly above "No
    // expenses yet", each denying the other. Settled-up is a result, and a
    // group that has spent nothing has not reached it.
    await setup({ loadFailed: false, hasExpenses: false });
    expect(text()).not.toContain("Everyone's settled up");
    expect(text()).toContain('Nothing to split yet');
  });

  it('never claims settled up on a failed first load', async () => {
    await setup({ loadFailed: true });
    expect(text()).toContain('Balances unavailable');
    expect(text()).not.toContain("Everyone's settled up");
    expect(text()).toContain("Couldn't load the expenses");
  });

  it('marks a stale balance unavailable on a failed refresh, and hides the per-member list', async () => {
    // Refresh failure: the store keeps its previous contents, so the computed
    // balance is non-zero — but the number is stale and must not be shown.
    await setup({ loadFailed: true, balanceCents: 2500 });
    expect(text()).toContain('Balances unavailable');
    expect(text()).not.toContain("You're owed");
    expect(text()).not.toContain('AB');
  });

  it('recovers when a later refresh succeeds', async () => {
    await setup({ loadFailed: true, balanceCents: 2500 });
    loadFailed.set(false);
    fixture.detectChanges();
    expect(text()).toContain("You're owed");
    expect(text()).not.toContain('Balances unavailable');
  });

  // F-229: myBalanceCents() reads 0 while the fetch is in flight too, so the
  // card claimed everyone was settled up above a list saying "Loading expenses…".
  it('never claims settled up while the fetch is still in flight', async () => {
    await setup({ loadFailed: false, loading: true });
    expect(text()).toContain('Loading balances…');
    expect(text()).not.toContain("Everyone's settled up");
  });

  it('hides the per-member list while loading', async () => {
    // This used to assert the absence of the word "settled", which the list no
    // longer renders at all — a proxy that could never fail again. The list's
    // own absence is the property, so it is asserted directly.
    await setup({ loadFailed: false, loading: true, balanceCents: 2500 });
    expect(text()).toContain('Loading balances…');
    expect(balanceRows().length).toBe(0);
  });

  // F-228: the per-member balance row rendered `.initials` in the slot where a
  // name belongs, so two members called "Dev 4" and "Dev 5" both read "DE" —
  // on the surface that says who owes money.
  it('names the other member in the balance list rather than initialling them', async () => {
    // Scoped to the list. "Ada Lovelace" also appears in the expense below it,
    // so an unscoped assertion passed whether or not the balance row named
    // anyone — which is what it was written to catch.
    await setup({ loadFailed: false, balanceCents: 2500 });
    expect(balanceRows().map((row) => row.textContent)).toContain(jasmine.stringContaining('Ada Lovelace'));
  });

  it('shows the balance once loading finishes', async () => {
    await setup({ loadFailed: false, loading: true, balanceCents: 2500 });
    loading.set(false);
    fixture.detectChanges();
    expect(text()).toContain("You're owed");
    expect(text()).not.toContain('Loading balances…');
  });

  // The F-106 fold: the dashboard's equivalent failure has always offered a
  // retry, while this one told the user to reload the browser themselves.
  it('offers a retry on failure rather than asking for a page reload', async () => {
    await setup({ loadFailed: true });
    expect(text()).not.toContain('reload the page');

    const retry = Array.from(fixture.nativeElement.querySelectorAll('button')).find(
      (b) => (b as HTMLButtonElement).textContent?.trim() === 'Try again',
    ) as HTMLButtonElement | undefined;
    expect(retry).toBeDefined();

    retry!.click();
    await fixture.whenStable();
    expect(load).toHaveBeenCalled();
  });
});
