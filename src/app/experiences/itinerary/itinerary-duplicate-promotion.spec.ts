import { TestBed } from '@angular/core/testing';
import { AuthService } from '../../core/auth.service';
import { SupabaseService } from '../../core/supabase.service';
import { ExperienceContext } from '../shell/experience-context';
import { ItineraryStore } from './itinerary.store';

/**
 * Two members promoting the same idea (F-289).
 *
 * The server now refuses the second one — a partial unique index on
 * `source_idea_id`. What this pins is the CLIENT half, which is where the
 * finding's real cost sat: the refusal has to name the right person, and the
 * tab has to stop claiming the idea is unscheduled.
 *
 * Worth stating, because it is easy to file this under "race" and move on: the
 * window is **not** a millisecond one. `IdeasStore.itineraryItemIdForIdea` reads
 * `ItineraryStore.itinerary()`, which refreshes on tab entry and on visibility
 * change, so the real window is "B's tab has not been re-entered since A
 * promoted it" — minutes wide, and larger than any true race the collab lane
 * measured in its round.
 *
 * Driven through `planItemFromIdea`, the public entry the ideas tab uses;
 * `createItineraryItem` is private, and reaching past it would test a path no
 * caller has.
 */
describe('promoting an idea someone else already promoted', () => {
  /** The index the migration creates. A message keyed on a bare 23505 would be wrong. */
  const CONSTRAINT = 'itinerary_items_one_per_idea';

  const duplicate = {
    code: '23505',
    message: `duplicate key value violates unique constraint "${CONSTRAINT}"`,
  };

  let selectCount: number;
  let insertError: unknown;

  function build(): ItineraryStore {
    selectCount = 0;
    TestBed.resetTestingModule();

    const query: Record<string, unknown> = {};
    Object.assign(query, {
      select: () => {
        selectCount++;
        return query;
      },
      eq: () => query,
      order: () => query,
      insert: () => ({
        select: () => ({
          single: () => Promise.resolve({ data: null, error: insertError }),
        }),
      }),
      then: (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null }),
    });

    TestBed.configureTestingModule({
      providers: [
        ItineraryStore,
        { provide: SupabaseService, useValue: { client: { from: () => query } } },
        { provide: AuthService, useValue: { userId: () => 'me' } },
        {
          provide: ExperienceContext,
          useValue: { experience: { id: 'exp-1', name: 'Tahoe', createdBy: 'me' } },
        },
      ],
    });
    return TestBed.inject(ItineraryStore);
  }

  /**
   * `planItemFromIdea` is fire-and-forget, and the constructor's own
   * `loadItinerary()` is too — so both have to be allowed to land before an
   * assertion means anything. Two macrotasks, because the write handler's own
   * re-read is a second round trip after the insert resolves.
   *
   * Deliberately explicit rather than leaning on some other call taking long
   * enough: that accidental-ordering trap is exactly what F-269 exposed in
   * `storage-cap.spec.ts`, where a runtime JPEG encode had been acting as an
   * unacknowledged synchronisation point.
   */
  const settled = async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
  };

  it('names the other member rather than telling you that YOU already did it', async () => {
    insertError = duplicate;
    const store = build();
    await settled();

    store.planItemFromIdea('2026-08-30', '19:00', null, 'Ramen', false, [], 'idea-1');
    await settled();

    // "You've already done that" would describe the wrong person: this caller
    // has done nothing — someone else has.
    expect(store.itineraryError()).toBe('Someone already added that idea to the itinerary.');
    expect(store.itineraryError()).not.toContain('already done that');
    expect(store.itineraryError()).not.toContain('Try again');
  });

  it('re-reads the itinerary, because the whole defect is that this tab is stale', async () => {
    insertError = duplicate;
    const store = build();
    await settled();
    const before = selectCount;

    store.planItemFromIdea('2026-08-30', '19:00', null, 'Ramen', false, [], 'idea-1');
    await settled();

    // Without this the refusal is the only signal, and the ideas tab keeps
    // offering to schedule an idea the server has just said is scheduled.
    expect(selectCount).toBeGreaterThan(before);
  });

  it('keeps the message after the re-read that makes it true', async () => {
    // F-287's ordering rule, and the reason the handler re-reads BEFORE setting
    // the message: `loadItinerary()` clears the same signal, so the opposite
    // order leaves the user with a refusal they never see.
    insertError = duplicate;
    const store = build();
    await settled();

    store.planItemFromIdea('2026-08-30', '19:00', null, 'Ramen', false, [], 'idea-1');
    await settled();

    expect(store.itineraryError()).not.toBeNull();
  });

  it('leaves every other unique violation to describeWriteError', async () => {
    // A different constraint must not borrow this message. Keying on a bare
    // 23505 is precisely the mistake `supabase-error.ts` refuses to make.
    insertError = {
      code: '23505',
      message: 'duplicate key value violates unique constraint "something_else_key"',
    };
    const store = build();
    await settled();

    store.planItemFromIdea('2026-08-30', '19:00', null, 'Ramen', false, [], 'idea-1');
    await settled();

    expect(store.itineraryError()).not.toBe('Someone already added that idea to the itinerary.');
  });
});
