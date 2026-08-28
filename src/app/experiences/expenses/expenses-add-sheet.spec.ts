import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ExpensesTabComponent } from './expenses-tab.component';
import { ExpensesStore } from './expenses.store';
import { ExperienceContext } from '../shell/experience-context';
import { ExperienceMember } from '../../dashboard/experience';
import { expensesStoreStub, receiptScanServiceStub } from '../../../testing/store-stubs';
import { ReceiptScanService } from '../../core/receipt-scan.service';

/**
 * The add-expense sheet (design 1g): the summary line, the commit gate it
 * explains, and the discard guard.
 *
 * The rejection paths live in `expenses-add-form.spec.ts` and still do — this
 * file is about what the sheet says *before* anyone presses anything, which is
 * new. The commit button is disabled until the form is valid, and a disabled
 * button is only defensible while something on screen names the blocker; these
 * assertions are what hold those two together.
 */
describe('add expense — the sheet (design 1g)', () => {
  let fixture: ComponentFixture<ExpensesTabComponent>;
  let added: unknown[];

  const me: ExperienceMember = { id: 'me', displayName: 'Me', initials: 'ME', color: 'bg-indigo-500', role: 'member' };
  const dana: ExperienceMember = { id: 'dana', displayName: 'Dana', initials: 'DA', color: 'bg-emerald-500', role: 'member' };
  const raj: ExperienceMember = { id: 'raj', displayName: 'Raj', initials: 'RA', color: 'bg-amber-500', role: 'member' };

  const host = () => fixture.nativeElement as HTMLElement;
  const text = () => host().textContent ?? '';
  const sheetOpen = () => host().querySelector('form') !== null;

  function field(id: string): HTMLInputElement {
    return host().querySelector(`#${id}`) as HTMLInputElement;
  }

  function type(id: string, value: string): void {
    const input = field(id);
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  function button(label: string): HTMLButtonElement | undefined {
    return (Array.from(host().querySelectorAll('button')) as HTMLButtonElement[]).find(
      (b) => b.textContent!.trim() === label,
    );
  }

  const commit = () => host().querySelector('button[type="submit"]') as HTMLButtonElement;

  /** The one always-present line between the member list and the button. */
  const summary = () => host().querySelector('form [aria-live="polite"]') as HTMLElement | null;

  function toggle(label: string): void {
    (host().querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement).click();
    fixture.detectChanges();
  }

  async function openSheet(): Promise<void> {
    (host().querySelector('button[aria-label="Add expense"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  /** The state the sheet is valid in, so the tests below can vary one thing from it. */
  function fillValid(): void {
    type('expense-amount', '30');
    type('expense-description', 'Dinner');
  }

  beforeEach(async () => {
    added = [];

    await TestBed.configureTestingModule({
      imports: [ExpensesTabComponent],
      providers: [
        { provide: ReceiptScanService, useValue: receiptScanServiceStub() },
        {
          provide: ExpensesStore,
          useValue: expensesStoreStub({
            addExpense: (input: unknown) => {
              added.push(input);
              return Promise.resolve(true);
            },
            saving: signal(false),
            error: signal<string | null>(null),
          }),
        },
        {
          provide: ExperienceContext,
          useValue: {
            experience: { id: 'exp-1', name: 'Tahoe', members: [me, dana, raj] },
            isMe: (m: { id: string }) => m.id === 'me',
            isDeparted: () => false,
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ExpensesTabComponent);
    fixture.detectChanges();
    await openSheet();
  });

  it('counts who is included against the whole roster', () => {
    expect(text()).toContain('Split between · 3 of 3');

    toggle('Exclude Raj');
    expect(text()).toContain('Split between · 2 of 3');
    expect(text()).toContain('not included');
  });

  it('says who paid rather than asking', () => {
    // create_expense sets paid_by to the caller, so there is nothing to choose.
    // The handoff called a payer picker "required"; it would be a migration.
    expect(text()).toContain('Paid by you');
    expect(host().querySelector('select')).toBeNull();
  });

  it('previews each person’s share live, and re-derives it on exclusion', () => {
    type('expense-amount', '30');

    const shares = () =>
      (Array.from(host().querySelectorAll('button[aria-pressed="true"]')) as HTMLElement[])
        .map((b) => b.textContent!.trim())
        .filter((t) => t.includes('$'));

    expect(shares().length).toBe(3);
    expect(shares().every((t) => t.includes('$10.00'))).withContext(shares().join(' | ')).toBeTrue();

    toggle('Exclude Raj');
    expect(shares().every((t) => t.includes('$15.00'))).withContext(shares().join(' | ')).toBeTrue();
  });

  it('summarises the commit on the button, with the amount live', () => {
    expect(commit().textContent!.trim()).toBe('Add expense');

    type('expense-amount', '30');
    expect(commit().textContent!.trim()).toBe('Add expense · $30.00');

    type('expense-amount', '312');
    expect(commit().textContent!.trim()).toBe('Add expense · $312.00');
  });

  it('names the blocker beside the disabled button, one at a time', () => {
    // The whole reason a disabled button is defensible here. Each of these
    // would otherwise be a control that refuses without saying why (F-106).
    expect(commit().disabled).toBeTrue();
    expect(summary()!.textContent!.trim()).toBe('Enter an amount to get started.');

    type('expense-amount', '30');
    expect(commit().disabled).toBeTrue();
    expect(summary()!.textContent!.trim()).toBe('Add a description.');

    type('expense-description', 'Dinner');
    expect(commit().disabled).toBeFalse();
    expect(summary()!.textContent!.trim()).toBe('Shares add up to the full amount.');
  });

  it('does not paint an untouched form as an error', () => {
    // "Nothing entered yet" is guidance, not a refusal — rose from the moment
    // the sheet opens is the shouting F-240 is about.
    expect(summary()!.className).toContain('text-gray-500');
    expect(summary()!.className).not.toContain('text-rose-600');

    fillValid();
    expect(summary()!.className).toContain('text-emerald-700');
  });

  it('turns rose only when the shares genuinely disagree with the total', async () => {
    fillValid();
    button('By amount')!.click();
    fixture.detectChanges();
    // The per-person inputs are new NgModels, and NgModel wires its accessor on
    // a microtask — without this the input events land on unconnected controls.
    await fixture.whenStable();
    fixture.detectChanges();

    const shares = Array.from(
      host().querySelectorAll('input[aria-label="Amount for this person"]'),
    ) as HTMLInputElement[];
    expect(shares.length).toBe(3);
    shares[0].value = '5';
    shares[0].dispatchEvent(new Event('input'));
    fixture.detectChanges();

    expect(commit().disabled).toBeTrue();
    expect(summary()!.className).toContain('text-rose-600');
    // The math module's own wording, which names the gap and its direction.
    expect(summary()!.textContent).toContain('$25.00');
  });

  it('excludes a member from the split without a checkbox', () => {
    // The row has to be a button: in By amount / By % it also holds a numeric
    // input, and interactive content inside a button is invalid HTML.
    const row = host().querySelector('button[aria-label="Exclude Dana"]') as HTMLButtonElement;
    expect(row.getAttribute('aria-pressed')).toBe('true');

    row.click();
    fixture.detectChanges();

    const after = host().querySelector('button[aria-label="Include Dana"]') as HTMLButtonElement;
    expect(after.getAttribute('aria-pressed')).toBe('false');
  });

  it('closes without ceremony when nothing has been entered', () => {
    (host().querySelector('button[aria-label="Close"]') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(sheetOpen()).toBeFalse();
    expect(text()).not.toContain('Discard this expense?');
  });

  it('asks before throwing away a half-entered expense', async () => {
    fillValid();
    (host().querySelector('button[aria-label="Close"]') as HTMLButtonElement).click();
    fixture.detectChanges();

    // Still open, on a step rather than behind a second modal.
    expect(text()).toContain('Discard this expense?');
    expect(host().querySelectorAll('[role="dialog"]').length).toBe(1);

    button('Keep editing')!.click();
    fixture.detectChanges();
    expect(sheetOpen()).toBeTrue();
    // The form unmounts for the discard step and its inputs are rebuilt on the
    // way back, and NgModel writes a bound value to the DOM on a microtask
    // AFTER the pass that noticed it — so reading the field one drain too early
    // sees '' and looks exactly like the entry having been eaten. The values
    // themselves live in signals and were never at risk.
    await fixture.whenStable();
    fixture.detectChanges();
    expect(field('expense-description').value).withContext('nothing was lost').toBe('Dinner');

    (host().querySelector('button[aria-label="Close"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    button('Discard')!.click();
    fixture.detectChanges();

    expect(sheetOpen()).toBeFalse();
    expect(added).toEqual([]);
  });

  it('guards the Escape route too, not just the ✕', async () => {
    fillValid();

    host().querySelector('[role="dialog"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await fixture.whenStable();
    fixture.detectChanges();

    // A guard reachable around is not a guard — every dismissal route runs
    // through closeAdd().
    expect(text()).toContain('Discard this expense?');
  });
});
