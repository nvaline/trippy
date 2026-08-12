import { TestBed } from '@angular/core/testing';
import { TimelinePhotoStore } from './timeline-photo.store';
import { AuthService } from '../core/auth.service';
import { SupabaseService } from '../core/supabase.service';
import { ExperienceContext } from './experience-context';
import { SignedUrlCache } from './signed-url-cache';

/**
 * The video half of the upload path (F-140), against a scripted client.
 *
 * The video fixtures are REAL — recorded in the browser with `MediaRecorder` —
 * and `extractVideoPoster` is deliberately not stubbed. The whole point of
 * that module is what a browser will and will not decode, so a spec that fakes
 * the decode would pass against a pipeline that stores dead players.
 *
 * The recording is webm because Chrome cannot encode mp4, and it is labelled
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
   * A real, decodable WebM — with frames emitted ON DEMAND rather than by the
   * browser's frame scheduler.
   *
   * This used to paint inside a `requestAnimationFrame` loop for 400ms, and that
   * made the fixture's output depend on whether the page was being composited.
   * **rAF is not a clock**: it is tied to frame production, and it fires ZERO
   * times when the page is not being painted — measured directly, 0 callbacks in
   * a full second on a hidden tab.
   *
   * Starve it and the chain runs: few or no paints in the window, MediaRecorder
   * emits a near-empty file (measured at **110 bytes**), `<video>` never fires
   * `loadedmetadata` on it and sits at `readyState 0`, `seekToPoster` waits its
   * full 15s timeout, and Jasmine gives up at 5s. The spec fails having exercised
   * nothing, and the product behaved correctly throughout — refusing an
   * undecodable video is exactly what the decode gate is for (F-269).
   *
   * `captureStream(0)` plus `requestFrame()` removes the scheduler from the
   * picture: frames appear because this asks for them, in a loop that cannot be
   * starved, so the file is the same on a busy CI runner as on an idle laptop.
   */
  async function makeVideoFile(name: string, type: string, frames = 12): Promise<File> {
    const canvas = document.createElement('canvas');
    canvas.width = 160;
    canvas.height = 120;
    const context = canvas.getContext('2d')!;

    // 0 fps: the track produces a frame only when asked, never on a timer.
    const stream = canvas.captureStream(0);
    const [track] = stream.getVideoTracks() as (CanvasCaptureMediaStreamTrack | MediaStreamTrack)[];
    const recorder = new MediaRecorder(stream, { mimeType: 'video/webm' });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (event) => chunks.push(event.data);
    const stopped = new Promise<void>((resolve) => {
      recorder.onstop = () => resolve();
    });
    recorder.start();

    for (let frame = 0; frame < frames; frame++) {
      context.fillStyle = `hsl(${Math.round((frame / frames) * 360)}, 70%, 50%)`;
      context.fillRect(0, 0, 160, 120);
      (track as CanvasCaptureMediaStreamTrack).requestFrame?.();
      // A macrotask between frames so the recorder's encoder can run. Bounded
      // and scheduler-independent, unlike the rAF loop this replaces.
      await new Promise<void>((resolve) => setTimeout(resolve, 8));
    }

    recorder.stop();
    await stopped;
    stream.getTracks().forEach((track) => track.stop());

    const file = new File(chunks, name, { type });

    // A starved fixture used to fail five seconds later, inside the product,
    // with an async timeout that named nothing. Fail here instead, saying what
    // actually went wrong: measured, an empty recording is ~110 bytes.
    if (file.size < 1000) {
      throw new Error(
        `video fixture produced only ${file.size} bytes from ${frames} frames — ` +
          'the recording is effectively empty, so any failure below is the fixture, not the product',
      );
    }

    return file;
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
