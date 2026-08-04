import { Injectable, computed, inject, signal } from '@angular/core';
import { AuthService } from '../core/auth.service';
import { SupabaseService } from '../core/supabase.service';
import { ExperienceContext } from './experience-context';
import { RefreshGate } from './refresh-gate';
import { fetchPage } from './page-query';
import { SignedUrlCache } from './signed-url-cache';
import { FULL_IMAGE, THUMBNAIL, downscaleImage } from './image-downscale';
import { mapWithConcurrency } from './concurrent-map';

export interface TimelinePhoto {
  id: string;
  url: string;
  /**
   * The ~400px variant for the grid. Falls back to `url` for photos uploaded
   * before thumbnails existed, which have no `thumb_path` (F-164).
   */
  thumbUrl: string;
  caption: string | null;
  storagePath: string;
  /** Null for rows predating thumbnails; both objects must be removed on delete. */
  thumbPath: string | null;
  uploadedBy: string;
  /** Raw DB `created_at`, kept as the cursor for paging older (F-163). */
  createdAt: string;
}

interface MediaRow {
  id: string;
  storage_path: string;
  thumb_path: string | null;
  caption: string | null;
  uploaded_by: string;
  created_at: string;
}

const MAX_PHOTO_BYTES = 15 * 1024 * 1024;

/**
 * How many files are processed at once.
 *
 * Three rather than a larger number because each in-flight file holds a decoded
 * bitmap while it is being re-encoded: a 12MP photo is ~48 MB decoded, so the
 * ceiling is roughly 3 × that at peak, and phones are the primary device. The
 * network is usually the bottleneck anyway — going from serial to 3-wide
 * captures most of the win (F-167).
 */
const UPLOAD_CONCURRENCY = 3;

/** What became of one file in an upload batch. */
type UploadOutcome =
  | { readonly kind: 'prepared'; readonly storagePath: string; readonly thumbPath: string | null }
  /** The browser could not decode it — HEIC outside Safari, or a corrupt file. */
  | { readonly kind: 'unreadable' }
  /** Reached storage and failed there, or failed on the database write. */
  | { readonly kind: 'failed' };

/**
 * The message for a finished batch, or null when everything worked.
 *
 * Separated out and exported because partial success has more shapes than it
 * looks: before this, any single failure threw and the user was told "couldn't
 * upload one or more photos" even when most of them had in fact uploaded.
 */
export function describeUploadOutcome(counts: { skipped: number; unreadable: number; failed: number }): string | null {
  const parts: string[] = [];

  if (counts.skipped > 0) {
    parts.push(`${counts.skipped} skipped (not an image, or over 15MB)`);
  }
  if (counts.unreadable > 0) {
    parts.push(`${counts.unreadable} couldn't be opened (HEIC isn't supported on this browser)`);
  }
  if (counts.failed > 0) {
    parts.push(`${counts.failed} failed to upload`);
  }

  if (parts.length === 0) {
    return null;
  }

  const list = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
  return `${list[0]!.toUpperCase()}${list.slice(1)}.`;
}

/**
 * The experience's photo timeline. The `media` bucket is private, so every
 * image is served through a time-limited signed URL rather than a public one.
 *
 * Provided at ExperienceDetailComponent level alongside the page's other
 * stores. Note PhotoDetailComponent does *not* share this — it's a sibling
 * route rather than a child, so it can't inject a component-provided store and
 * signs its own URLs.
 */
@Injectable()
export class TimelinePhotoStore {
  private readonly supabase = inject(SupabaseService);
  private readonly authService = inject(AuthService);
  private readonly context = inject(ExperienceContext);
  private readonly signedUrls = inject(SignedUrlCache);

  readonly photos = signal<TimelinePhoto[]>([]);
  readonly photosLoading = signal(false);
  readonly uploadingPhotos = signal(false);

  /**
   * Files finished out of files accepted, while a batch is in flight. A
   * 50-photo upload used to run for minutes under a single "Uploading…" label
   * with no sign it was progressing (F-167).
   */
  readonly uploadProgress = signal<{ done: number; total: number } | null>(null);

  /** Label for the upload button — counts only once there is more than one file. */
  readonly uploadLabel = computed(() => {
    if (!this.uploadingPhotos()) {
      return 'Add Photos';
    }
    const progress = this.uploadProgress();
    return progress && progress.total > 1 ? `Uploading ${progress.done} / ${progress.total}…` : 'Uploading…';
  });
  readonly photoError = signal<string | null>(null);
  /**
   * Set when the fetch itself failed, so the timeline can say "couldn't load"
   * instead of rendering its "No photos yet" empty state — which tells the user
   * their photos don't exist when the truth is we never managed to ask.
   */
  readonly photosLoadFailed = signal(false);

  /** Whether photos older than the oldest currently loaded exist (F-163). */
  readonly hasMore = signal(false);
  /** True while a "load more" fetch is in flight. */
  readonly loadingMore = signal(false);

  /** Raw DB `created_at` of the oldest loaded photo — the paging cursor. */
  private oldestCreatedAt: string | null = null;

  private readonly MEDIA_SELECT = 'id, storage_path, thumb_path, caption, uploaded_by, created_at';

  private readonly refreshGate = new RefreshGate(() => void this.loadPhotos());

  constructor() {
    if (this.context.experience) {
      this.loadPhotos();
      this.refreshGate.markLoaded();
    }
  }

  /**
   * Re-read on tab entry / regained visibility — see RefreshGate (F-113).
   * Also re-signs the photo URLs, which matters here: they expire.
   */
  refresh(): void {
    this.refreshGate.run();
  }

  /**
   * Loads the newest page of photos, replacing what's shown. Runs on
   * construction and on every refresh (tab entry / regained visibility), which
   * is also what re-signs the newest URLs before they expire.
   *
   * A refresh collapses any pages the user had loaded via "load more" back to
   * the newest window. For a photo grid that is a tolerable reset — unlike
   * chat's history, losing scroll depth on a tab switch is minor — and it
   * keeps the re-sign cost bounded to one page.
   */
  private async loadPhotos(): Promise<void> {
    const experience = this.context.experience;
    if (!experience) {
      return;
    }

    this.photosLoading.set(true);
    this.photosLoadFailed.set(false);

    const page = await fetchPage<MediaRow>((limit) =>
      this.supabase.client
        .from('media')
        .select(this.MEDIA_SELECT)
        .eq('experience_id', experience.id)
        .eq('media_type', 'photo')
        .order('created_at', { ascending: false })
        .limit(limit),
    );

    if (!page) {
      this.photos.set([]);
      this.photosLoadFailed.set(true);
      this.photosLoading.set(false);
      return;
    }

    const signed = await this.signRows(page.rows);
    if (!signed) {
      this.photos.set([]);
      this.photosLoadFailed.set(true);
      this.photosLoading.set(false);
      return;
    }

    this.photos.set(signed);
    this.hasMore.set(page.hasOlder);
    this.oldestCreatedAt = page.rows.at(-1)?.created_at ?? null;
    this.photosLoading.set(false);
  }

  /** Pages older photos in, appending to the grid. */
  async loadMore(): Promise<void> {
    const experience = this.context.experience;
    if (!experience || !this.hasMore() || this.loadingMore() || !this.oldestCreatedAt) {
      return;
    }

    this.loadingMore.set(true);
    try {
      const cursor = this.oldestCreatedAt;
      const page = await fetchPage<MediaRow>((limit) =>
        this.supabase.client
          .from('media')
          .select(this.MEDIA_SELECT)
          .eq('experience_id', experience.id)
          .eq('media_type', 'photo')
          .lt('created_at', cursor)
          .order('created_at', { ascending: false })
          .limit(limit),
      );

      if (!page) {
        // A failed "load more" leaves what's shown intact — it is additive, so
        // there is nothing to blank out; surfacing the error is enough.
        this.photoError.set("Couldn't load more photos. Try again.");
        return;
      }

      const signed = await this.signRows(page.rows);
      if (!signed) {
        this.photoError.set("Couldn't load more photos. Try again.");
        return;
      }

      this.photos.update((existing) => [...existing, ...signed]);
      this.hasMore.set(page.hasOlder);
      this.oldestCreatedAt = page.rows.at(-1)?.created_at ?? this.oldestCreatedAt;
    } finally {
      this.loadingMore.set(false);
    }
  }

  /**
   * Signs a window of media rows, or null if the batch sign call failed.
   *
   * Goes through SignedUrlCache so a refresh reuses the URLs it already handed
   * out: a re-signed URL is a different string, which changes every `<img>`
   * `[src]` and re-downloads the whole grid (F-165).
   */
  private async signRows(rows: MediaRow[]): Promise<TimelinePhoto[] | null> {
    if (rows.length === 0) {
      return [];
    }

    // Both variants in one batch — the cache dedupes, so this is still a single
    // request, and the grid needs the thumbnail while the photo page needs the
    // full image.
    const paths = rows.flatMap((row) => (row.thumb_path ? [row.storage_path, row.thumb_path] : [row.storage_path]));
    const urls = await this.signedUrls.signAll(paths);
    if (!urls) {
      return null;
    }

    const byPath = new Map<string, string>();
    paths.forEach((path, i) => {
      const url = urls[i];
      if (url) {
        byPath.set(path, url);
      }
    });

    return rows
      .map((row) => {
        const url = byPath.get(row.storage_path) ?? '';
        return {
          id: row.id,
          url,
          // Falls back to the full image when the row predates thumbnails, or
          // when the thumbnail object could not be signed — a missing thumb
          // should cost bytes, never a blank grid cell.
          thumbUrl: (row.thumb_path ? byPath.get(row.thumb_path) : null) ?? url,
          caption: row.caption,
          storagePath: row.storage_path,
          thumbPath: row.thumb_path,
          uploadedBy: row.uploaded_by,
          createdAt: row.created_at,
        };
      })
      .filter((photo): photo is TimelinePhoto => !!photo.url);
  }

  async uploadPhotos(files: File[]): Promise<void> {
    const experience = this.context.experience;
    const userId = this.authService.userId();
    if (!experience || !userId || files.length === 0) {
      return;
    }

    const accepted = files.filter((file) => file.type.startsWith('image/') && file.size <= MAX_PHOTO_BYTES);
    const skipped = files.length - accepted.length;

    this.uploadingPhotos.set(true);
    this.photoError.set(null);
    this.uploadProgress.set({ done: 0, total: accepted.length });

    try {
      const outcomes = await mapWithConcurrency(accepted, UPLOAD_CONCURRENCY, (file) =>
        this.uploadOne(file, experience.id),
      );

      const prepared = outcomes.filter((outcome) => outcome.kind === 'prepared');
      const unreadable = outcomes.filter((outcome) => outcome.kind === 'unreadable').length;
      let failed = outcomes.filter((outcome) => outcome.kind === 'failed').length;

      // One insert for the whole batch rather than one per file: a 500-row
      // media insert was measured at 438ms, against a round trip per row
      // (F-167). Partial success is deliberate — if 3 of 50 files failed, the
      // other 47 are already in storage and must not be discarded with them.
      if (prepared.length > 0) {
        const { error: insertError } = await this.supabase.client.from('media').insert(
          prepared.map((outcome) => ({
            experience_id: experience.id,
            uploaded_by: userId,
            storage_path: outcome.storagePath,
            thumb_path: outcome.thumbPath,
            media_type: 'photo',
          })),
        );

        if (insertError) {
          failed += prepared.length;
        }
      }

      this.photoError.set(describeUploadOutcome({ skipped, unreadable, failed }));
      await this.loadPhotos();
    } catch {
      this.photoError.set("Couldn't upload one or more photos. Try again.");
    } finally {
      this.uploadingPhotos.set(false);
      this.uploadProgress.set(null);
    }
  }

  /**
   * Uploads one file's two objects and reports what happened, without throwing:
   * a rejection here would abandon the whole batch, including files already in
   * storage.
   */
  private async uploadOne(file: File, experienceId: string): Promise<UploadOutcome> {
    try {
      // Re-encode before upload: a phone photo stored at full resolution is
      // ~17× the bytes of the 1600px variant, and the timeline paints it into
      // a ~113px grid cell either way (F-164).
      const downscaled = await downscaleImage(file, FULL_IMAGE);

      if (downscaled.kind === 'undecodable') {
        // Uploading it would "succeed" and render as a broken image for most
        // viewers, which is exactly what F-147 describes. Refusing it here is
        // the first point where the user can be told.
        return { kind: 'unreadable' };
      }

      // A canvas or encoder failure must not cost the user their photo: fall
      // back to the original, which is the behaviour before this existed.
      const encoded = downscaled.kind === 'encoded';
      const body = encoded ? downscaled.blob : file;
      const contentType = encoded ? 'image/jpeg' : file.type;
      const ext = encoded ? 'jpg' : (file.name.includes('.') ? file.name.split('.').pop() : 'jpg');
      const id = crypto.randomUUID();
      const storagePath = `${experienceId}/${id}.${ext}`;

      const { error: uploadError } = await this.supabase.client.storage
        .from('media')
        .upload(storagePath, body, { contentType });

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
        const { error: thumbError } = await this.supabase.client.storage
          .from('media')
          .upload(candidate, thumbnail.blob, { contentType: 'image/jpeg' });

        // A failed thumbnail is not a failed upload: the row is written with
        // thumb_path null and the grid falls back to the full image, exactly
        // as it does for photos predating thumbnails.
        if (!thumbError) {
          thumbPath = candidate;
        }
      }

      return { kind: 'prepared', storagePath, thumbPath };
    } catch {
      return { kind: 'failed' };
    } finally {
      this.uploadProgress.update((progress) => (progress ? { ...progress, done: progress.done + 1 } : progress));
    }
  }
}
