import { DownscaleSpec, fittedSize } from '../shared/image-downscale';

/**
 * A poster frame for an uploaded video — which is also the decodability gate.
 *
 * The two are deliberately one operation. A video the browser cannot decode
 * cannot yield a frame, and a video that yields a frame can be played. That is
 * the F-147 pattern one media type up: the app refuses at upload what it would
 * otherwise store and render as a dead player, and the refusal happens at the
 * first point where the person who chose the file can be told.
 *
 * Two limits worth knowing, both recorded rather than papered over:
 *
 * - **A poster proves the file plays HERE, not everywhere.** Safari decodes
 *   HEVC in a `.mov`; Chrome on most machines does not. So an iPhone upload can
 *   pass this gate and still be a dead player for an Android viewer. Nothing on
 *   the uploader's side can know that — their browser is the only decoder in
 *   the room — which is why the store warns on `.mov` rather than pretending
 *   the gate is stronger than it is.
 *
 *   **The viewer's side now covers the other half** (F-265): `photo-detail`
 *   treats a playback failure that survives a re-signed URL as proof this
 *   browser cannot decode the file, and says so. Two checks on two machines,
 *   and neither can do the other's job — which is why both exist.
 * - **No transcode.** ffmpeg.wasm is tens of megabytes and WebCodecs is not
 *   universal, so the file is stored as recorded and the size cap does the work
 *   a transcode would have done.
 *
 * Unlike `image-downscale.ts` this needs a real `<video>` element, so it needs
 * a document — there is no OffscreenCanvas equivalent for video decode. Karma
 * runs a real Chrome, so the spec exercises this path rather than a stub.
 */

export type VideoPosterResult =
  /** A frame was decoded and encoded to JPEG. */
  | {
      readonly kind: 'encoded';
      readonly blob: Blob;
      readonly width: number;
      readonly height: number;
      /** Whole seconds, for the grid's duration pill. Null if the file did not report it. */
      readonly durationSeconds: number | null;
    }
  /**
   * The browser could not decode this video at all — a corrupt file, or a codec
   * it does not carry. The caller must refuse the upload: storing it would
   * "succeed" and render as a dead player.
   */
  | { readonly kind: 'undecodable' }
  /**
   * Decoded, but the canvas or encoder failed. The video itself is fine, so the
   * caller should still upload it and simply go without a poster — a bug in
   * here must never cost the user their video.
   */
  | { readonly kind: 'failed' };

/**
 * How long to wait for metadata and for the seek. Phone videos are large and
 * `loadedmetadata` on a 25 MB file is not instant, but a file that never fires
 * the event at all would otherwise hang the whole upload batch behind one
 * unresolved promise.
 */
const DECODE_TIMEOUT_MS = 15_000;

/**
 * Where to grab the frame. Not 0: the first frame of a phone recording is
 * routinely black or motion-blurred from the shutter press. Half-way for very
 * short clips, so a 0.15s clip still gets a real frame.
 */
function posterTime(duration: number): number {
  if (!Number.isFinite(duration) || duration <= 0) {
    return 0;
  }
  return Math.min(0.1, duration / 2);
}

export async function extractVideoPoster(file: Blob, spec: DownscaleSpec): Promise<VideoPosterResult> {
  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.preload = 'metadata';
  // Muted and playsinline so no browser treats this as an autoplay attempt;
  // some refuse to decode otherwise, which would read here as "undecodable".
  video.muted = true;
  video.playsInline = true;
  video.src = objectUrl;

  try {
    const ready = await seekToPoster(video);
    if (!ready) {
      return { kind: 'undecodable' };
    }

    const sourceWidth = video.videoWidth;
    const sourceHeight = video.videoHeight;
    if (sourceWidth === 0 || sourceHeight === 0) {
      // Metadata arrived but there are no pixels — an audio-only file, or a
      // container the browser parsed without being able to decode the stream.
      return { kind: 'undecodable' };
    }

    const { width, height } = fittedSize(sourceWidth, sourceHeight, spec.maxEdge);
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d');
    if (!context) {
      return { kind: 'failed' };
    }

    // drawImage straight from the element: a video frame is not an ImageBitmap
    // source that createImageBitmap can resample the way downscaleImage does,
    // and at poster sizes the aliasing that would cost us is not visible.
    context.drawImage(video, 0, 0, width, height);
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: spec.quality });

    return {
      kind: 'encoded',
      blob,
      width,
      height,
      durationSeconds: Number.isFinite(video.duration) ? Math.round(video.duration) : null,
    };
  } catch {
    return { kind: 'failed' };
  } finally {
    // Both, and always. An un-revoked object URL pins the entire file in
    // memory, and a batch of 25 MB videos makes that a tab crash rather than a
    // leak; clearing src stops a background fetch of a video nobody will watch.
    URL.revokeObjectURL(objectUrl);
    video.removeAttribute('src');
    video.load();
  }
}

/**
 * Resolves true once a frame is actually available to draw.
 *
 * `seeked` alone is not enough on every browser — it can fire before the frame
 * is painted — so this waits for `seeked` and then for readyState to reach
 * HAVE_CURRENT_DATA, whichever is later.
 */
function seekToPoster(video: HTMLVideoElement): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      resolve(ok);
    };

    const timer = setTimeout(() => finish(false), DECODE_TIMEOUT_MS);

    video.addEventListener('error', () => finish(false), { once: true });
    video.addEventListener(
      'loadedmetadata',
      () => {
        video.addEventListener('seeked', () => finish(video.readyState >= 2), { once: true });
        try {
          video.currentTime = posterTime(video.duration);
        } catch {
          // Some browsers throw on assigning currentTime before they are ready
          // to seek; the metadata already decoded, so take the current frame.
          finish(video.readyState >= 2);
        }
      },
      { once: true },
    );
  });
}
