import { TestBed } from '@angular/core/testing';
import { AuthService } from '../../core/auth.service';
import { SupabaseService } from '../../core/supabase.service';
import { BlocksService } from '../../friends/blocks.service';
import { blocksServiceStub } from '../../../testing/store-stubs';
import { ExperienceContext } from '../shell/experience-context';
import { SignedUrlCache } from '../shared/signed-url-cache';
import { MAX_EXPERIENCE_STORAGE_BYTES, TimelinePhotoStore } from './timeline-photo.store';
import { REFRESH_MIN_INTERVAL_MS } from '../shared/refresh-gate';
import { tinyJpegFile } from '../../../testing/tiny-jpeg';

/**
 * A write's error must outlive a load that was already in flight (F-326).
 *
 * `TimelinePhotoStore`'s constructor fires `loadPhotos()` without awaiting it,
 * and that method ends by clearing `photoError`. The rule it documented —
 * *"write handlers set theirs after awaiting this"* — holds when the write
 * controls the ordering, and says nothing about a load that started EARLIER and
 * lands LATER.
 *
 * Reachable in the product on a cold tab over a poor network: the grid is still
 * loading, a member taps the camera FAB, the storage cap refuses the batch, and
 * the initial read then wipes the refusal. No message, nothing uploaded, no way
 * to tell why — the refuses-without-saying-why shape F-106 is about.
 *
 * It was invisible until F-269 removed a runtime JPEG encode from
 * `storage-cap.spec.ts`. That encode had been an unacknowledged synchronisation
 * point: it took long enough for the constructor's load to land first, so the
 * ordering was satisfied by accident. Committed bytes resolve instantly and the
 * race fell out immediately.
 *
 * These specs hold the load open deliberately rather than hoping it is slow.
 */
describe('an upload error and a load that was already running', () => {
  let store: TimelinePhotoStore;
  let releaseInitialLoad: () => void;

  function build(usedBytes: number): TimelinePhotoStore {
    TestBed.resetTestingModule();

    // The first select never settles until the spec says so, which is what
    // makes "the load was already in flight" a fact rather than a hope.
    let held: ((value: unknown) => void) | null = null;
    let selects = 0;
    releaseInitialLoad = () => held?.({ data: [], error: null });

    const query: Record<string, unknown> = {};
    Object.assign(query, {
      select: () => query,
      eq: () => query,
      lt: () => query,
      order: () => query,
      limit: () =>
        ++selects === 1
          ? new Promise((resolve) => {
              held = resolve as (value: unknown) => void;
            })
          : Promise.resolve({ data: [], error: null }),
      insert: () => Promise.resolve({ error: null }),
      then: (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null }),
    });

    TestBed.configureTestingModule({
      providers: [
        { provide: BlocksService, useValue: blocksServiceStub() },
        TimelinePhotoStore,
        {
          provide: SupabaseService,
          useValue: {
            client: {
              from: () => query,
              rpc: () => Promise.resolve({ data: usedBytes, error: null }),
              storage: {
                from: () => ({
                  upload: () => Promise.resolve({ error: null }),
                  createSignedUrls: () => Promise.resolve({ data: [], error: null }),
                }),
              },
            },
          },
        },
        { provide: AuthService, useValue: { userId: () => 'me' } },
        {
          provide: ExperienceContext,
          useValue: { experience: { id: 'exp-1', name: 'Tahoe', createdBy: 'me' } },
        },
        {
          provide: SignedUrlCache,
          useValue: { signMany: () => Promise.resolve(new Map()), sign: () => Promise.resolve('') },
        },
      ],
    });
    return TestBed.inject(TimelinePhotoStore);
  }

  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

  it('keeps a refusal raised while the first load was still running', async () => {
    // Exactly at the cap, so the batch is refused before any byte is spent.
    store = build(MAX_EXPERIENCE_STORAGE_BYTES);

    // The constructor's load is held open — this is the window.
    await store.uploadPhotos([tinyJpegFile('photo.jpg')]);
    expect(store.photoError()).withContext('the refusal was raised').toContain('500 MB');

    releaseInitialLoad();
    await flush();

    // Before F-326 the load landed here and wiped it, leaving the member with
    // nothing uploaded and nothing said.
    expect(store.photoError()).withContext('and it survived the load').toContain('500 MB');
  });

  it('still clears an error the load is genuinely newer than', async () => {
    // The other direction, and the one F-287 added the clear FOR: a stale
    // message must not outlive a read that began after it. Without this, a
    // "fix" that simply stopped clearing would satisfy the spec above and
    // silently undo F-287 — which is why it is here rather than assumed.
    //
    // It goes through `refresh()` and waits out the RefreshGate for real,
    // because that is the only path other than an upload that runs a load,
    // and `uploadPhotos` clears photoError at its START — so routing through
    // it would pass whatever the loader did, proving nothing. Two seconds is
    // the genuine gate rather than a mocked clock; jasmine.clock() leakage is
    // a documented hazard here and is not worth the risk to save one.
    store = build(0);
    releaseInitialLoad();
    await flush();

    store.photoError.set("Couldn't load more photos. Try again.");

    await new Promise((resolve) => setTimeout(resolve, REFRESH_MIN_INTERVAL_MS + 100));
    store.refresh();
    await flush();

    expect(store.photoError()).withContext('a later read retires a stale message').toBeNull();
  });
});
