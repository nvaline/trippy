import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ExpensesTabComponent } from './expenses-tab.component';
import { ExpensesStore } from './expenses.store';
import { ExperienceContext } from '../shell/experience-context';
import { ExperienceMember } from '../../dashboard/experience';
import { expensesStoreStub, receiptScanServiceStub } from '../../../testing/store-stubs';
import { ReceiptScanService } from '../../core/receipt-scan.service';

/**
 * An expense follows the roster instead of a snapshot of it (F-293).
 *
 * Measured in a real browser with two live clients: a member joined a trip and
 * paid for something, and the owner's tab rendered **"paid by Unknown user"** on
 * the expense row while the balance card directly above it named the same person
 * correctly. It never self-corrected; only a full page reload fixed it.
 *
 * The cause was `ExpensesStore.load()` calling `context.resolveAuthor(...)` inside
 * the `.map()` that builds the `expenses` signal. That resolver answers
 * synchronously and returns an "Unknown user" placeholder for an id the cached
 * roster does not have yet, so a batch mapped while the roster was mid-refresh
 * froze the placeholder into the row. `balances` called the same resolver inside a
 * `computed()`, so it re-resolved and corrected — hence one person, two answers,
 * one screen.
 *
 * The ordering is routine rather than exotic: since F-285 the roster and the
 * expenses refresh on the same trigger as two independent fetches, and the
 * expenses query frequently wins. On a cold load the route resolver awaits the
 * roster first, which is exactly why a reload looked like a fix.
 *
 * **Why no existing spec caught it:** every other expenses suite stubs a roster
 * that already contains everyone, so the placeholder branch never runs. This one
 * starts with the payer *absent* and adds them, which is the real sequence.
 */
describe('an expense names people the roster learns about late (F-293)', () => {
  let fixture: ComponentFixture<ExpensesTabComponent>;

  const me: ExperienceMember = { id: 'me', displayName: 'Me', initials: 'ME', color: 'bg-rose-500', role: 'member' };
  const late: ExperienceMember = {
    id: 'late',
    displayName: 'Dev One',
    initials: 'DE',
    color: 'bg-indigo-500',
    role: 'member',
  };

  /** The roster this render sees. Mutable, because arriving late is the point. */
  let members: ReturnType<typeof signal<ExperienceMember[]>>;

  /** Paid by someone the roster does not know yet, and split with me. */
  const expense = {
    id: 'x1',
    description: 'Gondola tickets',
    amountCents: 5000,
    date: '2026-08-14',
    paidById: late.id,
    splitMethod: 'even' as const,
    splits: [
      { id: 's1', memberId: me.id, amountCents: 2500, isPaid: false },
      { id: 's2', memberId: late.id, amountCents: 2500, isPaid: false },
    ],
  };

  async function render(): Promise<void> {
    members = signal<ExperienceMember[]>([me]);

    await TestBed.configureTestingModule({
      imports: [ExpensesTabComponent],
      providers: [
        { provide: ReceiptScanService, useValue: receiptScanServiceStub() },
        provideRouter([]),
        {
          provide: ExpensesStore,
          // Both signals: the compact rows render from activeExpenses (design 1f).
          useValue: expensesStoreStub({ expenses: signal([expense]), activeExpenses: signal([expense]) }),
        },
        {
          provide: ExperienceContext,
          useValue: {
            experienceId: 'e1',
            // A getter, like the real context's: the template must re-read it
            // when the roster signal changes, or this spec would pass against a
            // frozen roster and prove nothing.
            get experience() {
              return { id: 'e1', name: 'Tahoe', members: members() };
            },
            isMe: (m: { id: string }) => m.id === 'me',
            isDeparted: (id: string) => !members().some((m) => m.id === id),
            // The real resolver's two branches that matter here: on the roster,
            // or a synchronous placeholder. No departed-profile cache, because
            // the point is what happens before any lookup lands.
            resolveAuthor: (id: string): ExperienceMember =>
              members().find((m) => m.id === id) ?? {
                id,
                displayName: 'Unknown user',
                initials: '?',
                color: 'bg-gray-400',
                role: 'member',
              },
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ExpensesTabComponent);
    fixture.detectChanges();
  }

  const text = (): string => (fixture.nativeElement as HTMLElement).textContent!.replace(/\s+/g, ' ');

  /** Design 1f: the split rows live one tap deeper, behind the compact row. */
  function expand(): void {
    (fixture.nativeElement.querySelector('button[aria-expanded]') as HTMLButtonElement).click();
    fixture.detectChanges();
  }

  beforeEach(async () => {
    await render();
  });

  it('shows the placeholder while the payer is genuinely unknown', () => {
    // The starting state, asserted so the correction below cannot pass vacuously
    // against a spec that never showed a placeholder in the first place.
    expect(text()).toContain('Unknown user paid');
  });

  it('names the payer once the roster catches up, without re-loading', () => {
    // No second load(), no reload, no navigation — only the roster arriving.
    // That is the whole fix: the row carries an id and the name is resolved
    // where it is rendered.
    members.set([me, late]);
    fixture.detectChanges();

    expect(text()).toContain('Dev One paid');
    expect(text()).not.toContain('Unknown user');
  });

  it('names the split member too, not just the payer', () => {
    // `splits[].member` had the identical eager capture, and it is the surface
    // that renders "(no longer a member)" beside a live debt (F-285).
    expand();
    members.set([me, late]);
    fixture.detectChanges();

    expect(text()).toContain('Dev One');
    expect(text()).not.toContain('no longer a member');
  });

  it('marks the payer departed only while they are actually off the roster', () => {
    // Guard against the opposite failure: resolving reactively must not also
    // suppress the departed marker for someone who really did leave.
    expand();
    expect(text()).toContain('no longer a member');
  });
});
