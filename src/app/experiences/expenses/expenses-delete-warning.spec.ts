import { WritableSignal, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ExpensesTabComponent } from './expenses-tab.component';
import { Expense, ExpensesStore } from './expenses.store';
import { ExperienceContext } from '../shell/experience-context';
import { ExperienceMember } from '../../dashboard/experience';
import { expensesStoreStub, receiptScanServiceStub } from '../../../testing/store-stubs';
import { ReceiptScanService } from '../../core/receipt-scan.service';

/**
 * What the delete confirm says when it is about to destroy a settled split
 * (F-220).
 *
 * `is_paid` on a split is the only record anywhere that a debt was repaid: the
 * debtor holds no copy, sees no history, and gets no notification. Splits
 * cascade with the expense, `ACCEPTED.md`'s delete-and-re-add entry accepts
 * that as the app's edit path — and its own Scope line refuses the *silent*
 * version, which is exactly what shipped: a confirm reading "Confirm delete"
 * whether the delete was erasing nothing or erasing the proof that someone
 * paid.
 *
 * These are rendering specs because the defect lived entirely in the template;
 * a class-only test passes against the broken markup. The harness follows
 * `expenses-balance.spec.ts`.
 */
describe('ExpensesTabComponent — deleting a settled expense warns first', () => {
  let fixture: ComponentFixture<ExpensesTabComponent>;
  let deleted: string[];
  let loads: number;
  let onLoad: (() => void) | undefined;
  let expenses: WritableSignal<Expense[]>;

  const me: ExperienceMember = { id: 'me', displayName: 'Me', initials: 'ME', color: 'bg-indigo-700', role: 'member' as const };
  const dana: ExperienceMember = { id: 'dana', displayName: 'Dana', initials: 'DA', color: 'bg-emerald-700', role: 'member' as const };
  const sam: ExperienceMember = { id: 'sam', displayName: 'Sam', initials: 'SA', color: 'bg-teal-700', role: 'member' as const };

  /** All paid by `me`, so the Delete affordance renders — it is payer-only. */
  function expense(id: string, description: string, splits: Expense['splits']): Expense {
    return {
      id,
      description,
      amountCents: splits.reduce((sum, split) => sum + split.amountCents, 0),
      date: '2026-08-05',
      paidById: me.id,
      splitMethod: 'even',
      splits,
    };
  }

  const oneSettled = expense('x1', 'Dinner at the lodge', [
    { id: 's1', memberId: me.id, amountCents: 2000, isPaid: false },
    { id: 's2', memberId: dana.id, amountCents: 2000, isPaid: true },
    { id: 's3', memberId: sam.id, amountCents: 2000, isPaid: false },
  ]);

  const twoSettled = expense('x2', 'Lift tickets', [
    { id: 's4', memberId: dana.id, amountCents: 1500, isPaid: true },
    { id: 's5', memberId: sam.id, amountCents: 2000, isPaid: true },
  ]);

  // The payer's own split being paid must NOT trigger the warning: nobody else
  // settled anything, and warning about your own share reads as nonsense.
  const onlyMineSettled = expense('x3', 'Groceries', [
    { id: 's6', memberId: me.id, amountCents: 1000, isPaid: true },
    { id: 's7', memberId: dana.id, amountCents: 1000, isPaid: false },
  ]);

  /** The expense card whose description matches, so queries stay per-card. */
  function card(description: string): HTMLElement {
    const cards = Array.from(fixture.nativeElement.querySelectorAll('.rounded-2xl')) as HTMLElement[];
    const match = cards.find((el) => el.textContent!.includes(description));
    if (!match) {
      throw new Error(`no card renders "${description}"`);
    }
    return match;
  }

  /** Design 1f: the split detail and Delete live one tap deeper, behind the row. */
  function expand(description: string): HTMLElement {
    const toggle = card(description).querySelector('button[aria-expanded]') as HTMLButtonElement;
    if (toggle.getAttribute('aria-expanded') !== 'true') {
      toggle.click();
      fixture.detectChanges();
    }
    return card(description);
  }

  function buttonIn(root: HTMLElement, label: string): HTMLButtonElement {
    const button = Array.from(root.querySelectorAll('button')).find(
      (b) => (b as HTMLButtonElement).textContent!.trim() === label,
    ) as HTMLButtonElement | undefined;
    if (!button) {
      throw new Error(`no "${label}" button in this card`);
    }
    return button;
  }

  function warningIn(root: HTMLElement): HTMLElement | null {
    return root.querySelector('[role="alert"]');
  }

  /** Async since F-290: the Delete press re-reads before the confirm renders. */
  async function openConfirm(description: string): Promise<HTMLElement> {
    const root = expand(description);
    buttonIn(root, 'Delete').click();
    await fixture.whenStable();
    fixture.detectChanges();
    return card(description);
  }

  beforeEach(async () => {
    deleted = [];
    loads = 0;
    onLoad = undefined;
    expenses = signal([oneSettled, twoSettled, onlyMineSettled]);

    await TestBed.configureTestingModule({
      imports: [ExpensesTabComponent],
      providers: [
        { provide: ReceiptScanService, useValue: receiptScanServiceStub() },
        {
          provide: ExpensesStore,
          useValue: expensesStoreStub({
            expenses,
            // Aliased so every fixture expense renders in the one visible list —
            // this suite is about the delete confirm, not the History filter,
            // which has its own math specs and expenses-history.spec.ts. (In
            // the real store the fully-settled "Lift tickets" would live in
            // History; its Delete flow there is identical.)
            activeExpenses: expenses,
            // The pre-confirm re-read lands here. Counted, and overridable per
            // spec via `onLoad` so the F-290 cases can deliver "the settlement
            // from the other device" as the fetch result.
            load: () => {
              loads += 1;
              onLoad?.();
              return Promise.resolve();
            },
            deleteExpense: (id: string) => {
              deleted.push(id);
              return Promise.resolve();
            },
            deletingExpenseId: signal<string | null>(null),
          }),
        },
        {
          provide: ExperienceContext,
          useValue: {
            experience: { id: 'exp-1', name: 'Tahoe Trip 2026', members: [me, dana, sam] },
            isMe: (m: { id: string }) => m.id === 'me',
            isDeparted: () => false,
            // Rows carry ids since F-293, so the names in the warning come from
            // here. Mirrors the real resolver, placeholder branch included.
            resolveAuthor: (id: string) =>
              [me, dana, sam].find((m) => m.id === id) ?? {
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
  });

  it('renders all three expenses, so nothing below passes vacuously', () => {
    expect(card('Dinner at the lodge')).toBeTruthy();
    expect(card('Lift tickets')).toBeTruthy();
    expect(card('Groceries')).toBeTruthy();
  });

  it('names who settled and how much before a settled expense is deleted', async () => {
    const root = await openConfirm('Dinner at the lodge');
    const warning = warningIn(root);

    expect(warning).not.toBeNull();
    expect(warning!.textContent).toContain('Dana already settled $20.00');
    expect(warning!.textContent).toContain('erases the record');
  });

  it('re-labels the confirm so the button itself admits the cost', async () => {
    const root = await openConfirm('Dinner at the lodge');
    const confirm = buttonIn(root, 'Delete anyway');

    // And the button is described by the warning, so the two travel together
    // for a screen reader as well as visually.
    expect(confirm.getAttribute('aria-describedby')).toBe('settled-warning-x1');
    expect(root.querySelector('#settled-warning-x1')).toBe(warningIn(root));
  });

  it('sums and names everyone when more than one person settled', async () => {
    const warning = warningIn(await openConfirm('Lift tickets'));

    expect(warning!.textContent).toContain('Dana and Sam already settled $35.00');
  });

  it('stays quiet when nothing settled would be lost', async () => {
    const root = await openConfirm('Groceries');

    // The payer's own settled share is not someone else's proof of payment —
    // warning about it would teach users the warning is noise.
    expect(warningIn(root)).toBeNull();
    expect(buttonIn(root, 'Confirm delete')).toBeTruthy();
  });

  it('still deletes on confirm — this is informed consent, not a block', async () => {
    const root = await openConfirm('Dinner at the lodge');
    buttonIn(root, 'Delete anyway').click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(deleted).toEqual(['x1']);
  });

  it('backs out cleanly on cancel, with nothing deleted', async () => {
    const root = await openConfirm('Dinner at the lodge');
    buttonIn(root, 'Cancel').click();
    fixture.detectChanges();

    expect(deleted).toEqual([]);
    expect(warningIn(card('Dinner at the lodge'))).toBeNull();
    expect(buttonIn(card('Dinner at the lodge'), 'Delete')).toBeTruthy();
  });

  describe('the confirm re-reads before it speaks (F-290)', () => {
    // Both delete and mark_split_paid are payer-only, so "the other actor" is
    // this same user on their phone — and only the acting client's store
    // re-reads. The round-26 race catalogue fired the two together and BOTH
    // succeeded: the settle landed, then the delete erased it under a plain
    // "Confirm delete", because settledWarning() was computed from the
    // snapshot taken at tab entry. These specs pin that the press itself
    // fetches, and that the warning reflects what the fetch returns.

    it('re-reads exactly once per press, before the confirm renders', async () => {
      await openConfirm('Groceries');
      expect(loads).toBe(1);
    });

    it('warns from the rows the press fetched, not the snapshot from tab entry', async () => {
      // At tab entry, Dana's split is unsettled — the old code would render
      // "Confirm delete". The load delivers the settlement made on the other
      // device; the confirm must open already warned.
      expenses.set([
        expense('x9', 'Kayak rental', [{ id: 's9', memberId: dana.id, amountCents: 1500, isPaid: false }]),
      ]);
      fixture.detectChanges();

      onLoad = () => {
        expenses.set([
          expense('x9', 'Kayak rental', [{ id: 's9', memberId: dana.id, amountCents: 1500, isPaid: true }]),
        ]);
      };

      const root = await openConfirm('Kayak rental');

      expect(warningIn(root)!.textContent).toContain('Dana already settled $15.00');
      expect(buttonIn(root, 'Delete anyway')).toBeTruthy();
    });

    it('shows a disabled Checking state while the re-read is in flight', async () => {
      // The confirm must not be reachable before the read lands — opening
      // instantly and correcting later would flash the unwarned confirm
      // exactly long enough to press it.
      let release!: () => void;
      onLoad = undefined;
      const gate = new Promise<void>((resolve) => (release = resolve));
      loads = 0;

      const store = fixture.debugElement.injector.get(ExpensesStore);
      (store as { load: () => Promise<void> }).load = () => {
        loads += 1;
        return gate;
      };

      const root = expand('Groceries');
      buttonIn(root, 'Delete').click();
      fixture.detectChanges();

      expect(buttonIn(card('Groceries'), 'Checking…').disabled).toBeTrue();

      release();
      await fixture.whenStable();
      fixture.detectChanges();

      expect(buttonIn(card('Groceries'), 'Confirm delete')).toBeTruthy();
    });
  });
});
