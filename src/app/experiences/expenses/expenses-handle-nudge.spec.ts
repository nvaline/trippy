import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { ExpensesTabComponent } from './expenses-tab.component';
import { ExpensesStore } from './expenses.store';
import { ExperienceContext } from '../shell/experience-context';
import { expensesStoreStub, receiptScanServiceStub } from '../../../testing/store-stubs';
import { ReceiptScanService } from '../../core/receipt-scan.service';

/**
 * Telling the person who can actually fix it.
 *
 * The settle-up list has always said *"No payment handles yet — ask them to add
 * one in their profile"*, which is addressed to the payer: the one person in
 * the conversation who cannot do anything about it. Meanwhile nothing anywhere
 * has ever asked the payee to fill those fields in — which is the real reason
 * the payment links can look like they do not exist. They render only when
 * someone published a handle, and nothing prompts anyone to.
 *
 * The condition is deliberately narrow. It fires when someone owes *me* and I
 * have published nothing, because that is the only moment my missing handle
 * costs anybody anything. An unprompted "add your payment details" on a screen
 * about money is worse when it is wrong than it is useful when it is right.
 */
describe('ExpensesTabComponent — the missing-handles nudge', () => {
  let fixture: ComponentFixture<ExpensesTabComponent>;

  const me = { id: 'me', displayName: 'Me', initials: 'ME', color: 'bg-rose-500', role: 'member' as const };
  const ada = { id: 'u2', displayName: 'Ada Lovelace', initials: 'AB', color: 'bg-indigo-500', role: 'member' as const };

  /** One unsettled share Ada owes me. */
  const owedEntry = {
    expense: {
      id: 'x1',
      description: 'Dinner',
      amountCents: 4000,
      date: '2026-08-10',
      paidById: me.id,
      splitMethod: 'even' as const,
      splits: [{ id: 's1', memberId: ada.id, amountCents: 4000, isPaid: false }],
    },
    split: { id: 's1', memberId: ada.id, amountCents: 4000, isPaid: false },
  };

  async function setup(options: { handlesMissing: boolean; owed: boolean }): Promise<void> {
    await TestBed.configureTestingModule({
      imports: [ExpensesTabComponent],
      providers: [
        { provide: ReceiptScanService, useValue: receiptScanServiceStub() },
        provideRouter([]),
        {
          provide: ExpensesStore,
          useValue: expensesStoreStub({
            expenses: signal([owedEntry.expense]),
            owedToMe: signal(options.owed ? [owedEntry] : []),
            myHandlesMissing: signal(options.handlesMissing),
            myUserId: signal('me'),
          }),
        },
        {
          provide: ExperienceContext,
          useValue: {
            experienceId: 'e1',
            experience: { id: 'e1', name: 'Kyoto', members: [me, ada] },
            isMe: (m: { id: string }) => m.id === 'me',
            isDeparted: () => false,
            resolveAuthor: (id: string) =>
              [me, ada].find((m) => m.id === id) ?? {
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
  }

  const text = () => fixture.nativeElement.textContent as string;

  function profileLink(): HTMLAnchorElement | null {
    return fixture.nativeElement.querySelector('a[href="/profile"]');
  }

  it('asks me to add a handle when someone owes me and I have none', async () => {
    await setup({ handlesMissing: true, owed: true });

    expect(text()).toContain('nobody can pay you');
    expect(profileLink()).withContext('the nudge must lead somewhere actionable').not.toBeNull();
  });

  it('stays quiet when nobody owes me, however empty my profile is', async () => {
    // The restraint half. A missing handle costs nothing until there is money
    // pointed at me, and prompting before then is nagging.
    await setup({ handlesMissing: true, owed: false });

    expect(text()).not.toContain('nobody can pay you');
    expect(profileLink()).toBeNull();
  });

  it('stays quiet when I already have a handle', async () => {
    await setup({ handlesMissing: false, owed: true });

    expect(text()).not.toContain('nobody can pay you');
  });

  it('leaves the payer-facing message alone — it says something different', async () => {
    // The two are mirrors, not duplicates: this one is addressed to the payee.
    // If the payer-facing sentence ever disappears, the person who cannot fix
    // the problem stops being told why the buttons are missing.
    await setup({ handlesMissing: true, owed: true });

    expect(text()).not.toContain('ask them to add one');
  });
});
