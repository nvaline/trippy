/** Target dimensions and JPEG quality for one re-encoded variant. */
export interface DownscaleSpec {
  /** Longest edge of the output, in CSS pixels. */
  readonly maxEdge: number;
  /** JPEG quality, 0–1. */
  readonly quality: number;
}

/**
 * The variant served on the photo-detail page.
 *
 * 1600px / q0.80 chosen by comparing 1:1 crops of a 4032×3024 photo at q0.70,
 * q0.80 and q0.85: q0.80 is indistinguishable from q0.85 at 1:1 and 34 KB
 * smaller, and q0.70 held up too but only on a smooth image — the headroom is
 * for photos with high-frequency detail (text on signs, foliage, patterned
 * fabric) that the comparison shot didn't have.
 *
 * Output size depends on output dimensions and quality, not on source size, so
 * a 3 MB phone photo lands at roughly the same ~175 KB as a 700 KB one. The
 * reduction against real phone photos is ~17× (F-164).
 */
export const FULL_IMAGE: DownscaleSpec = { maxEdge: 1600, quality: 0.8 };

/**
 * The variant the timeline grid serves.
 *
 * The grid is three columns, so a cell is ~113px on a 360px-wide phone; at
 * device pixel ratio 2–3 the browser paints 226–339 real pixels into it, which
 * is what 400px targets. Measured at ~19 KB against the same source photo —
 * roughly a further 9× off the 1600px variant, on the most-viewed surface in
 * the app (F-164).
 */
export const THUMBNAIL: DownscaleSpec = { maxEdge: 400, quality: 0.75 };

/**
 * A profile avatar.
 *
 * Added 2026-08-11, and the measurement that prompted it is worth keeping: the
 * single avatar in production was **1,655,807 bytes** — 3.7× the size of every
 * photo in the product combined — because `uploadAvatar` stored whatever the
 * user picked, raw. Photos went through the two specs above from the day F-164
 * landed; avatars were never wired to them.
 *
 * 256px against a largest render of `w-16`, i.e. **64 CSS pixels**, which covers
 * a 3× display with room left over. Deliberately not smaller: this is also what
 * a future larger profile header would draw from, and 256px costs ~18 KB.
 *
 * The cost that matters is not storage. `avatars` is a PUBLIC bucket, so every
 * render is egress at full size, and the free tier's 5 GB/month divided by
 * 1.58 MB is about 3,160 avatar fetches — roughly 260 loads of a dashboard
 * showing a twelve-person trip. That ceiling arrives long before the storage
 * one, and this spec removes ~99% of it.
 */
export const AVATAR: DownscaleSpec = { maxEdge: 256, quality: 0.8 };

export type DownscaleResult =
  /** Re-encoded successfully. */
  | { readonly kind: 'encoded'; readonly blob: Blob; readonly width: number; readonly height: number }
  /**
   * The browser could not decode the source at all — a corrupt file, or HEIC
   * outside Safari. Today such a file uploads "successfully" and renders as a
   * broken `<img>` for most viewers (F-147); failing the decode is the first
   * point where that can be caught and reported.
   */
  | { readonly kind: 'undecodable' }
  /**
   * Decoded, but the canvas or encoder failed. The source is a valid image, so
   * the caller should upload it unchanged rather than lose the photo — a bug
   * in here must never block an upload.
   */
  | { readonly kind: 'failed' };

/**
 * The output size that fits `maxEdge` while preserving aspect ratio. Images
 * already within the cap keep their dimensions — they are still re-encoded (see
 * `downscaleImage`), just not resized.
 */
export function fittedSize(width: number, height: number, maxEdge: number): { width: number; height: number } {
  const longest = Math.max(width, height);
  if (longest <= maxEdge) {
    return { width, height };
  }

  const scale = maxEdge / longest;
  // Round rather than floor so a 4032×3024 at maxEdge 1600 gives 1600×1200
  // exactly; clamp to 1 so an extreme aspect ratio can't produce a zero edge,
  // which OffscreenCanvas rejects.
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/**
 * Re-encodes an uploaded image to `spec` as JPEG.
 *
 * Always re-encodes, even when the source is already within `maxEdge`. Three
 * things depend on that rather than on the resize:
 *
 * - **EXIF orientation is baked in.** `createImageBitmap` ignores EXIF rotation
 *   unless asked, while the `<img>` tag that renders photos today honours it.
 *   Re-encoding an oriented bitmap makes the stored pixels match what the user
 *   saw, so orientation stops depending on the viewer.
 * - **EXIF is stripped**, including GPS. Phone photos carry the coordinates of
 *   wherever they were taken; a canvas re-encode drops all of it.
 * - The output is predictable — one format, one colour handling path.
 *
 * A small heavily-compressed source can come out slightly larger. That is
 * accepted: it is bounded, rare, and worth less than the three properties above.
 */
export async function downscaleImage(source: Blob, spec: DownscaleSpec): Promise<DownscaleResult> {
  let oriented: ImageBitmap;
  try {
    // 'from-image' applies EXIF rotation, so width/height below are the
    // dimensions as seen, not as stored — a portrait phone photo reports
    // portrait here even though its pixels are landscape plus a rotation tag.
    oriented = await createImageBitmap(source, { imageOrientation: 'from-image' });
  } catch {
    return { kind: 'undecodable' };
  }

  try {
    const { width, height } = fittedSize(oriented.width, oriented.height, spec.maxEdge);

    // Resampling via createImageBitmap rather than a scaling drawImage:
    // 'high' is a proper filtered downscale, where drawImage aliases on
    // high-frequency detail. Sourcing from the already-decoded bitmap avoids a
    // second JPEG decode; orientation is already baked in by this point.
    const resized = await createImageBitmap(oriented, { resizeWidth: width, resizeHeight: height, resizeQuality: 'high' });

    try {
      const canvas = new OffscreenCanvas(width, height);
      const context = canvas.getContext('2d');
      if (!context) {
        return { kind: 'failed' };
      }

      context.drawImage(resized, 0, 0);
      const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: spec.quality });
      return { kind: 'encoded', blob, width, height };
    } finally {
      resized.close();
    }
  } catch {
    return { kind: 'failed' };
  } finally {
    oriented.close();
  }
}
