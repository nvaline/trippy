import { Injectable, inject, signal } from '@angular/core';
import { AuthService } from '../core/auth.service';
import { SupabaseService } from '../core/supabase.service';
import { ExperienceContext } from './experience-context';
import { RefreshGate } from './refresh-gate';
import { fetchPage } from './page-query';
import { SignedUrlCache } from './signed-url-cache';
import { FULL_IMAGE, THUMBNAIL, downscaleImage } from './image-downscale';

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

    this.uploadingPhotos.set(true);
    this.photoError.set(null);
    let skipped = false;
    let unreadable = false;

    try {
      for (const file of files) {
        if (!file.type.startsWith('image/') || file.size > MAX_PHOTO_BYTES) {
          skipped = true;
          continue;
        }

        // Re-encode before upload: a phone photo stored at full resolution is
        // ~17× the bytes of the 1600px variant, and the timeline paints it into
        // a ~130px grid cell either way (F-164).
        const downscaled = await downscaleImage(file, FULL_IMAGE);

        if (downscaled.kind === 'undecodable') {
          // Uploading it would "succeed" and render as a broken image for most
          // viewers, which is exactly what F-147 describes. Refusing it here is
          // the first point where the user can be told.
          unreadable = true;
          continue;
        }

        // A canvas or encoder failure must not cost the user their photo: fall
        // back to the original, which is the behaviour before this existed.
        const encoded = downscaled.kind === 'encoded';
        const body = encoded ? downscaled.blob : file;
        const contentType = encoded ? 'image/jpeg' : file.type;
        const ext = encoded ? 'jpg' : (file.name.includes('.') ? file.name.split('.').pop() : 'jpg');
        const id = crypto.randomUUID();
        const path = `${experience.id}/${id}.${ext}`;

        const { error: uploadError } = await this.supabase.client.storage
          .from('media')
          .upload(path, body, { contentType });

        if (uploadError) {
          throw uploadError;
        }

        // Derived from the 1600px variant rather than the original: one less
        // full-size decode, and at a 4x reduction the source's JPEG artifacts
        // average out well below what a 400px thumbnail can show.
        const thumbnail = await downscaleImage(body, THUMBNAIL);
        let thumbPath: string | null = null;

        if (thumbnail.kind === 'encoded') {
          const candidate = `${experience.id}/${id}.thumb.jpg`;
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

        const { error: insertError } = await this.supabase.client.from('media').insert({
          experience_id: experience.id,
          uploaded_by: userId,
          storage_path: path,
          thumb_path: thumbPath,
          media_type: 'photo',
        });

        if (insertError) {
          throw insertError;
        }
      }

      if (skipped || unreadable) {
        this.photoError.set(
          unreadable && skipped
            ? "Some files were skipped (not an image, or over 15MB), and some couldn't be opened."
            : unreadable
              ? "Some files couldn't be opened. HEIC photos aren't supported on this browser — try JPEG or PNG."
              : 'Some files were skipped (not an image, or over 15MB).',
        );
      }

      await this.loadPhotos();
    } catch {
      this.photoError.set("Couldn't upload one or more photos. Try again.");
    } finally {
      this.uploadingPhotos.set(false);
    }
  }
}
