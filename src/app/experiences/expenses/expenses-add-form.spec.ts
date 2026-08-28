import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ExpensesTabComponent } from './expenses-tab.component';
import { ExpensesStore } from './expenses.store';
import { ExperienceContext } from '../shell/experience-context';
import { ExperienceMember } from '../../dashboard/experience';
import { expensesStoreStub, receiptScanServiceStub } from '../../../testing/store-stubs';
import { ReceiptScanService } from '../../core/receipt-scan.service';

/**
 * The add-expense form's rejection paths — the highest-consequence form in the
 * app, since what it refuses is a claim about who owes whom.
 *
 * It is also the counter-example to F-239 and the reason this file reads as
 * confirmation rather than repair: it holds its fields in **signals** instead of
 * `[(ngModel)]` on plain properties, so there is no bound model for a reset to
 * null, and every rejection path sets `formError` with a message naming the
 * specific problem before returning. These specs pin that, because "it happens
 * to be written well" is not a guarantee and the next edit does not know.
 *
 * `errorText()` reads `[role="alert"]` rather than a colour class, so these
 * specs now assert the third obligation too — that a refusal is *announced*,
 * not merely drawn (F-240). The live share-sum hint is deliberately excluded
 * from that selector: it is `aria-live="polite"`, because it recomputes on every
 * keystroke and an assertive region would read a running total aloud while the
 * user is still typing it.
 */
describe('add expense — what happens when the entry is refused', () => {
  let fixture: ComponentFixture<ExpensesTabComponent>;
  let added: { description: string; amountCents: number; splitMethod: string }[];
  let addResult: boolean;

  const me: ExperienceMember = { id: 'me', displayName: 'Me', initials: 'ME', color: 'bg-indigo-500', role: 'member' as const };
  const dana: ExperienceMember = { id: 'dana', displayName: 'Dana', initials: 'DA', color: 'bg-emerald-500', role: 'member' as const };

  function field(id: string): HTMLInputElement {
    return fixture.nativeElement.querySelector(`#${id}`);
  }

  function type(id: string, value: string): void {
    const input = field(id);
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  /** Every announced refusal in the modal, in document order. */
  function errorText(): string[] {
    return Array.from(fixture.nativeElement.querySelectorAll('form [role="alert"]')).map((p) =>
      (p as HTMLElement).textContent!.trim(),
    );
  }

  /** The live, politely-announced split hint — a different thing from a refusal. */
  function liveHint(): string | null {
    const node = fixture.nativeElement.querySelector('form [aria-live="polite"]');
    return node ? (node as HTMLElement).textContent!.trim() : null;
  }

  function button(label: string): HTMLButtonElement {
    return Array.from(fixture.nativeElement.querySelectorAll('button')).find(
      (b) => (b as HTMLButtonElement).textContent!.trim() === label,
    ) as HTMLButtonElement;
  }

  function modalOpen(): boolean {
    return fixture.nativeElement.querySelector('form') !== null;
  }

  async function submit(): Promise<void> {
    fixture.nativeElement.querySelector('form').dispatchEvent(new Event('submit'));
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function openAdd(): Promise<void> {
    // The FAB (design 1f) — found by its accessible name, since it carries no
    // text of its own.
    (fixture.nativeElement.querySelector('button[aria-label="Add expense"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  beforeEach(async () => {
    added = [];
    addResult = true;

    await TestBed.configureTestingModule({
      imports: [ExpensesTabComponent],
      providers: [
        { provide: ReceiptScanService, useValue: receiptScanServiceStub() },
        {
          provide: ExpensesStore,
          useValue: expensesStoreStub({
            addExpense: (input: { description: string; amountCents: number; splitMethod: string }) => {
              added.push(input);
              return Promise.resolve(addResult);
            },
            saving: signal(false),
            error: signal<string | null>(null),
          }),
        },
        {
          provide: ExperienceContext,
          useValue: {
            experience: { id: 'exp-1', name: 'Tahoe Trip 2026', members: [me, dana] },
            isMe: (m: { id: string }) => m.id === 'me',
            isDeparted: () => false,
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ExpensesTabComponent);
    fixture.detectChanges();
    await openAdd();
  });

  it('names the missing description and keeps the modal open', async () => {
    type('expense-amount', '40');
    await submit();

    expect(errorText()).toEqual(['Give the expense a description.']);
    expect(added).toEqual([]);
    expect(modalOpen()).toBeTrue();
  });

  it('keeps the amount when the description is what was wrong', async () => {
    type('expense-amount', '40');
    await submit();

    // The F-239 assertion, on the form where losing the entry costs the most.
    expect(field('expense-amount').value).toBe('40');
  });

  it('refuses a zero amount with a message rather than filing a $0 expense', async () => {
    type('expense-description', 'Dinner');
    type('expense-amount', '0');
    await submit();

    expect(errorText()).toEqual(['Enter an amount greater than zero.']);
    expect(added).toEqual([]);
  });

  it('refuses an amount the numeric(10,2) column cannot hold, before the database does', async () => {
    // The column overflows above 99,999,999.99. Catching it here is the
    // difference between a sentence and a raw Postgres error (F-050).
    type('expense-description', 'Yacht');
    type('expense-amount', '100000000');
    await submit();

    expect(errorText()).toEqual(['Amounts can be at most $99,999,999.99.']);
    expect(added).toEqual([]);
  });

  it('refuses an expense with nobody to split it with', async () => {
    type('expense-description', 'Dinner');
    type('expense-amount', '40');
    // Everyone is a participant by default; remove them all. The row is a
    // toggle button rather than a checkbox since design 1g — it has to be, in
    // the two modes where the row also holds a share input.
    for (const label of ['Exclude you', 'Exclude Dana']) {
      (fixture.nativeElement.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement).click();
    }
    fixture.detectChanges();
    await submit();

    expect(errorText()).toEqual(['Choose at least one person to split with.']);
    expect(added).toEqual([]);
  });

  it('refuses custom shares that do not add up, and says by how much', async () => {
    type('expense-description', 'Dinner');
    type('expense-amount', '40');
    button('By amount').click();
    fixture.detectChanges();
    // The per-person inputs only exist under a non-even split, so they are new
    // NgModels — and NgModel wires its value accessor on a microtask. Without
    // this the `input` events below land on unconnected inputs and every share
    // reads 0, which looks exactly like a broken sum check.
    await fixture.whenStable();
    fixture.detectChanges();

    const shares = Array.from(
      fixture.nativeElement.querySelectorAll('input[aria-label="Amount for this person"]'),
    ) as HTMLInputElement[];
    expect(shares.length).toBe(2);
    for (const input of shares) {
      input.value = '10';
      input.dispatchEvent(new Event('input'));
    }
    fixture.detectChanges();

    // The live preview and the submit check are the same computation, so the
    // shortfall is on screen — politely — before the button is pressed.
    expect(liveHint()).toContain('$20.00');
    expect(errorText()).toEqual([]);

    await submit();

    // On submit it becomes an announced refusal, and says it exactly once: the
    // polite copy steps aside rather than both rendering the same sentence.
    expect(errorText().length).toBe(1);
    expect(errorText()[0]).toContain('$20.00');
    expect(liveHint()).toBeNull();
    expect(added).toEqual([]);
  });

  it('reports one problem at a time, in the order the user can fix them', async () => {
    // Unlike the itinerary form, this one returns on the first failure. That is
    // defensible here — the checks are sequential preconditions rather than
    // independent fields — but it is a deliberate difference worth pinning.
    await submit();
    expect(errorText()).toEqual(['Give the expense a description.']);

    type('expense-description', 'Dinner');
    await submit();
    expect(errorText()).toEqual(['Enter an amount greater than zero.']);
  });

  it('files the expense and closes when the entry is complete', async () => {
    type('expense-description', 'Dinner');
    type('expense-amount', '40');
    await submit();

    expect(added).toEqual([jasmine.objectContaining({ description: 'Dinner', amountCents: 4000 })]);
    expect(modalOpen()).toBeFalse();
  });

  it('stays open, with the entry intact, when the write itself fails', async () => {
    // Not a validation refusal — the store said no. The form must not close, or
    // the user retypes an expense they believe was lost.
    addResult = false;
    type('expense-description', 'Dinner');
    type('expense-amount', '40');
    await submit();

    expect(modalOpen()).toBeTrue();
    expect(field('expense-description').value).toBe('Dinner');
    expect(field('expense-amount').value).toBe('40');
  });
});
