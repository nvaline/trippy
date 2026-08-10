import { THUMBNAIL } from './image-downscale';
import { extractVideoPoster } from './video-poster';

/**
 * Karma runs a real Chrome, so these drive a real `<video>` decode rather than
 * a stub. That is the whole point of the module: what a browser will and will
 * not decode is exactly the behaviour no fake reproduces, and getting it wrong
 * means storing a video that renders as a dead player (F-140/F-147's shape).
 *
 * The fixture is a genuine video recorded in the browser via `MediaRecorder`
 * over a canvas stream. It is webm/vp8 rather than mp4, because Chrome cannot
 * *encode* mp4 — which does not weaken the test: the module never inspects a
 * container, it asks the browser to decode one, and the branch under test is
 * "did a frame come out".
 */
describe('video poster', () => {
  /** A real, decodable video of the given size and duration. */
  async function makeVideo(width: number, height: number, ms = 400): Promise<Blob> {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d')!;
    const stream = canvas.captureStream(30);
    const recorder = new MediaRecorder(stream, { mimeType: 'video/webm' });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (event) => chunks.push(event.data);

    const stopped = new Promise<void>((resolve) => {
      recorder.onstop = () => resolve();
    });
    recorder.start();

    // Paint distinct frames: a recorder over a static canvas can produce a
    // stream with no decodable content on some builds.
    const started = performance.now();
    await new Promise<void>((resolve) => {
      const paint = () => {
        const t = (performance.now() - started) / ms;
        context.fillStyle = `hsl(${Math.round(t * 360)}, 70%, 50%)`;
        context.fillRect(0, 0, width, height);
        context.fillStyle = '#ffffff';
        context.fillRect((t * width) % width, height / 3, width / 6, height / 3);
        if (performance.now() - started < ms) {
          requestAnimationFrame(paint);
        } else {
          resolve();
        }
      };
      paint();
    });

    recorder.stop();
    await stopped;
    stream.getTracks().forEach((track) => track.stop());
    return new Blob(chunks, { type: 'video/webm' });
  }

  it('produces a poster from a decodable video', async () => {
    const result = await extractVideoPoster(await makeVideo(320, 240), THUMBNAIL);

    expect(result.kind).toBe('encoded');
    if (result.kind !== 'encoded') {
      return;
    }
    expect(result.blob.type).toBe('image/jpeg');
    expect(result.blob.size).toBeGreaterThan(0);
    expect(result.width).toBe(320);
    expect(result.height).toBe(240);
  });

  it('fits the poster to the thumbnail spec, keeping aspect ratio', async () => {
    // 800x400 is over THUMBNAIL's 400px edge, so it must come back halved
    // rather than at source size — the poster is a grid thumbnail, and paying
    // full frame size for it would undo F-164 for every video.
    const result = await extractVideoPoster(await makeVideo(800, 400), THUMBNAIL);

    expect(result.kind).toBe('encoded');
    if (result.kind !== 'encoded') {
      return;
    }
    expect(result.width).toBe(400);
    expect(result.height).toBe(200);
  });

  it('reports the duration for the grid pill', async () => {
    const result = await extractVideoPoster(await makeVideo(160, 120, 600), THUMBNAIL);

    expect(result.kind).toBe('encoded');
    if (result.kind !== 'encoded') {
      return;
    }
    // Rounded whole seconds; a sub-second clip is 0 or 1, and either is a
    // number rather than the null that means "the file did not say".
    expect(result.durationSeconds).not.toBeNull();
    expect(result.durationSeconds).toBeGreaterThanOrEqual(0);
  });

  it('refuses a file the browser cannot decode', async () => {
    // The gate that matters. Storing this would "succeed" and render as a dead
    // player for every viewer — F-147's shape, one media type up.
    const garbage = new Blob([new Uint8Array([0x00, 0x01, 0x02, 0x03, 0x04])], { type: 'video/mp4' });

    expect((await extractVideoPoster(garbage, THUMBNAIL)).kind).toBe('undecodable');
  });

  it('refuses an empty file rather than hanging on it', async () => {
    const empty = new Blob([], { type: 'video/mp4' });

    expect((await extractVideoPoster(empty, THUMBNAIL)).kind).toBe('undecodable');
  });

  it('revokes the object URL, on the success path and the failure path', async () => {
    // A 25 MB video pinned by an un-revoked object URL is a tab crash across a
    // batch, not a leak — and the failure path is the one that gets forgotten.
    const created: string[] = [];
    const revoked: string[] = [];
    const createSpy = spyOn(URL, 'createObjectURL').and.callFake((source: Blob | MediaSource) => {
      const url = (createSpy as unknown as { and: { originalFn: typeof URL.createObjectURL } }).and.originalFn(
        source as Blob,
      );
      created.push(url);
      return url;
    });
    spyOn(URL, 'revokeObjectURL').and.callFake((url: string) => {
      revoked.push(url);
    });

    await extractVideoPoster(await makeVideo(160, 120), THUMBNAIL);
    await extractVideoPoster(new Blob([new Uint8Array([1, 2, 3])], { type: 'video/mp4' }), THUMBNAIL);

    expect(created.length).toBe(2);
    expect(revoked).toEqual(created);
  });
});
