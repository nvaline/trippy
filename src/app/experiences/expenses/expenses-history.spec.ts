import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ExpensesTabComponent } from './expenses-tab.component';
import { Expense, ExpensesStore } from './expenses.store';
import { ExperienceContext } from '../shell/experience-context';
import { expensesStoreStub, receiptScanServiceStub } from '../../../testing/store-stubs';
import { ReceiptScanService } from '../../core/receipt-scan.service';

/**
 * The History toggle (design 1f): fully-settled expenses file out of "All
 * expenses" into a view the pill switches to. Which expenses count as settled
 * is `isFullySettled`'s job, pinned in expense-math.spec.ts; these pin the
 * toggle's rendering contract — both directions of the filter, the pill's
 * pressed state, and the three distinct empty sentences, because "no expenses
 * yet" and "everything here is settled" are opposite instructions to a user.
 */
describe('ExpensesTabComponent — the History toggle', () => {
  let fixture: ComponentFixture<ExpensesTabComponent>;
  let host: HTMLElement;

  const me = { id: 'me', displayName: 'Me', initials: 'ME', color: 'bg-rose-500', role: 'member' as const };
  const ada = { id: 'u2', displayName: 'Ada', initials: 'AD', color: 'bg-indigo-500', role: 'member' as const };

  function expense(id: string, description: string, isPaid: boolean): Expense {
    return {
      id,
      description,
      amountCents: 4000,
      date: '2026-08-10',
      paidById: me.id,
      splitMethod: 'even',
      splits: [{ id: `s-${id}`, memberId: ada.id, amountCents: 4000, isPaid }],
    };
  }

  const active = expense('x1', 'Lift tickets', false);
  const settled = expense('x2', 'Dinner at the lodge', true);

  async function setup(options: { active: Expense[]; settled: Expense[] }): Promise<void> {
    await TestBed.configureTestingModule({
      imports: [ExpensesTabComponent],
      providers: [
        { provide: ReceiptScanService, useValue: receiptScanServiceStub() },
        {
          provide: ExpensesStore,
          useValue: expensesStoreStub({
            expenses: signal([...options.active, ...options.settled]),
            activeExpenses: signal(options.active),
            settledExpenses: signal(options.settled),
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
            resolveAuthor: (id: string) => [me, ada].find((m) => m.id === id) ?? me,
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ExpensesTabComponent);
    fixture.detectChanges();
    host = fixture.nativeElement as HTMLElement;
  }

  const text = () => host.textContent as string;

  const pill = () =>
    Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'History') as HTMLButtonElement;

  function toggle(): void {
    pill().click();
    fixture.detectChanges();
  }

  it('shows only active expenses by default, labelled "All expenses"', async () => {
    await setup({ active: [active], settled: [settled] });

    expect(text()).toContain('All expenses');
    expect(text()).toContain('Lift tickets');
    expect(text()).not.toContain('Dinner at the lodge');
    expect(pill().getAttribute('aria-pressed')).toBe('false');
  });

  it('switches to the settled list, and back', async () => {
    await setup({ active: [active], settled: [settled] });

    toggle();
    expect(text()).toContain('Dinner at the lodge');
    expect(text()).not.toContain('Lift tickets');
    expect(text()).toContain('History');
    expect(pill().getAttribute('aria-pressed')).toBe('true');

    toggle();
    expect(text()).toContain('Lift tickets');
    expect(text()).not.toContain('Dinner at the lodge');
  });

  it('closes an expanded row when the view switches — the row it pointed at is gone', async () => {
    await setup({ active: [active], settled: [settled] });

    (host.querySelector('button[aria-expanded]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(host.querySelector('button[aria-expanded="true"]')).not.toBeNull();

    toggle();
    toggle();
    expect(host.querySelector('button[aria-expanded="true"]')).toBeNull();
  });

  it('says nothing is settled yet when History is empty', async () => {
    await setup({ active: [active], settled: [] });

    toggle();
    expect(text()).toContain('Nothing fully settled yet.');
  });

  it('points at History when everything is settled', async () => {
    await setup({ active: [], settled: [settled] });

    expect(text()).toContain('Everything here is settled — see History.');
  });

  it('keeps the first-expense empty state for a trip with no expenses at all', async () => {
    // No expenses means no History pill and the original sentence — "see
    // History" would point a brand-new group at an empty view.
    await setup({ active: [], settled: [] });

    expect(text()).toContain('No expenses yet');
    expect(pill()).toBeUndefined();
  });
});
