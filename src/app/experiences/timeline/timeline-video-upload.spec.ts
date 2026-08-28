import { BlocksService } from '../../friends/blocks.service';
import { blocksServiceStub } from '../../../testing/store-stubs';
import { TestBed } from '@angular/core/testing';
import { TimelinePhotoStore } from './timeline-photo.store';
import { AuthService } from '../../core/auth.service';
import { SupabaseService } from '../../core/supabase.service';
import { ExperienceContext } from '../shell/experience-context';
import { SignedUrlCache } from '../shared/signed-url-cache';
import { videoFile } from '../../../testing/video-fixture';

/**
 * The video half of the upload path (F-140), against a scripted client.
 *
 * The video fixtures are REAL — genuine decodable video, recorded once and
 * committed as bytes (F-269) — and `extractVideoPoster` is deliberately not
 * stubbed. The whole point of that module is what a browser will and will not
 * decode, so a spec that fakes the decode would pass against a pipeline that
 * stores dead players.
 *
 * The fixture is webm because Chrome cannot encode mp4, and it is labelled
 * `video/mp4` on the File. That is not a cheat: browsers decode by sniffing
 * content, not by trusting the declared type, so this exercises the real
 * `video/mp4` branch of the store — which is exactly the branch that decides
 * the extension, the contentType and `media_type`.
 */
describe('timeline video upload', () => {
  let uploads: { path: string; contentType: string | undefined }[];
  let inserted: Record<string, unknown>[];

  const experience = { id: 'e1', name: 'Kyoto', members: [] };

  /**
   * The fixture is a committed WebM, not a recording made here (F-269).
   *
   * It used to be recorded per-run with MediaRecorder, which made every run
   * depend on the machine being able to ENCODE video. Two separate failures came
   * out of that — an rAF loop that never fired, then CI's Linux headless Chrome
   * producing 110 bytes from 12 explicitly requested frames while the identical
   * spec order passed locally. See src/testing/video-fixture.ts for the full
   * story; the short version is that decoding was never the fragile half.
   *
   * Still a genuine video: extractVideoPoster is deliberately not stubbed, so a
   * fixture that did not really decode would prove nothing.
   */
  function makeVideoFile(name: string, type: string): File {
    return videoFile(name, type);
  }

  function client() {
    const query: Record<string, unknown> = {};
    Object.assign(query, {
      select: () => query,
      eq: () => query,
      lt: () => query,
      order: () => query,
      limit: () => Promise.resolve({ data: [], error: null }),
      insert: (rows: Record<string, unknown>[]) => {
        inserted.push(...rows);
        return Promise.resolve({ error: null });
      },
      then: (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null }),
    });

    return {
      from: () => query,
      // The storage pre-flight (F-173). uploadPhotos asks how many bytes the
      // trip is already using before spending any bandwidth; an empty trip
      // answers 0 and every fixture here fits comfortably under the cap.
      rpc: (name: string) =>
        Promise.resolve(name === 'experience_storage_bytes' ? { data: 0, error: null } : { data: null, error: null }),
      storage: {
        from: () => ({
          upload: (path: string, _body: Blob, options?: { contentType?: string }) => {
            uploads.push({ path, contentType: options?.contentType });
            return Promise.resolve({ error: null });
          },
          createSignedUrls: () => Promise.resolve({ data: [], error: null }),
        }),
      },
    };
  }

  function build(): TimelinePhotoStore {
    TestBed.configureTestingModule({
      providers: [
        { provide: BlocksService, useValue: blocksServiceStub() },
        TimelinePhotoStore,
        { provide: SupabaseService, useValue: { client: client() } },
        { provide: AuthService, useValue: { userId: () => 'me' } },
        { provide: ExperienceContext, useValue: { experience } },
        { provide: SignedUrlCache, useValue: { signMany: () => Promise.resolve(new Map()), sign: () => Promise.resolve('') } },
      ],
    });
    return TestBed.inject(TimelinePhotoStore);
  }

  beforeEach(() => {
    uploads = [];
    inserted = [];
  });

  it('stores a video as media_type video, with the poster as its thumbnail', async () => {
    const store = build();

    await store.uploadPhotos([await makeVideoFile('clip.mp4', 'video/mp4')]);

    expect(inserted.length).toBe(1);
    expect(inserted[0]['media_type']).toBe('video');
    // Two objects: the video itself and the poster beside it, sharing an id.
    expect(uploads.length).toBe(2);
    expect(uploads[0].path).toMatch(/^e1\/[0-9a-f-]+\.mp4$/);
    expect(uploads[0].contentType).toBe('video/mp4');
    expect(uploads[1].path).toBe(uploads[0].path.replace(/\.mp4$/, '.thumb.jpg'));
    expect(uploads[1].contentType).toBe('image/jpeg');
    expect(inserted[0]['thumb_path']).toBe(uploads[1].path);
  });

  it('keeps the .mov extension and content type for an iPhone recording', async () => {
    // The extension is what a later download hands the operating system, and
    // the contentType is what the bucket's allow-list is matched against.
    const store = build();

    await store.uploadPhotos([await makeVideoFile('clip.mov', 'video/quicktime')]);

    expect(uploads[0].path).toMatch(/\.mov$/);
    expect(uploads[0].contentType).toBe('video/quicktime');
  });

  it('warns after a .mov upload that some viewers may not be able to play it', async () => {
    // The decode gate proves the file plays HERE. Nothing client-side can
    // prove it plays for an Android viewer, so the person who can still
    // re-record gets told — and it is advice, not an error.
    const store = build();

    await store.uploadPhotos([await makeVideoFile('clip.mov', 'video/quicktime')]);

    expect(store.movWarning()).toContain('Most Compatible');
    expect(store.photoError()).toBeNull();
  });

  it('says nothing about codecs after an mp4 upload', async () => {
    const store = build();

    await store.uploadPhotos([await makeVideoFile('clip.mp4', 'video/mp4')]);

    expect(store.movWarning()).toBeNull();
  });

  it('refuses an undecodable video without uploading a byte of it', async () => {
    // 25 MB saved, and the user told at the one moment they can still choose a
    // different file — rather than storing a dead player for everyone.
    const store = build();
    const junk = new File([new Uint8Array([0, 1, 2, 3, 4])], 'broken.mp4', { type: 'video/mp4' });

    await store.uploadPhotos([junk]);

    expect(uploads.length).toBe(0);
    expect(inserted.length).toBe(0);
    expect(store.photoError()).toContain("couldn't be opened");
  });

  it('skips a video over the 25MB cap, and an image over its own 15MB cap', async () => {
    // Two caps, and the file's type decides which applies — a 20 MB video is
    // fine where a 20 MB image is not.
    const store = build();
    const bigVideo = new File([new Uint8Array(26 * 1024 * 1024)], 'big.mp4', { type: 'video/mp4' });
    const bigImage = new File([new Uint8Array(16 * 1024 * 1024)], 'big.jpg', { type: 'image/jpeg' });

    await store.uploadPhotos([bigVideo, bigImage]);

    expect(uploads.length).toBe(0);
    expect(store.photoError()).toContain('2 skipped');
    expect(store.photoError()).toContain('25MB');
  });
});
