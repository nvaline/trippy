import { TestBed } from '@angular/core/testing';
import { ItineraryStore } from '../itinerary/itinerary.store';
import { IdeasStore } from '../ideas/ideas.store';
import { ShoppingStore } from '../shopping/shopping.store';
import { TimelinePhotoStore } from '../timeline/timeline-photo.store';
import { ExperienceContext } from '../shell/experience-context';
import { SignedUrlCache } from './signed-url-cache';
import { SupabaseService } from '../../core/supabase.service';
import { AuthService } from '../../core/auth.service';
import { BlocksService } from '../../friends/blocks.service';
import { blocksServiceStub, itineraryStoreStub } from '../../../testing/store-stubs';

/**
 * A write's error must outlive a load that was already in flight — the
 * generation-counter contract, held for every store that has it (F-326 fixed
 * the mechanism in TimelinePhotoStore; F-327 applied it to the three siblings).
 *
 * Each store's constructor fires its load un-awaited, and each loader used to
 * END by clearing the store's error signal unconditionally. "Write handlers set
 * theirs after awaiting this" (F-287) holds when the write controls the
 * ordering — and says nothing about a load that started EARLIER and lands
 * LATER. On a slow first load, a refusal raised by a write in that window was
 * wiped: no message, nothing done, no way to tell why (F-106's shape).
 *
 * One file for all four, the `quiet-reload.spec.ts` precedent: the contract is
 * one thing, and a store that drifts from it should fail HERE, next to the
 * stores that still hold it. Errors are raised through each store's private
 * `set*Error` helper rather than by driving a full write path — the write
 * paths' own shapes belong to their own suites, and routing through the helper
 * is precisely what the helper exists to mean ("a non-loader write happened").
 * The same reach-past-visibility trade `quiet-reload.spec.ts` documents for
 * `kick()`. TimelinePhotoStore additionally has a real-write-path proof in
 * `timeline-error-survives-load.spec.ts`, which drives the storage cap.
 */
describe('write errors and loads already in flight — the generation contract', () => {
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

  function holdsTheContract(
    name: string,
    configure: () => { error: () => string | null; raise: (message: string) => void; kick: () => void },
  ): void {
    describe(name, () => {
      it('keeps an error raised while the first load was still in flight', async () => {
        const store = configure();
        await settle();

        // The constructor's load is parked — this is the window.
        store.raise('refused mid-load');
        await respond({ data: [], error: null });

        // Before the counter, the landing load wiped it here.
        expect(store.error()).withContext('the load may not retire an error newer than itself').toBe('refused mid-load');
      });

      it('still clears an error a later load is genuinely newer than', async () => {
        // The direction F-287 added the clear FOR. A "fix" that simply stopped
        // clearing would satisfy the spec above and silently undo it.
        const store = configure();
        await settle();
        await respond({ data: [], error: null });

        store.raise('stale message');
        store.kick();
        await settle();
        await respond({ data: [], error: null });

        expect(store.error()).withContext('a later read retires an error that predates it').toBeNull();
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
    const reach = store as unknown as { setItineraryError(m: string): void; loadItinerary(): Promise<void> };
    return {
      error: () => store.itineraryError(),
      raise: (m) => reach.setItineraryError(m),
      kick: () => void reach.loadItinerary(),
    };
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
    const reach = store as unknown as { setIdeasError(m: string): void; loadIdeas(): Promise<void> };
    return {
      error: () => store.ideasError(),
      raise: (m) => reach.setIdeasError(m),
      kick: () => void reach.loadIdeas(),
    };
  });

  holdsTheContract('ShoppingStore', () => {
    TestBed.configureTestingModule({
      providers: [
        ShoppingStore,
        { provide: SupabaseService, useValue: { client: deferredClient() } },
        { provide: AuthService, useValue: { userId: () => 'me' } },
        { provide: ExperienceContext, useValue: { experience } },
      ],
    });
    const store = TestBed.inject(ShoppingStore);
    const reach = store as unknown as { setActionError(m: string): void; load(): Promise<void> };
    return {
      error: () => store.actionError(),
      raise: (m) => reach.setActionError(m),
      kick: () => void reach.load(),
    };
  });

  holdsTheContract('TimelinePhotoStore (the F-326 reference)', () => {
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
    const reach = store as unknown as { setPhotoError(m: string): void; loadPhotos(): Promise<void> };
    return {
      error: () => store.photoError(),
      raise: (m) => reach.setPhotoError(m),
      kick: () => void reach.loadPhotos(),
    };
  });
});
