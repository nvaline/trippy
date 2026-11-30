import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ExpensesTabComponent } from './expenses-tab.component';
import { ExpensesStore } from './expenses.store';
import { ExperienceContext } from '../shell/experience-context';
import { ExperienceMember } from '../../dashboard/experience';
import { expensesStoreStub, receiptScanServiceStub } from '../../../testing/store-stubs';
import { ReceiptScanService, ReceiptDraft } from '../../core/receipt-scan.service';

/**
 * AI receipt scanning pre-fills the add-expense form, and FAILS OPEN.
 *
 * The whole design rule is that a scan is a suggestion, never a wall: a
 * successful scan fills the fields the user then edits, and a failed one leaves
 * the manual form exactly as it was with a quiet "enter it manually". These
 * pin both, because "it happens to fail gracefully" is not a guarantee.
 */
describe('add expense — scanning a receipt', () => {
  let fixture: ComponentFixture<ExpensesTabComponent>;
  let scanResult: ReceiptDraft | 'unavailable' | null;

  const me: ExperienceMember = { id: 'me', displayName: 'Me', initials: 'ME', color: 'bg-indigo-500', role: 'member' };

  function field(id: string): HTMLInputElement {
    return fixture.nativeElement.querySelector(`#${id}`);
  }

  async function pickReceipt(): Promise<void> {
    const input = fixture.nativeElement.querySelector('input[type="file"]') as HTMLInputElement;
    const dt = new DataTransfer();
    dt.items.add(new File(['x'], 'receipt.jpg', { type: 'image/jpeg' }));
    input.files = dt.files;
    input.dispatchEvent(new Event('change'));
    await fixture.whenStable();
    fixture.detectChanges();
  }

  function alertText(): string[] {
    return Array.from(fixture.nativeElement.querySelectorAll('form [role="alert"]')).map((p) =>
      (p as HTMLElement).textContent!.trim(),
    );
  }

  beforeEach(async () => {
    scanResult = null;
    await TestBed.configureTestingModule({
      imports: [ExpensesTabComponent],
      providers: [
        {
          provide: ReceiptScanService,
          useValue: receiptScanServiceStub({ scan: () => Promise.resolve(scanResult) }),
        },
        { provide: ExpensesStore, useValue: expensesStoreStub({ saving: signal(false), error: signal<string | null>(null) }) },
        {
          provide: ExperienceContext,
          useValue: {
            experience: { id: 'exp-1', name: 'Tahoe', members: [me] },
            isMe: (m: { id: string }) => m.id === 'me',
            isDeparted: () => false,
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ExpensesTabComponent);
    fixture.detectChanges();
    // Open the add-expense modal (the scan button lives inside it) via the
    // FAB's accessible name (design 1f).
    (fixture.nativeElement.querySelector('button[aria-label="Add expense"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  });

  it('pre-fills the fields the scan found, leaving them editable', async () => {
    scanResult = { description: 'Ichiran Ramen', amountCents: 4250, date: '2026-08-10' };
    await pickReceipt();

    expect(field('expense-description').value).toBe('Ichiran Ramen');
    expect(Number(field('expense-amount').value)).toBe(42.5);
    // The fields are ordinary inputs — a user can still change any of them.
    expect(field('expense-description').readOnly).toBeFalse();
  });

  it('leaves a field the scan could not read untouched', async () => {
    scanResult = { description: 'Corner Store', amountCents: null, date: null };
    await pickReceipt();

    expect(field('expense-description').value).toBe('Corner Store');
    // amount had no value and the scan returned null for it → still empty.
    expect(field('expense-amount').value).toBe('');
  });

  it('fails open: a scan that reads nothing says so and keeps the manual form', async () => {
    scanResult = null;
    await pickReceipt();

    expect(alertText().some((t) => /enter the details manually/i.test(t))).toBeTrue();
    expect(field('expense-description').value).toBe('');
    // The form is still there and usable — scanning never blocks manual entry.
    expect(fixture.nativeElement.querySelector('form')).not.toBeNull();
  });

  it('with no AI configured, says scanning is off rather than blaming the photo', async () => {
    scanResult = 'unavailable';
    await pickReceipt();

    const alerts = alertText();
    expect(alerts.some((t) => /switched off/i.test(t))).toBeTrue();
    expect(alerts.some((t) => /couldn't read that receipt/i.test(t))).toBeFalse();
    expect(alerts.some((t) => /enter the details manually/i.test(t))).toBeTrue();
    expect(field('expense-description').value).toBe('');
  });
});
