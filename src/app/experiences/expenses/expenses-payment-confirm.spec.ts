import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { ExpensesTabComponent } from './expenses-tab.component';
import { ExpensesStore } from './expenses.store';
import { ExperienceContext } from '../shell/experience-context';
import { expensesStoreStub, receiptScanServiceStub } from '../../../testing/store-stubs';
import { ReceiptScanService } from '../../core/receipt-scan.service';

/**
 * The handover to a payment app is stated before it happens.
 *
 * trippy deliberately handles no funds, holds no credentials and calls no
 * payment API — every "Pay with…" is a deep link into software someone else
 * runs (see `payment-links.ts`). From inside the app that distinction is
 * invisible: a tap that threw you straight into Venmo would read as trippy
 * moving your money, and the one moment a user would want to know otherwise is
 * the moment before it happens.
 *
 * What is pinned here is the gate itself and, just as importantly, that it
 * cannot be walked past: no cancel path may open the provider, and the anchor
 * keeps a real `href` so nothing about this makes the link less of a link.
 */
describe('ExpensesTabComponent — leaving for a payment app', () => {
  let fixture: ComponentFixture<ExpensesTabComponent>;
  let host: HTMLElement;
  let opened: { url: string; target: string; features: string }[];

  const me = { id: 'me', displayName: 'Me', initials: 'ME', color: 'bg-rose-500', role: 'member' as const };
  const ada = { id: 'u2', displayName: 'Ada', initials: 'AD', color: 'bg-indigo-500', role: 'member' as const };

  /** One unsettled share I owe Ada, who has published every handle. */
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

  async function setup(): Promise<void> {
    opened = [];
    spyOn(window, 'open').and.callFake(((url: string, target: string, features: string) => {
      opened.push({ url, target, features });
      return null;
    }) as typeof window.open);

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
            // The pair card (design 1f) is what renders the pay links now.
            settlePairs: signal([
              {
                counterpartyId: ada.id,
                direction: 'iOwe' as const,
                totalCents: 4000,
                splitIds: ['s1'],
                descriptions: ['Dinner'],
              },
              // The Request anchor's home — the one payment ANCHOR left since
              // design 3a moved the pay path onto a button.
              {
                counterpartyId: ada.id,
                direction: 'owesMe' as const,
                totalCents: 1500,
                splitIds: ['s9'],
                descriptions: ['Coffee'],
              },
            ]),
            myUserId: signal('me'),
            handles: signal({
              [ada.id]: { venmo: 'ada-pays', cashapp: null, paypal: null, zelle: null },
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

  const payButton = () =>
    Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Pay') as HTMLButtonElement;
  const requestLink = () =>
    Array.from(host.querySelectorAll('a')).find((a) => a.textContent?.trim() === 'Request') as HTMLAnchorElement;
  const dialog = () => host.querySelector('[role="dialog"]');
  const buttonByText = (text: string) =>
    Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.trim() === text) as HTMLButtonElement;

  async function tapPay(): Promise<void> {
    payButton().click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  it('renders the Pay button this spec exists to route through', async () => {
    await setup();

    // Guards the file: if the fixture stops producing the button, every
    // assertion below passes by finding nothing to click.
    expect(payButton()).toBeDefined();
  });

  it('does not leave for the provider on the tap itself', async () => {
    await setup();
    await tapPay();

    // Ada has one deep-linkable handle, so the Pay button opens the existing
    // handover confirm directly — and nothing has left the app yet.
    expect(opened).toEqual([]);
    expect(dialog()).not.toBeNull();
  });

  it('intercepts the Request anchor rather than replacing it', async () => {
    await setup();

    // The one payment ANCHOR left in this DOM. Asserted on the event, not on
    // `opened`: the anchor's own navigation never runs through window.open,
    // and a target="_blank" default action is invisible in Karma — so without
    // this the gate could be deleted outright and stay green.
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    requestLink().dispatchEvent(click);
    fixture.detectChanges();

    expect(click.defaultPrevented)
      .withContext('the browser was allowed to follow the href straight out of the app')
      .toBeTrue();
    expect(opened).toEqual([]);
    expect(dialog()).not.toBeNull();
  });

  it('says whose software the user is about to be handed to', async () => {
    await setup();
    await tapPay();

    const text = dialog()!.textContent ?? '';
    expect(text).toContain('Venmo');
    // The two facts the app cannot afford to leave implicit.
    expect(text).toMatch(/separate service|doesn't run/i);
    expect(text).toMatch(/outside the app/i);
    expect(text).toMatch(/never handles the money/i);
  });

  it('opens the provider only once the user confirms', async () => {
    await setup();
    await tapPay();

    buttonByText('Continue to Venmo').click();
    fixture.detectChanges();

    expect(opened.length).toBe(1);
    expect(opened[0].url).toContain('venmo.com');
    // The relationship the anchor carried has to survive the indirection, or
    // the opened tab gets a handle back to this one.
    expect(opened[0].target).toBe('_blank');
    expect(opened[0].features).toContain('noopener');
  });

  it('closes after confirming, so a second tap asks again', async () => {
    await setup();
    await tapPay();
    buttonByText('Continue to Venmo').click();
    fixture.detectChanges();

    expect(dialog()).toBeNull();
  });

  it('opens nothing when the user cancels', async () => {
    await setup();
    await tapPay();

    buttonByText('Cancel').click();
    fixture.detectChanges();

    expect(opened).toEqual([]);
    expect(dialog()).toBeNull();
  });

  it('opens nothing when the backdrop is used', async () => {
    await setup();
    await tapPay();

    (host.querySelector('button[aria-label="Close"]') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(opened).toEqual([]);
    expect(dialog()).toBeNull();
  });

  it('opens nothing when dismissed with Escape', async () => {
    await setup();
    await tapPay();

    dialog()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();

    expect(opened).toEqual([]);
    expect(dialog()).toBeNull();
  });

  it('leaves the Request anchor a real link', async () => {
    await setup();

    // Intercepted, not replaced: the href still resolves, so the link stays
    // copyable and still works if the handler never runs.
    expect(requestLink().tagName).toBe('A');
    expect(requestLink().getAttribute('href')).toContain('venmo.com');
    expect(requestLink().getAttribute('rel')).toContain('noopener');
  });
});
