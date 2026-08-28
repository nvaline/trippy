import { TestBed } from '@angular/core/testing';
import { TravelPlansStore } from './travel-plans.store';
import { ExperienceContext } from '../shell/experience-context';
import { SupabaseService } from '../../core/supabase.service';
import { AuthService } from '../../core/auth.service';

/**
 * The real store over a deferred fetch: row mapping, and the loud/quiet
 * loading contract it is born holding (PR #98's rule — `loading` means
 * "fetching with nothing trustworthy to show"). These three clauses mirror
 * quiet-reload.spec.ts's `holdsTheContract`, restated here because this
 * branch predates that file; fold this store into it when both are on main.
 */
describe('TravelPlansStore', () => {
  const settle = async () => {
    for (let i = 0; i < 6; i++) await Promise.resolve();
  };

  let pending: ((value: unknown) => void)[];
  let store: TravelPlansStore;

  const row = {
    id: 'p1',
    user_id: 'me',
    kind: 'flight',
    direction: 'arrival',
    travel_date: '2026-08-14',
    flight_number: 'UA 1482',
    airline: 'United',
    origin_code: 'SFO',
    origin_time: '09:05:00',
    dest_code: 'RNO',
    dest_time: '10:22:00',
    arrive_place: null,
    seats_offered: null,
    shared: true,
    // The claims embed (PR C) rides the same select.
    travel_seat_claims: [{ id: 'c1', user_id: 'rider' }],
  };

  beforeEach(() => {
    pending = [];
    // travel_plans is the deferred fetch under test; the nudges query that
    // load() runs beside it (PR C) answers immediately, so `pending` keeps
    // meaning "the plans fetch in flight".
    const deferred: Record<string, unknown> = {};
    Object.assign(deferred, {
      select: () => deferred,
      eq: () => deferred,
      order: () => deferred,
      then: (resolve: (value: unknown) => unknown) => {
        pending.push(resolve as (value: unknown) => void);
      },
    });
    const immediate: Record<string, unknown> = {};
    Object.assign(immediate, {
      select: () => immediate,
      eq: () => immediate,
      then: (resolve: (value: unknown) => unknown) =>
        Promise.resolve({ data: [{ recipient_id: 'jake', travel_date: '2026-08-14' }], error: null }).then(resolve),
    });

    TestBed.configureTestingModule({
      providers: [
        TravelPlansStore,
        {
          provide: SupabaseService,
          useValue: { client: { from: (table: string) => (table === 'travel_nudges' ? immediate : deferred) } },
        },
        { provide: AuthService, useValue: { userId: () => 'me' } },
        { provide: ExperienceContext, useValue: { experience: { id: 'e1', name: 'Tahoe', members: [] } } },
      ],
    });
    store = TestBed.inject(TravelPlansStore);
  });

  async function respond(response: { data: unknown; error: unknown }): Promise<void> {
    expect(pending.length).withContext('a fetch should be in flight').toBeGreaterThan(0);
    pending.shift()!(response);
    await settle();
  }

  it('maps rows to plans, slicing Postgres time to HH:MM', async () => {
    await respond({ data: [row], error: null });

    expect(store.plans()).toEqual([
      {
        id: 'p1',
        userId: 'me',
        kind: 'flight',
        direction: 'arrival',
        date: '2026-08-14',
        flightNumber: 'UA 1482',
        airline: 'United',
        originCode: 'SFO',
        originTime: '09:05',
        destCode: 'RNO',
        destTime: '10:22',
        arrivePlace: null,
        seatsOffered: null,
        shared: true,
      },
    ]);
  });

  it('unpacks the claims embed and the nudge rows beside the plans (PR C)', async () => {
    await respond({ data: [row], error: null });

    expect(store.claims()).toEqual([{ id: 'c1', planId: 'p1', userId: 'rider' }]);
    expect(store.nudges()).toEqual([{ recipientId: 'jake', travelDate: '2026-08-14' }]);
  });

  it('is loud while the first load is in flight (F-229)', async () => {
    expect(store.loading()).toBeTrue();
    await respond({ data: [], error: null });
    expect(store.loading()).toBeFalse();
  });

  it('re-reads quietly once a load has settled', async () => {
    await respond({ data: [row], error: null });

    void store.load();
    await settle();
    expect(store.loading()).withContext('a re-read must not unmount the board').toBeFalse();
    expect(store.plans().length).toBe(1);
    await respond({ data: [], error: null });
    expect(store.plans().length).toBe(0);
  });

  it('goes loud again after a failed load (F-218)', async () => {
    await respond({ data: [], error: null });

    void store.load();
    await settle();
    await respond({ data: null, error: { message: 'down' } });
    expect(store.loadFailed()).toBeTrue();

    void store.load();
    await settle();
    expect(store.loading()).withContext('a retry after failure is a loud load').toBeTrue();
    await respond({ data: [], error: null });
    expect(store.loadFailed()).toBeFalse();
  });
});
