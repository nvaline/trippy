import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ExpensesTabComponent } from './expenses-tab.component';
import { ExpensesStore } from '../expenses.store';
import { ExperienceContext } from '../experience-context';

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
  let myBalanceCents: ReturnType<typeof signal<number>>;
  let balances: ReturnType<typeof signal<unknown[]>>;

  const member = { id: 'u2', initials: 'AB', color: 'bg-indigo-500' };

  async function setup(options: { loadFailed: boolean; balanceCents?: number }): Promise<void> {
    loadFailed = signal(options.loadFailed);
    myBalanceCents = signal(options.balanceCents ?? 0);
    balances = signal(
      options.balanceCents
        ? [
            { member: { id: 'me', initials: 'ME', color: 'bg-rose-500' }, cents: options.balanceCents },
            { member, cents: -options.balanceCents },
          ]
        : [],
    );

    await TestBed.configureTestingModule({
      imports: [ExpensesTabComponent],
      providers: [
        {
          provide: ExpensesStore,
          useValue: {
            expenses: signal([]),
            loading: signal(false),
            loadFailed: loadFailed.asReadonly(),
            error: signal(null),
            saving: signal(false),
            handles: signal({}),
            balances: balances.asReadonly(),
            myBalanceCents: myBalanceCents.asReadonly(),
            iOwe: signal([]),
            owedToMe: signal([]),
            settling: signal(new Set<string>()),
            deletingExpenseId: signal(null),
            refresh: jasmine.createSpy('refresh'),
            loadHandles: jasmine.createSpy('loadHandles').and.resolveTo(undefined),
          },
        },
        {
          provide: ExperienceContext,
          useValue: {
            experienceId: 'e1',
            experience: { id: 'e1', name: 'Kyoto', members: [] },
            isMe: (m: { id: string }) => m.id === 'me',
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ExpensesTabComponent);
    fixture.detectChanges();
  }

  const text = () => fixture.nativeElement.textContent as string;

  it('renders the balance normally when the load succeeded', async () => {
    await setup({ loadFailed: false, balanceCents: 2500 });
    expect(text()).toContain("You're owed");
    expect(text()).not.toContain('Balances unavailable');
  });

  it('says settled up only when a successful load says so', async () => {
    await setup({ loadFailed: false });
    expect(text()).toContain("Everyone's settled up");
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
});
