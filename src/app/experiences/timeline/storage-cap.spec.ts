import { BlocksService } from '../../friends/blocks.service';
import { blocksServiceStub } from '../../../testing/store-stubs';
import { TestBed } from '@angular/core/testing';
import { MAX_EXPERIENCE_STORAGE_BYTES, TimelinePhotoStore, describeStorageCap } from './timeline-photo.store';
import { AuthService } from '../../core/auth.service';
import { SupabaseService } from '../../core/supabase.service';
import { ExperienceContext } from '../shell/experience-context';
import { SignedUrlCache } from '../shared/signed-url-cache';
import { tinyJpegFile } from '../../../testing/tiny-jpeg';

/**
 * What a member is told when a trip is out of storage (F-173).
 *
 * The database is the boundary — `media_enforce_storage_cap` refuses the insert
 * whatever this file says — so none of these are security assertions. They pin
 * the *copy*, which is the half a person actually meets, and which no probe
 * covers.
 *
 * The reason the message matters more than usual here: the trigger fires after
 * every object is already in storage (`uploadPhotos` writes storage first and
 * inserts rows in one batch at the end — F-167), so a member who gets past this
 * check loses their entire upload. This message is the difference between
 * "nothing happened and I don't know why" and "delete some photos".
 */
describe('describeStorageCap', () => {
  const MB = 1_048_576;

  it('names the limit, what is free, and what was selected', () => {
    const message = describeStorageCap(MAX_EXPERIENCE_STORAGE_BYTES - 10 * MB, 40 * MB);

    expect(message).toContain('500 MB');
    expect(message).toContain('10 MB free');
    expect(message).toContain('40 MB selected');
  });

  it('says something different when there is nothing left at all', () => {
    // "0 MB free, 40 MB selected" is arithmetic, not help. At zero the only
    // useful sentence is what to do about it.
    const message = describeStorageCap(MAX_EXPERIENCE_STORAGE_BYTES, 40 * MB);

    expect(message).toMatch(/used all 500 MB/);
    expect(message).toMatch(/delete some photos/i);
  });

  it('never reports negative free space', () => {
    // Reachable: the trigger only refuses inserts, so a trip can sit over the
    // limit if objects were written another way — the probe puts one there
    // deliberately. "−12 MB free" would read as a bug in the app.
    const message = describeStorageCap(MAX_EXPERIENCE_STORAGE_BYTES + 12 * MB, MB);

    expect(message).not.toContain('-');
    expect(message).toMatch(/used all 500 MB/);
  });

  it('offers no lever the app does not have', () => {
    // There is no way to raise this limit from inside trippy — no tier, no
    // upgrade button, no per-trip setting. Telling someone to "upgrade" or
    // "contact support" would be a dead end at the moment they are stuck.
    const message = describeStorageCap(MAX_EXPERIENCE_STORAGE_BYTES, 40 * MB);

    for (const deadEnd of [/upgrade/i, /contact/i, /support/i, /plan/i]) {
      expect(message).withContext(`message offers: ${deadEnd}`).not.toMatch(deadEnd);
    }
  });

  it('is pinned to the same number the trigger uses', () => {
    // scripts/storage-cap.test.mjs compares this constant to the SQL. This
    // asserts the constant is the one the copy is actually built from, so the
    // two checks together cover client-vs-server and constant-vs-message.
    expect(MAX_EXPERIENCE_STORAGE_BYTES).toBe(524_288_000);
    expect(describeStorageCap(0, MB)).toContain('500 MB');
  });
});

/**
 * That the pre-flight is WIRED, not merely written.
 *
 * `describeStorageCap` above is a pure function and would pass every assertion
 * in this file while nothing called it. This drives the real
 * `TimelinePhotoStore.uploadPhotos` and asserts the thing that matters: when a
 * trip is out of room, **no bytes leave the browser**. That is the entire point
 * of the client-side copy of the limit — the trigger already refuses the
 * insert, but only after every object is in storage.
 */
describe('uploadPhotos — the storage pre-flight', () => {
  let uploads: string[];
  let inserted: unknown[];

  function build(usedBytes: number, rpcError: unknown = null): TimelinePhotoStore {
    uploads = [];
    inserted = [];
    TestBed.resetTestingModule();

    const query: Record<string, unknown> = {};
    Object.assign(query, {
      select: () => query,
      eq: () => query,
      lt: () => query,
      order: () => query,
      limit: () => Promise.resolve({ data: [], error: null }),
      insert: (rows: unknown[]) => {
        inserted.push(...rows);
        return Promise.resolve({ error: null });
      },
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
              rpc: () => Promise.resolve({ data: rpcError ? null : usedBytes, error: rpcError }),
              storage: {
                from: () => ({
                  upload: (path: string) => {
                    uploads.push(path);
                    return Promise.resolve({ error: null });
                  },
                  createSignedUrls: () => Promise.resolve({ data: [], error: null }),
                }),
              },
            },
          },
        },
        { provide: AuthService, useValue: { userId: () => 'me' } },
        { provide: ExperienceContext, useValue: { experience: { id: 'exp-1', name: 'Tahoe', createdBy: 'me' } } },
        {
          provide: SignedUrlCache,
          useValue: { signMany: () => Promise.resolve(new Map()), sign: () => Promise.resolve('') },
        },
      ],
    });
    return TestBed.inject(TimelinePhotoStore);
  }

  /**
   * A REAL image, encoded by the browser.
   *
   * The first version of this helper handed `uploadPhotos` a zero-filled
   * buffer labelled image/jpeg, and the two positive assertions below failed
   * with "1 couldn't be opened by this browser" — which reads exactly like the
   * pre-flight wrongly blocking the upload. It was the fixture: the photo path
   * runs the file through `image-downscale`, which needs something a browser
   * can actually decode. Same trap the video specs already record.
   */
  /**
   * A real, decodable JPEG — COMMITTED BYTES, never encoded here (F-269).
   *
   * Encoding at test time is the fragile half: it made both video specs flake
   * on two different machines. Nothing here asserts on the picture, only that
   * a browser accepts it, so committed bytes are strictly better.
   * `scripts/spec-media-encoding.test.mjs` keeps it that way.
   */
  async function realImage(): Promise<File> {
    return tinyJpegFile('photo.jpg');
  }

  /**
   * Lets the constructor's initial load finish before a write runs.
   *
   * `TimelinePhotoStore`'s constructor fires `loadPhotos()`, and that method
   * ENDS by clearing `photoError` — its own comment says write handlers "set
   * theirs after awaiting this" (F-287). This spec never awaited it. It passed
   * anyway because `realImage()` used to ENCODE a JPEG at runtime, and that
   * latency happened to let the load land first: the ordering was satisfied by
   * accident, by the very call F-269 removed.
   *
   * With committed bytes the file arrives instantly, `uploadPhotos` set the
   * cap error, and the in-flight initial load wiped it — the assertion failed
   * reading `null`, which looks exactly like the pre-flight not firing.
   *
   * **That underlying defect is fixed (F-326):** a load now clears only an
   * error it is genuinely newer than, so this await is no longer what makes
   * the spec pass. It stays because a spec should not depend on two async
   * chains resolving in a particular order at all — which was the whole
   * lesson. One macrotask is enough; every stubbed promise resolves at once.
   */
  const initialLoadSettled = () => new Promise((resolve) => setTimeout(resolve, 0));

  it('uploads nothing when the batch would not fit', async () => {
    // Exactly at the cap, so any file at all pushes it over. The first version
    // left 1,000 bytes of headroom, which a canvas-encoded 8x8 JPEG fits inside
    // — the assertion failed for arithmetic reasons and looked like the
    // pre-flight not firing.
    const store = build(MAX_EXPERIENCE_STORAGE_BYTES);
    await initialLoadSettled();
    await store.uploadPhotos([await realImage()]);

    expect(uploads).withContext('no bytes left the browser').toEqual([]);
    expect(inserted).toEqual([]);
    expect(store.photoError()).toContain('500 MB');
  });

  it('uploads normally when it does fit', async () => {
    // The other direction, and the one that would break the product: a
    // pre-flight that refuses everything satisfies the assertion above.
    const store = build(1_000);
    await initialLoadSettled();
    await store.uploadPhotos([await realImage()]);

    expect(uploads.length).withContext('the object was uploaded').toBeGreaterThan(0);
    expect(store.photoError()).toBeNull();
  });

  it('does not block the upload when the check itself fails', async () => {
    // Deliberate: this is an optimisation on the server's answer, not a second
    // boundary. The trigger still refuses anything genuinely over the limit, so
    // letting a network blip stop someone posting their holiday photos would be
    // the worse bug.
    const store = build(0, { message: 'network' });
    await initialLoadSettled();
    await store.uploadPhotos([await realImage()]);

    expect(uploads.length).withContext('failed check must not become a gate').toBeGreaterThan(0);
  });
});
