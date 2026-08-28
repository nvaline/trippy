import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { PhotoDetailComponent } from './photo-detail.component';
import { AuthService } from '../../core/auth.service';
import { SupabaseService } from '../../core/supabase.service';
import { ExperienceService } from '../../dashboard/experience.service';
import { SignedUrlCache } from '../shared/signed-url-cache';
import { resetHevcProbeForTesting } from '../timeline/video-codecs';

/**
 * A video that this browser cannot play (F-265), and the repair loop that
 * finding uncovered.
 *
 * **The loop is the load-bearing part of this file.** `(error)` on the
 * `<video>` calls `repairMediaUrl()`, which re-signs the storage path and
 * rebinds `[src]`. `SignedUrlCache.refresh` bounds retries *only when signing
 * fails* — and for an unplayable codec signing succeeds every time. So the
 * sequence is: error, fresh URL, reload, error, fresh URL, … for as long as the
 * page is open, one signed-URL request per turn.
 *
 * `timeline-photo.store.ts` documented the opposite guarantee ("settles into a
 * broken image rather than looping"), which held for a revoked URL and nothing
 * else. So this is tested by **counting** refreshes rather than by asserting a
 * message: a message can be added while the loop stays, and the loop is the
 * expensive half.
 *
 * The second thing it pins is the inference the bound makes possible. A
 * `MediaError.code` cannot separate "this browser has no decoder for the codec"
 * from "the source could not be fetched" — Chrome reports `SRC_NOT_SUPPORTED`
 * for both. The *sequence* can: an error that arrives again on a URL we just
 * re-signed was never about the URL.
 */
describe('photo detail — a video this browser cannot play', () => {
  let fixture: ComponentFixture<PhotoDetailComponent>;
  let refreshCalls: string[];

  const me = { id: 'me', displayName: 'Me', initials: 'ME', color: 'bg-indigo-500', role: 'member' as const };

  function photoRow(storagePath: string) {
    return {
      id: 'photo-1',
      storage_path: storagePath,
      thumb_path: 'exp-1/photo-1.thumb.jpg',
      caption: null,
      uploaded_by: 'me',
      media_type: 'video',
    };
  }

  function builder(table: string, storagePath: string) {
    const data = table === 'media' ? [photoRow(storagePath)] : [];
    const result = { data, error: null };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const self: any = {
      select: () => self,
      eq: () => self,
      order: () => self,
      limit: () => self,
      single: () => Promise.resolve({ data: data[0] ?? null, error: data.length ? null : { code: 'PGRST116' } }),
      maybeSingle: () => Promise.resolve({ data: data[0] ?? null, error: null }),
      insert: () => self,
      update: () => self,
      delete: () => self,
      then: (resolve: (value: typeof result) => unknown) => resolve(result),
    };
    return self;
  }

  async function render(storagePath = 'exp-1/photo-1.mov'): Promise<HTMLElement> {
    refreshCalls = [];
    TestBed.resetTestingModule();

    await TestBed.configureTestingModule({
      imports: [PhotoDetailComponent],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: of(new Map([
              ['id', 'exp-1'],
              ['photoId', 'photo-1'],
            ]) as never),
          },
        },
        { provide: AuthService, useValue: { userId: () => 'me', profile: signal({ display_name: 'Me' }) } },
        {
          provide: ExperienceService,
          useValue: {
            getById: () => ({ id: 'exp-1', name: 'Tahoe', createdBy: 'me', members: [me] }),
            load: () => Promise.resolve(),
          },
        },
        {
          provide: SupabaseService,
          useValue: {
            client: {
              from: (table: string) => builder(table, storagePath),
              rpc: () => Promise.resolve({ data: null, error: null }),
              channel: () => ({ on: () => ({ subscribe: () => ({}) }), subscribe: () => ({}) }),
              removeChannel: () => undefined,
            },
            rowGoneAt: signal(0),
          },
        },
        {
          provide: SignedUrlCache,
          useValue: {
            sign: (path: string) => Promise.resolve(`https://signed/${path}?v=0`),
            signAll: (paths: string[]) => Promise.resolve(paths.map((p) => `https://signed/${p}?v=0`)),
            // Signing SUCCEEDS every time, which is the whole point: the cache's
            // own give-up mark is never reached, so nothing there bounds this.
            refresh: (path: string) => {
              refreshCalls.push(path);
              return Promise.resolve(`https://signed/${path}?v=${refreshCalls.length}`);
            },
            forget: () => undefined,
            forgetExperience: () => undefined,
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(PhotoDetailComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  /** Fires `error` on the `<video>` the way a failed decode does. */
  async function videoErrors(times: number): Promise<void> {
    for (let i = 0; i < times; i++) {
      const video = (fixture.nativeElement as HTMLElement).querySelector('video');
      if (!video) {
        return;
      }
      video.dispatchEvent(new Event('error'));
      await fixture.whenStable();
      fixture.detectChanges();
    }
  }

  it('re-signs at most once, however many times the media errors', async () => {
    // Before the fix this is unbounded — ten errors, ten signed-URL requests,
    // and a real page errors for as long as it is open.
    const host = await render();

    // Guards this file: `videoErrors()` returns silently when it finds no
    // <video>, so a restructure that removed the player would make several
    // tests below pass for the wrong reason. One slide, one player.
    expect(host.querySelectorAll('video').length)
      .withContext('the viewer renders exactly one player for a single-photo sequence')
      .toBe(1);

    await videoErrors(10);

    expect(refreshCalls.filter((p) => p.endsWith('.mov')).length)
      .withContext('one repair attempt, then it settles')
      .toBe(1);
  });

  it('says the browser cannot play it, rather than leaving a dead player', async () => {
    const host = await render();
    await videoErrors(3);

    expect(host.textContent).toMatch(/can.?t play|cannot play/i);
  });

  it('keeps the poster frame on screen', async () => {
    // The one frame we do have. Dropping it would make the failure look total
    // when the app can still show something real of the moment.
    const host = await render();
    await videoErrors(3);

    expect(host.querySelector('img[src*="thumb"]')).withContext('the poster is still rendered').toBeTruthy();
  });

  it('promises no playback it cannot deliver', async () => {
    const host = await render();
    await videoErrors(3);

    for (const overpromise of [/try again later/i, /we.?ll convert/i, /processing/i]) {
      expect(host.textContent ?? '')
        .withContext(`the message promises: ${overpromise}`)
        .not.toMatch(overpromise);
    }
  });

  it('says nothing at all until a repair has already been spent', async () => {
    // The first error is far more likely to be an expired signed URL than a
    // codec — that is what F-189's repair is for. Naming HEVC on the first
    // failure would be a confident wrong answer most of the time.
    const host = await render();
    await videoErrors(1);

    expect(host.textContent ?? '').not.toMatch(/can.?t play|cannot play/i);
    expect(host.querySelector('video')).withContext('still trying').toBeTruthy();
  });

  describe('what it blames', () => {
    afterEach(() => resetHevcProbeForTesting());

    it('names HEVC for a .mov when this browser has no decoder for it', async () => {
      resetHevcProbeForTesting(false);
      const host = await render('exp-1/photo-1.mov');
      await videoErrors(3);

      expect(host.textContent).toMatch(/HEVC/);
      expect(host.textContent).withContext('and the one lever anyone has').toMatch(/Most Compatible/i);
    });

    it('stays generic for a .mov when the browser DOES decode HEVC', async () => {
      // Then HEVC is not the explanation and saying so would send the uploader
      // to change a camera setting that was never the problem.
      resetHevcProbeForTesting(true);
      const host = await render('exp-1/photo-1.mov');
      await videoErrors(3);

      expect(host.textContent).toMatch(/can.?t play/i);
      expect(host.textContent).not.toMatch(/HEVC/);
    });

    it('stays generic for an mp4, whatever the browser supports', async () => {
      resetHevcProbeForTesting(false);
      const host = await render('exp-1/photo-1.mp4');
      await videoErrors(3);

      expect(host.textContent).toMatch(/can.?t play/i);
      expect(host.textContent).not.toMatch(/HEVC/);
    });
  });
});
