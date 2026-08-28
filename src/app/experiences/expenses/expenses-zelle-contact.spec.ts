import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { ExpensesTabComponent } from './expenses-tab.component';
import { ExpensesStore } from './expenses.store';
import { ExperienceContext } from '../shell/experience-context';
import { expensesStoreStub, receiptScanServiceStub } from '../../../testing/store-stubs';
import { ReceiptScanService } from '../../core/receipt-scan.service';

/**
 * Zelle, the payment option with no link.
 *
 * `zelle://` cannot carry a recipient or an amount — the directory payload
 * that could is minted server-side against a bank enrollment — so this is the
 * one option the payer finishes by hand: copy the contact, open the banking
 * app, send it there.
 *
 * **The assertion that matters most is that the contact is absent until it is
 * asked for.** Zelle pays an email address or a mobile number, so unlike the
 * pseudonymous handles beside it this is real contact information, and
 * printing it into the settle-up list would publish a phone number to everyone
 * who opens the expenses tab. Rendering it only behind a tap is the whole
 * privacy design, and it is invisible to every other test in the suite.
 */
describe('ExpensesTabComponent — paying someone by Zelle', () => {
  let fixture: ComponentFixture<ExpensesTabComponent>;
  let host: HTMLElement;
  let written: string[];
  let clipboardFails: boolean;

  const me = { id: 'me', displayName: 'Me', initials: 'ME', color: 'bg-rose-500', role: 'member' as const };
  const ada = { id: 'u2', displayName: 'Ada', initials: 'AD', color: 'bg-indigo-500', role: 'member' as const };

  const CONTACT = 'ada@example.com';

  /** One unsettled share I owe Ada. */
  const iOweEntry = {
    expense: {
      id: 'x1',
      description: 'Dinner',
      amountCents: 4000,
      date: '2026-08-10',
      paidById: ada.id,
      splitMethod: 'even' as const,
      splits: [{ id: 's1', memberId: me.id, amountCents: 4000, isPaid: false }],
    },
    split: { id: 's1', memberId: me.id, amountCents: 4000, isPaid: false },
  };

  async function setup(zelle: string | null): Promise<void> {
    written = [];
    clipboardFails = false;
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: (text: string) => {
          if (clipboardFails) {
            return Promise.reject(new Error('denied'));
          }
          written.push(text);
          return Promise.resolve();
        },
      },
      configurable: true,
    });

    await TestBed.configureTestingModule({
      imports: [ExpensesTabComponent],
      providers: [
        { provide: ReceiptScanService, useValue: receiptScanServiceStub() },
        provideRouter([]),
        {
          provide: ExpensesStore,
          useValue: expensesStoreStub({
            expenses: signal([iOweEntry.expense]),
            iOwe: signal([iOweEntry]),
            // The pair card (design 1f) is what renders the Zelle chip now.
            settlePairs: signal([
              {
                counterpartyId: ada.id,
                direction: 'iOwe' as const,
                totalCents: 4000,
                splitIds: ['s1'],
                descriptions: ['Dinner'],
              },
            ]),
            myUserId: signal('me'),
            handles: signal({
              [ada.id]: { venmo: null, cashapp: null, paypal: null, zelle },
            }),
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
    await fixture.whenStable();
    fixture.detectChanges();
    host = fixture.nativeElement as HTMLElement;
  }

  // Since design 3a the row carries ONE Pay button; with Zelle as the only
  // way to pay, openPay routes it straight to the reveal panel — no chooser.
  const chip = () =>
    Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Pay') as
      | HTMLButtonElement
      | undefined;
  const dialog = () => host.querySelector('[role="dialog"]');
  const buttonByText = (text: string) =>
    Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.trim() === text) as HTMLButtonElement;

  async function openPanel(): Promise<void> {
    chip()!.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  it('offers Pay when the payee published a Zelle contact and nothing else', async () => {
    await setup(CONTACT);

    expect(chip()).toBeDefined();
  });

  it('offers a caption, not a dead button, when they have no way to be paid', async () => {
    await setup(null);

    expect(chip()).toBeUndefined();
    expect(host.textContent).toContain('No payment handles');
  });

  it('keeps the contact out of the page until it is asked for', async () => {
    await setup(CONTACT);

    // The privacy property. An email address or phone number printed into the
    // settle-up list is visible to anyone who opens the tab, or glances at it.
    expect(host.textContent).not.toContain(CONTACT);
    expect(dialog()).toBeNull();
  });

  it('shows the contact and the amount once tapped', async () => {
    await setup(CONTACT);
    await openPanel();

    const text = dialog()!.textContent ?? '';
    expect(text).toContain(CONTACT);
    expect(text).toContain('Ada');
    expect(text).toContain('$40.00');
  });

  it('explains why this one is different, and who confirms it', async () => {
    await setup(CONTACT);
    await openPanel();

    const text = dialog()!.textContent ?? '';
    expect(text).toMatch(/can't be opened with the details filled in/i);
    expect(text).toMatch(/never handles the money/i);
  });

  it('copies the contact and says it did', async () => {
    await setup(CONTACT);
    await openPanel();

    buttonByText('Copy').click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(written).toEqual([CONTACT]);
    expect(buttonByText('Copied!')).toBeDefined();
  });

  it('says so when the clipboard refuses, rather than throwing', async () => {
    await setup(CONTACT);
    await openPanel();
    clipboardFails = true;

    buttonByText('Copy').click();
    await fixture.whenStable();
    fixture.detectChanges();

    // writeText rejects in an insecure context or on a denied permission; the
    // invite-link copy this is modelled on has no guard at all.
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("Couldn't copy it");
  });

  it('closes from Done, the backdrop and Escape', async () => {
    await setup(CONTACT);

    await openPanel();
    buttonByText('Done').click();
    fixture.detectChanges();
    expect(dialog()).toBeNull();

    await openPanel();
    (host.querySelector('button[aria-label="Close"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(dialog()).toBeNull();

    await openPanel();
    dialog()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(dialog()).toBeNull();
  });

  it('puts the contact away again when it closes', async () => {
    await setup(CONTACT);
    await openPanel();
    buttonByText('Done').click();
    fixture.detectChanges();

    expect(host.textContent).not.toContain(CONTACT);
  });
});
