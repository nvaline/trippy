import { TestBed } from '@angular/core/testing';
import { AuthService } from '../../core/auth.service';
import { SupabaseService } from '../../core/supabase.service';
import { ExpensesStore } from './expenses.store';
import { ExperienceContext } from '../shell/experience-context';

/**
 * F-116. `mark_split_paid` is deliberately not re-runnable, so a double-click's
 * second call fails — and the store rendered "Couldn't mark that as paid. Try
 * again." beside the row that had *just settled correctly*. The alarming half
 * of a successful action.
 *
 * The guard lives in the store rather than only on the button, because the
 * store is what knows a request is outstanding; a `[disabled]` binding alone
 * still loses to a fast double-click before change detection runs.
 */
describe('mark-split-paid double-click guard (F-116)', () => {
  let rpc: jasmine.Spy;
  let releaseRpc: (value: { error: null } | { error: { message: string } }) => void;
  let store: ExpensesStore;

  beforeEach(() => {
    rpc = jasmine.createSpy('rpc').and.callFake((name: string) => {
      if (name === 'mark_split_paid') {
        // Held open so the test can click again while the first is in flight.
        return new Promise((resolve) => {
          releaseRpc = resolve;
        });
      }
      return Promise.resolve({ data: [], error: null });
    });

    const from = () => ({
      select: () => ({ eq: () => ({ order: () => Promise.resolve({ data: [], error: null }) }) }),
    });

    TestBed.configureTestingModule({
      providers: [
        ExpensesStore,
        { provide: SupabaseService, useValue: { client: { rpc, from } } },
        { provide: AuthService, useValue: { userId: () => 'u1' } },
        {
          provide: ExperienceContext,
          useValue: {
            experience: { id: 'e1', members: [] },
            resolveAuthor: (id: string) => ({ id, displayName: id }),
          },
        },
      ],
    });

    store = TestBed.inject(ExpensesStore);
  });

  it('ignores a second click while the first is in flight', async () => {
    const first = store.markSplitPaid('split-1');
    expect(store.settling().has('split-1')).withContext('marked in flight').toBeTrue();

    await store.markSplitPaid('split-1');

    expect(rpc.calls.allArgs().filter(([name]) => name === 'mark_split_paid').length)
      .withContext('the second click never reached the RPC')
      .toBe(1);
    expect(store.error()).withContext('no error shown for a row that is settling').toBeNull();

    releaseRpc({ error: null });
    await first;
  });

  it('releases the row once the request finishes, so a real retry is possible', async () => {
    const first = store.markSplitPaid('split-1');
    releaseRpc({ error: null });
    await first;

    expect(store.settling().has('split-1')).withContext('released').toBeFalse();
  });

  it('still surfaces a genuine failure', async () => {
    const first = store.markSplitPaid('split-1');
    releaseRpc({ error: { message: 'nope' } });
    await first;

    expect(store.error()).toBe("Couldn't mark that as paid. Try again.");
    expect(store.settling().has('split-1')).withContext('not stuck disabled').toBeFalse();
  });
});
