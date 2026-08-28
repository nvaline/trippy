import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { ExpensesTabComponent } from './expenses-tab.component';
import { ExpensesStore } from './expenses.store';
import { ExperienceContext } from '../shell/experience-context';
import { SettlePair } from './expense-math';
import { expensesStoreStub, receiptScanServiceStub } from '../../../testing/store-stubs';
import { ReceiptScanService } from '../../core/receipt-scan.service';

/**
 * The settle sections (design 3a): YOU OWE and OWED TO YOU, one card each,
 * one avatar and one action per row.
 *
 * `settleUpPairs`' arithmetic (grouping, direction, sort) is pinned in
 * expense-math.spec.ts; what these pin is the rendering contract on top of
 * it: rows name real people (F-228), the context line collapses to
 * "N expenses", Mark paid settles EVERY split behind the row, the departed
 * marker survives, a counterparty with no way to be paid gets a caption
 * rather than a dead Pay button (F-106) — and the Pay button's ROUTING,
 * which is new: one deep-linkable handle goes straight to the existing
 * handover confirm, several open one chooser sheet that IS the handover
 * statement, and Zelle-only goes straight to the reveal panel.
 */
describe('ExpensesTabComponent — settle sections (design 3a)', () => {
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

  function rows(section: 'You owe' | 'Owed to you'): HTMLElement[] {
    const list = host.querySelector(`ul[aria-label="${section}"]`);
    return list ? (Array.from(list.querySelectorAll(':scope > li')) as HTMLElement[]) : [];
  }

  const payButton = (row: HTMLElement) =>
    Array.from(row.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Pay') as HTMLButtonElement;
  const dialog = () => host.querySelector('[role="dialog"]');

  function pair(
    direction: 'iOwe' | 'owesMe',
    counterpartyId: string,
    totalCents: number,
    splitIds: string[],
    descriptions: string[],
  ): SettlePair {
    return { counterpartyId, direction, totalCents, splitIds, descriptions };
  }

  it('names the counterparty in full — a row that initials people says nothing (F-228)', async () => {
    await setup([pair('iOwe', ada.id, 6400, ['s1', 's3'], ['Dinner', 'Gas'])]);

    expect(rows('You owe').length).toBe(1);
    expect(rows('You owe')[0].textContent).toContain('Ada Lovelace');
    expect(rows('You owe')[0].textContent).toContain('$64.00');
  });

  it('files each direction under its own section, never mixed', async () => {
    await setup([
      pair('iOwe', ada.id, 6400, ['s1', 's3'], ['Dinner', 'Gas']),
      pair('owesMe', ben.id, 4000, ['s5'], ['Groceries']),
    ]);

    expect(rows('You owe').length).toBe(1);
    expect(rows('You owe')[0].textContent).toContain('Ada Lovelace');
    expect(rows('Owed to you').length).toBe(1);
    expect(rows('Owed to you')[0].textContent).toContain('Ben');
    // One action per row: Pay never appears on an owed-to-you row and
    // Mark paid never on a you-owe row.
    expect(payButton(rows('Owed to you')[0])).toBeUndefined();
    expect(rows('You owe')[0].textContent).not.toContain('Mark paid');
  });

  it('collapses an aggregated card\'s context to "N expenses", and a single one to its description', async () => {
    await setup([
      pair('iOwe', ada.id, 6400, ['s1', 's3'], ['Dinner', 'Gas']),
      pair('owesMe', ben.id, 4000, ['s5'], ['Groceries & firewood']),
    ]);

    expect(rows('You owe')[0].textContent).toContain('2 expenses');
    expect(rows('Owed to you')[0].textContent).toContain('Groceries & firewood');
  });

  it('renders an owes-me row with Mark paid, which settles EVERY split behind it', async () => {
    await setup([pair('owesMe', ben.id, 4000, ['s5', 's6'], ['Groceries', 'Firewood'])]);

    const card = rows('Owed to you')[0];
    expect(card.textContent).toContain('Ben');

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

    const marking = Array.from(rows('Owed to you')[0].querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Marking…',
    ) as HTMLButtonElement;
    expect(marking).toBeDefined();
    expect(marking.disabled).toBeTrue();
  });

  it('opens ONE chooser for a multi-handle counterparty, and it IS the handover statement', async () => {
    // Ada has Venmo + Cash App, so Pay opens the chooser sheet — which carries
    // the handover copy itself, so picking a provider opens the app directly.
    // It never becomes chooser-then-confirm.
    const opened: string[] = [];
    spyOn(window, 'open').and.callFake(((url: string) => {
      opened.push(url);
      return null;
    }) as typeof window.open);

    await setup([pair('iOwe', ada.id, 6400, ['s1', 's3'], ['Dinner', 'Gas'])]);
    payButton(rows('You owe')[0]).click();
    fixture.detectChanges();

    expect(dialog()).not.toBeNull();
    expect(dialog()!.textContent).toContain('Pay Ada Lovelace · $64.00');
    expect(dialog()!.textContent).toContain("separate services trippy doesn't run");
    expect(opened).toEqual([]);

    const venmo = Array.from(dialog()!.querySelectorAll('button')).find((b) =>
      b.textContent!.includes('Venmo'),
    ) as HTMLButtonElement;
    venmo.click();
    fixture.detectChanges();

    // 6400 cents ride the deep link — one transaction for the whole pair.
    expect(opened.length).toBe(1);
    expect(opened[0]).toContain('64.00');
    expect(dialog()).withContext('the chooser closed with the handover').toBeNull();
  });

  it('goes straight to the existing handover confirm when there is exactly one handle', async () => {
    await setup([pair('iOwe', ben.id, 4000, ['s5'], ['Groceries'])]);
    payButton(rows('You owe')[0]).click();
    fixture.detectChanges();

    // Ben has only Venmo: no chooser step — the same two taps as before.
    expect(dialog()!.textContent).toContain('Leaving trippy for Venmo');
  });

  it('cancelling the chooser opens nothing and keeps the debt untouched', async () => {
    const opened: string[] = [];
    spyOn(window, 'open').and.callFake(((url: string) => {
      opened.push(url);
      return null;
    }) as typeof window.open);

    await setup([pair('iOwe', ada.id, 6400, ['s1', 's3'], ['Dinner', 'Gas'])]);
    payButton(rows('You owe')[0]).click();
    fixture.detectChanges();

    const cancel = Array.from(dialog()!.querySelectorAll('button')).find(
      (b) => b.textContent!.trim() === 'Cancel',
    ) as HTMLButtonElement;
    cancel.click();
    fixture.detectChanges();

    expect(dialog()).toBeNull();
    expect(opened).toEqual([]);
    expect(markedBatches).toEqual([]);
  });

  it('shows a caption instead of a dead Pay button once the lookup answers with nothing', async () => {
    await setup([pair('iOwe', ada.id, 6400, ['s1'], ['Dinner'])], {
      handles: { [ada.id]: { venmo: null, cashapp: null, paypal: null, zelle: null } },
    });

    expect(payButton(rows('You owe')[0])).toBeUndefined();
    expect(rows('You owe')[0].textContent).toContain('No payment handles');
  });

  it('keeps the departed marker beside a counterparty who left', async () => {
    await setup([pair('owesMe', ben.id, 4000, ['s5'], ['Groceries'])], { departed: [ben.id] });

    expect(rows('Owed to you')[0].textContent).toContain('(no longer a member)');
  });

  it('renders neither section when nothing is outstanding', async () => {
    await setup([]);

    expect(host.querySelector('ul[aria-label="You owe"]')).toBeNull();
    expect(host.querySelector('ul[aria-label="Owed to you"]')).toBeNull();
  });
});
