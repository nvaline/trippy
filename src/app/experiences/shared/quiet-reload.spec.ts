import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ItineraryStore } from '../itinerary/itinerary.store';
import { IdeasStore } from '../ideas/ideas.store';
import { TimelinePhotoStore } from '../timeline/timeline-photo.store';
import { ExperienceService } from '../../dashboard/experience.service';
import { BlocksService } from '../../friends/blocks.service';
import { ExperienceContext } from '../shell/experience-context';
import { SignedUrlCache } from './signed-url-cache';
import { SupabaseService } from '../../core/supabase.service';
import { AuthService } from '../../core/auth.service';
import { blocksServiceStub, itineraryStoreStub } from '../../../testing/store-stubs';

/**
 * The loud/quiet loading contract, held for every store that has it.
 *
 * `loading` means "fetching with nothing trustworthy to show", not "fetching":
 * a re-read keeps the rows already on screen and swaps them in one pass, so
 * tab entry, the F-290 pre-confirm check and post-mutation reconciles stop
 * blinking whole surfaces into skeletons. Loud stays loud in exactly two
 * cases — the first-ever load (an empty store would render results built from
 * nothing, F-229) and a re-read after a FAILED one (the failure marker must
 * not be swapped for the stale rows it warns about, F-218).
 *
 * One file for all five, because the contract is one thing: a store that
 * drifts from it should fail HERE, next to the stores that still hold it.
 * ExpensesStore's copy of these assertions lives in
 * expenses-store-derived.spec.ts, where its real-store harness already was.
 *
 * Every component suite stubs the loading signals, so only real stores over a
 * DEFERRED fetch can hold any of this.
 */
describe('quiet re-reads — the loud/quiet loading contract', () => {
  const settle = async () => {
    for (let i = 0; i < 6; i++) await Promise.resolve();
  };

  let pending: ((value: unknown) => void)[];

  /** Every builder method returns itself; awaiting it parks until respond(). */
  function deferredClient(): { from: () => unknown } {
    const query: Record<string, unknown> = {};
    Object.assign(query, {
      select: () => query,
      eq: () => query,
      order: () => query,
      limit: () => query,
      then: (resolve: (value: unknown) => unknown) => {
        pending.push(resolve as (value: unknown) => void);
      },
    });
    return { from: () => query };
  }

  async function respond(response: { data: unknown; error: unknown }): Promise<void> {
    expect(pending.length).withContext('a fetch should be in flight').toBeGreaterThan(0);
    pending.shift()!(response);
    await settle();
  }

  beforeEach(() => {
    pending = [];
  });

  /**
   * The three clauses every store must satisfy. `data` is always an empty
   * list — the contract is about the flags, and rows would only drag each
   * store's select shape into a file that is not about shapes.
   */
  function holdsTheContract(
    name: string,
    configure: () => { loading: () => boolean; kick: () => void },
  ): void {
    describe(name, () => {
      it('is loud while the first load is in flight (F-229)', async () => {
        const store = configure();
        await settle();
        expect(store.loading()).toBeTrue();

        await respond({ data: [], error: null });
        expect(store.loading()).toBeFalse();
      });

      it('re-reads quietly once a load has settled', async () => {
        const store = configure();
        await settle();
        await respond({ data: [], error: null });

        store.kick();
        await settle();
        expect(store.loading()).withContext('a re-read must not unmount the surface').toBeFalse();
        await respond({ data: [], error: null });
      });

      it('goes loud again after a failed load (F-218)', async () => {
        const store = configure();
        await settle();
        await respond({ data: [], error: null });

        store.kick();
        await settle();
        await respond({ data: null, error: { message: 'down' } });

        store.kick();
        await settle();
        expect(store.loading()).withContext('a retry after failure is a loud load').toBeTrue();
        await respond({ data: [], error: null });
        expect(store.loading()).toBeFalse();
      });
    });
  }

  const experience = { id: 'e1', name: 'Kyoto', members: [] };

  holdsTheContract('ItineraryStore', () => {
    TestBed.configureTestingModule({
      providers: [
        ItineraryStore,
        { provide: SupabaseService, useValue: { client: deferredClient() } },
        { provide: AuthService, useValue: { userId: () => 'me' } },
        { provide: ExperienceContext, useValue: { experience } },
      ],
    });
    const store = TestBed.inject(ItineraryStore);
    // The loader is private and refresh() is gate-swallowed for 2s after
    // construction — reaching past visibility is the same trade the password
    // sheet's control spec makes, and what it reaches for is the real method.
    const kick = () => void (store as unknown as { loadItinerary(): Promise<void> }).loadItinerary();
    return { loading: () => store.itineraryLoading(), kick };
  });

  holdsTheContract('IdeasStore', () => {
    TestBed.configureTestingModule({
      providers: [
        IdeasStore,
        { provide: SupabaseService, useValue: { client: deferredClient() } },
        { provide: AuthService, useValue: { userId: () => 'me' } },
        { provide: ExperienceContext, useValue: { experience } },
        { provide: ItineraryStore, useValue: itineraryStoreStub() },
        { provide: BlocksService, useValue: blocksServiceStub() },
      ],
    });
    const store = TestBed.inject(IdeasStore);
    const kick = () => void (store as unknown as { loadIdeas(): Promise<void> }).loadIdeas();
    return { loading: () => store.ideasLoading(), kick };
  });

  holdsTheContract('TimelinePhotoStore', () => {
    TestBed.configureTestingModule({
      providers: [
        TimelinePhotoStore,
        { provide: SupabaseService, useValue: { client: deferredClient() } },
        { provide: AuthService, useValue: { userId: () => 'me' } },
        { provide: ExperienceContext, useValue: { experience } },
        { provide: SignedUrlCache, useValue: { signAll: () => Promise.resolve(new Map()) } },
        { provide: BlocksService, useValue: blocksServiceStub() },
      ],
    });
    const store = TestBed.inject(TimelinePhotoStore);
    const kick = () => void (store as unknown as { loadPhotos(): Promise<void> }).loadPhotos();
    return { loading: () => store.photosLoading(), kick };
  });

  holdsTheContract('ExperienceService (the dashboard skeletons)', () => {
    TestBed.configureTestingModule({
      providers: [
        ExperienceService,
        { provide: SupabaseService, useValue: { client: deferredClient() } },
        { provide: AuthService, useValue: { userId: signal('me') } },
        { provide: SignedUrlCache, useValue: { signAll: () => Promise.resolve(new Map()) } },
      ],
    });
    const store = TestBed.inject(ExperienceService);
    return { loading: () => store.loading(), kick: () => void store.load() };
  });

  holdsTheContract('BlocksService (the profile sheet)', () => {
    TestBed.configureTestingModule({
      providers: [
        BlocksService,
        { provide: SupabaseService, useValue: { client: deferredClient() } },
        { provide: AuthService, useValue: { userId: signal('me') } },
      ],
    });
    const store = TestBed.inject(BlocksService);
    return { loading: () => store.loading(), kick: () => void store.load() };
  });

  it('ExperienceService still dedupes concurrent loads — the job `loading` used to moonlight as', async () => {
    // The old guard was `if (this._loading()) return` — quiet re-reads leave
    // that flag false, so without its own in-flight flag a double-click (or a
    // gate refresh racing a manual one) would fire two fetches whose responses
    // race each other into the signal.
    TestBed.configureTestingModule({
      providers: [
        ExperienceService,
        { provide: SupabaseService, useValue: { client: deferredClient() } },
        { provide: AuthService, useValue: { userId: signal('me') } },
        { provide: SignedUrlCache, useValue: { signAll: () => Promise.resolve(new Map()) } },
      ],
    });
    const store = TestBed.inject(ExperienceService);
    await settle();
    expect(pending.length).toBe(1);

    void store.load();
    void store.load();
    await settle();
    expect(pending.length).withContext('concurrent load() calls must collapse into one fetch').toBe(1);

    await respond({ data: [], error: null });
    // And once it settles, the next call fetches again — quietly.
    void store.load();
    await settle();
    expect(pending.length).toBe(1);
    await respond({ data: [], error: null });
  });
});
