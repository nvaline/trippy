import { computed, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ExpensesTabComponent } from './expenses-tab.component';
import { ExpensesStore, MemberBalance } from '../expenses.store';
import { ExperienceContext } from '../experience-context';
import { expensesStoreStub, receiptScanServiceStub } from '../../../testing/store-stubs';
import { ReceiptScanService } from '../../core/receipt-scan.service';

/**
 * The balance list shows people, not everybody.
 *
 * Every current member used to get a row, and a settled one read "settled" — so
 * on a five-person trip where two people have a debt between them, three rows
 * of nothing sat between the reader and the two that mattered. This card is a
 * summary; a summary that lists everyone is a roster.
 *
 * Filtering zeros is safe in a way that dropping *members* would not be.
 * `netBalances` always sums to zero and `balanceParticipants` deliberately
 * keeps departed participants who still carry a balance, precisely so the
 * rendered list balances. Removing entries worth nothing cannot change a sum,
 * so that property survives — which is why the filter lives beside `balances`
 * rather than inside it.
 */
describe('the balance list shows only outstanding balances', () => {
  let fixture: ComponentFixture<ExpensesTabComponent>;

  const me = { id: 'me', displayName: 'Me', initials: 'ME', color: 'bg-rose-500', role: 'member' as const };
  const ada = { id: 'u2', displayName: 'Ada Lovelace', initials: 'AB', color: 'bg-indigo-500', role: 'member' as const };
  const grace = { id: 'u3', displayName: 'Grace Hopper', initials: 'GH', color: 'bg-emerald-500', role: 'member' as const };

  const expense = {
    id: 'x1',
    description: 'Dinner',
    amountCents: 4000,
    date: '2026-08-10',
    paidById: me.id,
    splitMethod: 'even' as const,
    splits: [{ id: 's1', memberId: ada.id, amountCents: 4000, isPaid: false }],
  };

  async function setup(balanceRows: MemberBalance[]): Promise<void> {
    const balances = signal(balanceRows);

    await TestBed.configureTestingModule({
      imports: [ExpensesTabComponent],
      providers: [
        { provide: ReceiptScanService, useValue: receiptScanServiceStub() },
        {
          provide: ExpensesStore,
          useValue: expensesStoreStub({
            expenses: signal([expense]),
            balances: balances.asReadonly(),
            // The real store's filter, mirrored — so these specs exercise the
            // rule rather than a hand-picked list that already excludes zeros.
            outstandingBalances: computed(() => balances().filter((b) => b.cents !== 0)),
            myBalanceCents: signal(2500),
          }),
        },
        {
          provide: ExperienceContext,
          useValue: {
            experienceId: 'e1',
            experience: { id: 'e1', name: 'Kyoto', members: [me, ada, grace] },
            isMe: (m: { id: string }) => m.id === 'me',
            // Roster-aware, like the real one: the departed-marker spec below
            // depends on this answering true for an off-roster id.
            isDeparted: (id: string) => ![me, ada, grace].some((m) => m.id === id),
            resolveAuthor: (id: string) =>
              [me, ada, grace].find((m) => m.id === id) ?? {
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

  /** The balance rows only — the expense list below names people too. */
  function rows(): string[] {
    // Selected by its accessible name: with the balance list absent, a bare
    // `ul` selector finds the EXPENSE list below and counts its rows instead —
    // which is how the settled-up spec first "failed" against correct markup.
    const list = fixture.nativeElement.querySelector('ul[aria-label="Outstanding balances"]') as HTMLUListElement | null;
    return list ? Array.from(list.querySelectorAll('li')).map((li) => (li as HTMLElement).textContent!.trim()) : [];
  }

  it('leaves out the members who owe and are owed nothing', async () => {
    await setup([
      { member: me, cents: 2500 },
      { member: ada, cents: -2500 },
      { member: grace, cents: 0 },
    ]);

    expect(rows().length).toBe(2);
    expect(rows().join(' ')).not.toContain('Grace Hopper');
  });

  it('still shows both sides of every debt, so the list sums to zero', async () => {
    // The reason this is a filter and not a "hide people who owe me nothing":
    // the list is a ledger, and a ledger with one side missing is wrong.
    await setup([
      { member: me, cents: 2500 },
      { member: ada, cents: -2500 },
      { member: grace, cents: 0 },
    ]);

    const shown = rows().join(' ');
    expect(shown).toContain('You');
    expect(shown).toContain('Ada Lovelace');
  });

  it('renders no list at all when everyone is settled', async () => {
    // Not an empty <ul> with a heading above it: the card already says
    // "Everyone's settled up" for this case, and a second empty region under it
    // would be the F-100 shape again — two elements each denying the other.
    await setup([
      { member: me, cents: 0 },
      { member: ada, cents: 0 },
    ]);

    expect(rows().length).toBe(0);
  });

  it('keeps a departed member who still carries a balance', async () => {
    // balanceParticipants keeps them on purpose — they still owe or are owed —
    // and they are non-zero by definition, so the filter never reaches them.
    const departed = { id: 'gone', displayName: 'Former Member', initials: 'FM', color: 'bg-gray-400', role: 'member' as const };
    await setup([
      { member: me, cents: 2500 },
      { member: departed, cents: -2500 },
      { member: grace, cents: 0 },
    ]);

    expect(rows().join(' ')).toContain('Former Member');
    expect(rows().length).toBe(2);
  });

  it('marks the departed member as no longer a member, beside their real name (F-225)', async () => {
    // The row used to read a grey "?" owing $20 — correct arithmetic that
    // could not say WHO. The name comes from the still-existing profile; the
    // marker is what stops it reading as a current member.
    const departed = { id: 'gone', displayName: 'Casey', initials: 'CA', color: 'bg-gray-400', role: 'member' as const };
    await setup([
      { member: me, cents: 2000 },
      { member: departed, cents: -2000 },
    ]);

    const row = rows().find((r) => r.includes('Casey'))!;
    expect(row).toContain('(no longer a member)');
    expect(rows().find((r) => r.includes('You'))).withContext('current members carry no marker').not.toContain('no longer');
  });
});
