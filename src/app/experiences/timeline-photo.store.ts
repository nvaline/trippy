import { Injectable, inject, signal } from '@angular/core';
import { AuthService } from '../core/auth.service';
import { SupabaseService } from '../core/supabase.service';
import { ExperienceContext } from './experience-context';
import { RefreshGate } from './refresh-gate';

export interface TimelinePhoto {
  id: string;
  url: string;
  caption: string | null;
  storagePath: string;
  uploadedBy: string;
}

const MAX_PHOTO_BYTES = 15 * 1024 * 1024;

/**
 * Comfortably longer than any plausible session. This store lives as long as
 * ExperienceDetailComponent, which is the shell for all five tabs and is not
 * destroyed by switching between them — at the previous one-hour TTL, leaving
 * the app open on a trip page (the exact thing it's for) turned every timeline
 * thumbnail into a broken image until a full reload.
 */
export const SIGNED_URL_TTL_SECONDS = 60 * 60 * 12;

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

  private async loadPhotos(): Promise<void> {
    const experience = this.context.experience;
    if (!experience) {
      return;
    }

    this.photosLoading.set(true);
    this.photosLoadFailed.set(false);

    const { data, error } = await this.supabase.client
      .from('media')
      .select('id, storage_path, caption, uploaded_by')
      .eq('experience_id', experience.id)
      .eq('media_type', 'photo')
      .order('created_at', { ascending: false });

    if (error || !data) {
      this.photos.set([]);
      this.photosLoadFailed.set(true);
      this.photosLoading.set(false);
      return;
    }

    if (data.length === 0) {
      this.photos.set([]);
      this.photosLoading.set(false);
      return;
    }

    const { data: signedUrls, error: signError } = await this.supabase.client.storage
      .from('media')
      .createSignedUrls(
        data.map((row) => row.storage_path),
        SIGNED_URL_TTL_SECONDS,
      );

    if (signError || !signedUrls) {
      this.photos.set([]);
      this.photosLoadFailed.set(true);
      this.photosLoading.set(false);
      return;
    }

    this.photos.set(
      data
        .map((row, i) => ({
          id: row.id,
          url: signedUrls[i]?.signedUrl ?? '',
          caption: row.caption,
          storagePath: row.storage_path,
          uploadedBy: row.uploaded_by,
        }))
        .filter((photo): photo is TimelinePhoto => !!photo.url),
    );
    this.photosLoading.set(false);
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

    try {
      for (const file of files) {
        if (!file.type.startsWith('image/') || file.size > MAX_PHOTO_BYTES) {
          skipped = true;
          continue;
        }

        const ext = file.name.includes('.') ? file.name.split('.').pop() : 'jpg';
        const path = `${experience.id}/${crypto.randomUUID()}.${ext}`;

        const { error: uploadError } = await this.supabase.client.storage
          .from('media')
          .upload(path, file, { contentType: file.type });

        if (uploadError) {
          throw uploadError;
        }

        const { error: insertError } = await this.supabase.client.from('media').insert({
          experience_id: experience.id,
          uploaded_by: userId,
          storage_path: path,
          media_type: 'photo',
        });

        if (insertError) {
          throw insertError;
        }
      }

      if (skipped) {
        this.photoError.set('Some files were skipped (not an image, or over 15MB).');
      }

      await this.loadPhotos();
    } catch {
      this.photoError.set("Couldn't upload one or more photos. Try again.");
    } finally {
      this.uploadingPhotos.set(false);
    }
  }
}
