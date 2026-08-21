import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { ExpensesTabComponent } from './expenses-tab.component';
import { ExpensesStore } from '../expenses.store';
import { ExperienceContext } from '../experience-context';
import { SettlePair } from '../expense-math';
import { expensesStoreStub, receiptScanServiceStub } from '../../../testing/store-stubs';
import { ReceiptScanService } from '../../core/receipt-scan.service';

/**
 * The who-pays-whom cards (design 1f) — the surface that replaced the
 * per-member net-balance list.
 *
 * `settleUpPairs`' arithmetic (grouping, direction, sort) is pinned in
 * expense-math.spec.ts; what these pin is the rendering contract on top of
 * it: the card names real people (F-228's invariant, moved here from the old
 * balance list), the context line collapses to "N expenses", Mark paid on an
 * aggregated card settles EVERY split behind it, the departed marker
 * survives, and a counterparty with no handles gets the existing caption
 * rather than a dead button row.
 */
describe('ExpensesTabComponent — who-pays-whom cards', () => {
  let fixture: ComponentFixture<ExpensesTabComponent>;
  let host: HTMLElement;
  let markedBatches: string[][];
  let settling: ReturnType<typeof signal<ReadonlySet<string>>>;

  const me = { id: 'me', displayName: 'Me', initials: 'ME', color: 'bg-rose-500', role: 'member' as const };
  const ada = { id: 'u2', displayName: 'Ada Lovelace', initials: 'AL', color: 'bg-indigo-500', role: 'member' as const };
  const ben = { id: 'u3', displayName: 'Ben', initials: 'BE', color: 'bg-teal-700', role: 'member' as const };

  const anExpense = {
    id: 'x1',
    description: 'Dinner',
    amountCents: 4000,
    date: '2026-08-10',
    paidById: ada.id,
    splitMethod: 'even' as const,
    splits: [{ id: 's1', memberId: me.id, amountCents: 4000, isPaid: false }],
  };

  async function setup(
    pairs: SettlePair[],
    options: { departed?: string[]; handles?: Record<string, unknown> } = {},
  ): Promise<void> {
    markedBatches = [];
    settling = signal<ReadonlySet<string>>(new Set());

    await TestBed.configureTestingModule({
      imports: [ExpensesTabComponent],
      providers: [
        { provide: ReceiptScanService, useValue: receiptScanServiceStub() },
        provideRouter([]),
        {
          provide: ExpensesStore,
          useValue: expensesStoreStub({
            expenses: signal([anExpense]),
            settlePairs: signal(pairs),
            settling,
            myUserId: signal('me'),
            handles: signal(
              (options.handles ?? {
                [ada.id]: { venmo: 'ada-pays', cashapp: 'ada$', paypal: null, zelle: null },
                [ben.id]: { venmo: 'ben-pays', cashapp: null, paypal: null, zelle: null },
              }) as Record<string, { venmo: string | null; cashapp: string | null; paypal: string | null; zelle: string | null }>,
            ),
            markSplitsPaid: (ids: readonly string[]) => {
              markedBatches.push([...ids]);
              return Promise.resolve();
            },
          }),
        },
        {
          provide: ExperienceContext,
          useValue: {
            experienceId: 'e1',
            experience: { id: 'e1', name: 'Kyoto', members: [me, ada, ben] },
            isMe: (m: { id: string }) => m.id === 'me',
            isDeparted: (id: string) => (options.departed ?? []).includes(id),
            me: () => me,
            resolveAuthor: (id: string) =>
              [me, ada, ben].find((m) => m.id === id) ?? {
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
    await fixture.whenStable();
    fixture.detectChanges();
    host = fixture.nativeElement as HTMLElement;
  }

  function cards(): HTMLElement[] {
    const list = host.querySelector('ul[aria-label="Settle up"]');
    return list ? (Array.from(list.querySelectorAll(':scope > li')) as HTMLElement[]) : [];
  }

  function pair(
    direction: 'iOwe' | 'owesMe',
    counterpartyId: string,
    totalCents: number,
    splitIds: string[],
    descriptions: string[],
  ): SettlePair {
    return { counterpartyId, direction, totalCents, splitIds, descriptions };
  }

  it('names the counterparty in full — a card that initials people says nothing (F-228)', async () => {
    await setup([pair('iOwe', ada.id, 6400, ['s1', 's3'], ['Dinner', 'Gas'])]);

    expect(cards().length).toBe(1);
    expect(cards()[0].textContent).toContain('You pay Ada Lovelace');
    expect(cards()[0].textContent).toContain('$64.00');
  });

  it('collapses an aggregated card\'s context to "N expenses", and a single one to its description', async () => {
    await setup([
      pair('iOwe', ada.id, 6400, ['s1', 's3'], ['Dinner', 'Gas']),
      pair('owesMe', ben.id, 4000, ['s5'], ['Groceries & firewood']),
    ]);

    expect(cards()[0].textContent).toContain('2 expenses');
    expect(cards()[1].textContent).toContain('Groceries & firewood');
  });

  it('renders an owes-me card with Mark paid, which settles EVERY split behind it', async () => {
    await setup([pair('owesMe', ben.id, 4000, ['s5', 's6'], ['Groceries', 'Firewood'])]);

    const card = cards()[0];
    expect(card.textContent).toContain('Ben owes you');

    const markPaid = Array.from(card.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Mark paid',
    ) as HTMLButtonElement;
    markPaid.click();
    await fixture.whenStable();

    expect(markedBatches).toEqual([['s5', 's6']]);
  });

  it('disables Mark paid while any split behind the card is settling', async () => {
    await setup([pair('owesMe', ben.id, 4000, ['s5', 's6'], ['Groceries'])]);
    settling.set(new Set(['s6']));
    fixture.detectChanges();

    const marking = Array.from(cards()[0].querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Marking…',
    ) as HTMLButtonElement;
    expect(marking).toBeDefined();
    expect(marking.disabled).toBeTrue();
  });

  it('offers the pay links on an I-owe card with the SUMMED amount', async () => {
    await setup([pair('iOwe', ada.id, 6400, ['s1', 's3'], ['Dinner', 'Gas'])]);

    const links = Array.from(cards()[0].querySelectorAll('a'));
    const venmo = links.find((a) => a.textContent?.includes('Venmo')) as HTMLAnchorElement;
    expect(venmo).toBeDefined();
    // 6400 cents ride the deep link — one transaction for the whole pair.
    expect(venmo.getAttribute('href')).toContain('64.00');
  });

  it('shows the no-handles caption instead of buttons once the lookup has answered', async () => {
    await setup([pair('iOwe', ada.id, 6400, ['s1'], ['Dinner'])], {
      handles: { [ada.id]: { venmo: null, cashapp: null, paypal: null, zelle: null } },
    });

    expect(cards()[0].querySelectorAll('a').length).toBe(0);
    expect(cards()[0].textContent).toContain('No payment handles yet');
  });

  it('keeps the departed marker beside a counterparty who left', async () => {
    await setup([pair('owesMe', ben.id, 4000, ['s5'], ['Groceries'])], { departed: [ben.id] });

    expect(cards()[0].textContent).toContain('(no longer a member)');
  });

  it('renders no section at all when nothing is outstanding', async () => {
    await setup([]);

    expect(host.querySelector('ul[aria-label="Settle up"]')).toBeNull();
  });
});
