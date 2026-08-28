import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../../core/database.types';
import { FULL_IMAGE, THUMBNAIL, downscaleImage } from '../shared/image-downscale';
import { readTakenAt } from './image-metadata';

/** The two objects one photo becomes in storage, ready for a `media` row. */
export interface PreparedPhoto {
  readonly storagePath: string;
  readonly thumbPath: string | null;
  /** From the file's own EXIF, or null when it does not say — the ordinary case. */
  readonly takenAt: Date | null;
  /**
   * Oriented, as stored — free from the decode the downscale had to do anyway.
   *
   * NULL when the encoder failed and the original was uploaded instead: that
   * path never produced a decoded bitmap, so there is nothing to report and
   * guessing from the file would be a different number than the stored pixels.
   */
  readonly width: number | null;
  readonly height: number | null;
}

export type PhotoUploadResult =
  | ({ readonly kind: 'prepared' } & PreparedPhoto)
  /**
   * The browser could not decode it — HEIC outside Safari, or a corrupt file.
   * Refused rather than uploaded, because storing it would "succeed" and then
   * render as a broken image for every viewer (F-147).
   */
  | { readonly kind: 'unreadable' }
  /** Reached storage and failed there. */
  | { readonly kind: 'failed' };

/**
 * Uploads one photo's full-size and thumbnail objects, without throwing.
 *
 * Extracted from `TimelinePhotoStore.uploadOne` when the create-experience form
 * needed to upload a cover photo before any experience shell exists — the store
 * is provided at the shell level and reads `ExperienceContext`, so it is
 * unreachable from `/experiences/new`. Nothing about the rules here was
 * experience-shell-specific; they were only *hosted* there.
 *
 * The alternative was a second copy of the downscale/upload/thumbnail rules on
 * the create form, which would have drifted the first time one of them changed
 * — and the F-164 re-encode and the F-147 decode gate are exactly the rules
 * that must not exist in two versions.
 *
 * It never throws, deliberately: a rejection would abandon a whole batch in the
 * store's case, including files already in storage.
 */
export async function uploadPhotoObjects(
  client: SupabaseClient<Database>,
  file: File,
  experienceId: string,
): Promise<PhotoUploadResult> {
  try {
    // BEFORE the downscale, and the ordering is the whole point: the canvas
    // re-encode strips EXIF — GPS included — as one of the three properties it
    // deliberately provides. Reading the one field we want here and carrying it
    // forward keeps the stored file stripped, so nothing rides along by
    // accident. Never fatal: a photo whose metadata will not parse is still a
    // photo, and null is what every row held before this existed.
    const takenAt = await readTakenAt(file);

    // Re-encode before upload: a phone photo stored at full resolution is
    // ~17× the bytes of the 1600px variant, and the timeline paints it into
    // a ~113px grid cell either way (F-164).
    const downscaled = await downscaleImage(file, FULL_IMAGE);

    if (downscaled.kind === 'undecodable') {
      return { kind: 'unreadable' };
    }

    // A canvas or encoder failure must not cost the user their photo: fall
    // back to the original, which is the behaviour before this existed.
    const encoded = downscaled.kind === 'encoded';
    const body = encoded ? downscaled.blob : file;
    const contentType = encoded ? 'image/jpeg' : file.type;
    const ext = encoded ? 'jpg' : file.name.includes('.') ? file.name.split('.').pop() : 'jpg';
    const id = crypto.randomUUID();
    const storagePath = `${experienceId}/${id}.${ext}`;

    const { error: uploadError } = await client.storage.from('media').upload(storagePath, body, { contentType });

    if (uploadError) {
      return { kind: 'failed' };
    }

    // Derived from the 1600px variant rather than the original: one less
    // full-size decode, and at a 4x reduction the source's JPEG artifacts
    // average out well below what a 400px thumbnail can show.
    const thumbnail = await downscaleImage(body, THUMBNAIL);
    let thumbPath: string | null = null;

    if (thumbnail.kind === 'encoded') {
      const candidate = `${experienceId}/${id}.thumb.jpg`;
      const { error: thumbError } = await client.storage
        .from('media')
        .upload(candidate, thumbnail.blob, { contentType: 'image/jpeg' });

      // A failed thumbnail is not a failed upload: the row is written with
      // thumb_path null and the grid falls back to the full image, exactly
      // as it does for photos predating thumbnails.
      if (!thumbError) {
        thumbPath = candidate;
      }
    }

    return {
      kind: 'prepared',
      storagePath,
      thumbPath,
      takenAt,
      width: encoded ? downscaled.width : null,
      height: encoded ? downscaled.height : null,
    };
  } catch {
    return { kind: 'failed' };
  }
}
