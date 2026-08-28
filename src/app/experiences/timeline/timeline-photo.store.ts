import { Injectable, computed, inject, signal } from '@angular/core';
import { AuthService } from '../../core/auth.service';
import { SupabaseService } from '../../core/supabase.service';
import { ExperienceContext } from '../shell/experience-context';
import { RefreshGate } from '../shared/refresh-gate';
import { fetchPage } from '../shared/page-query';
import { SignedUrlCache } from '../shared/signed-url-cache';
import { THUMBNAIL } from '../shared/image-downscale';
import { uploadPhotoObjects } from './photo-upload';
import { extractVideoPoster } from './video-poster';
import { toMediaType } from '../../core/db-enums';
import { mapWithConcurrency } from '../shared/concurrent-map';
import { describeWriteError, isStaleStateError } from '../../core/supabase-error';
import { BlocksService } from '../../friends/blocks.service';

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
  /**
   * Photo or video. The timeline is one chronological stream of both — that
   * is what MVP item 2 promises, and a separate video tab would be a different
   * feature. The grid distinguishes them with a badge, not a section.
   */
  mediaType: 'photo' | 'video';
}

interface MediaRow {
  id: string;
  storage_path: string;
  thumb_path: string | null;
  caption: string | null;
  uploaded_by: string;
  created_at: string;
  media_type: string;
  /** From the file's EXIF; null for video, screenshots and every older row. */
  taken_at: string | null;
  /** coalesce(taken_at, created_at), generated. The order AND the cursor. */
  sort_at: string;
  width: number | null;
  height: number | null;
}

const MAX_PHOTO_BYTES = 15 * 1024 * 1024;

/**
 * 25 MB — about 22 seconds of iPhone 1080p at ~1.1 MB/s.
 *
 * A storage decision, not a comfort one: free tier is 1 GB and a downscaled
 * photo costs ~194 kB (F-164), so 25 MB x 40 videos IS the whole tier, and
 * egress bites first at 5 GB/month. The bucket enforces the same number — this
 * one exists so the refusal happens before 25 MB goes over the wire.
 *
 * Separate from MAX_PHOTO_BYTES deliberately. The bucket's limit is per bucket
 * rather than per MIME type, so raising it for video nominally raised it for
 * images too; keeping the image cap at 15 MB here is what stops that widening
 * from reaching the normal path.
 */
const MAX_VIDEO_BYTES = 25 * 1024 * 1024;

/** What the bucket accepts, mirrored so the client refuses before uploading. */
const VIDEO_TYPES = ['video/mp4', 'video/quicktime'];

function isVideo(file: File): boolean {
  return VIDEO_TYPES.includes(file.type);
}

/**
 * Whether this file is one we will attempt at all — and at what size.
 *
 * Videos and images have different ceilings, so "is it small enough" cannot be
 * asked without first asking "what is it".
 */
function isAcceptable(file: File): boolean {
  if (isVideo(file)) {
    return file.size <= MAX_VIDEO_BYTES;
  }
  return file.type.startsWith('image/') && file.size <= MAX_PHOTO_BYTES;
}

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
  | {
      readonly kind: 'prepared';
      readonly storagePath: string;
      readonly thumbPath: string | null;
      readonly mediaType: 'photo' | 'video';
      /**
       * Capture time and size, for photos that carried them. Video gets neither:
       * there is no re-encode on that path to decode from, and its container
       * keeps metadata somewhere EXIF parsing cannot reach. Both fall back at
       * the database — sort_at coalesces to the upload time.
       */
      readonly takenAt: Date | null;
      readonly width: number | null;
      readonly height: number | null;
    }
  /**
   * The browser could not decode it — HEIC outside Safari, a corrupt file, or
   * a video in a codec this browser does not carry. Refused rather than
   * uploaded, because storing it would "succeed" and then render as a broken
   * image or a dead player for every viewer (F-147).
   */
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
/**
 * The per-experience storage ceiling (F-173), mirrored from SQL.
 *
 * The database is the boundary — `media_enforce_storage_cap` refuses the insert
 * whatever the client believes. This copy exists so the refusal can happen
 * *before* half a gigabyte goes over the wire, because the trigger fires after
 * the objects are already uploaded: `uploadPhotos` writes storage first and
 * inserts rows in one batch at the end (F-167), so a server-side refusal costs
 * the user their entire upload and leaves orphans for the sweeper.
 *
 * Two copies of a number is a drift risk, and it is accepted deliberately here
 * because the alternative — asking the server what the limit is — is a round
 * trip to learn a constant. `scripts/storage-cap.test.mjs` pins them together.
 */
export const MAX_EXPERIENCE_STORAGE_BYTES = 524_288_000;

/**
 * What to say when a batch will not fit. Named rather than inlined so the spec
 * asserts the copy rather than a substring of it.
 */
export function describeStorageCap(usedBytes: number, incomingBytes: number): string {
  const mb = (bytes: number) => Math.round(bytes / 1_048_576);
  const remaining = Math.max(0, MAX_EXPERIENCE_STORAGE_BYTES - usedBytes);
  // Says what is true and what to do about it. There is no way to raise the
  // limit from inside the app, so offering one would be a dead end; deleting
  // photos is the lever a member actually has.
  return remaining === 0
    ? `This trip has used all ${mb(MAX_EXPERIENCE_STORAGE_BYTES)} MB of its storage. Delete some photos or videos to add more.`
    : `That would put this trip over its ${mb(MAX_EXPERIENCE_STORAGE_BYTES)} MB storage limit — ${mb(remaining)} MB free, ${mb(incomingBytes)} MB selected.`;
}

export function describeUploadOutcome(counts: { skipped: number; unreadable: number; failed: number }): string | null {
  const parts: string[] = [];

  if (counts.skipped > 0) {
    parts.push(`${counts.skipped} skipped (photos must be under 15MB, videos under 25MB)`);
  }
  if (counts.unreadable > 0) {
    parts.push(`${counts.unreadable} couldn't be opened by this browser`);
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
  private readonly blocks = inject(BlocksService);

  /** Every loaded photo, blocked uploaders included — private, see `photos`. */
  private readonly allPhotos = signal<TimelinePhoto[]>([]);

  /**
   * What the timeline renders: loaded photos minus blocked uploaders (AS-10).
   * A computed so a block landing mid-session empties their tiles from an
   * open grid instantly. Paging state (`hasMore`, the cursor) stays keyed on
   * the RAW list — a filtered view must not change which rows have been
   * fetched.
   */
  readonly photos = computed(() => {
    const blocked = this.blocks.blockedIds();
    if (blocked.size === 0) {
      return this.allPhotos();
    }
    return this.allPhotos().filter((photo) => !blocked.has(photo.uploadedBy));
  });
  /**
   * Photos already given their one repair attempt. See `repairPhotoUrl` — this
   * is the bound the signed-URL cache's own guard does not provide, because
   * that one only fires when signing itself fails.
   */
  private readonly repairedPhotoIds = new Set<string>();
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
      return 'Add Media';
    }
    const progress = this.uploadProgress();
    return progress && progress.total > 1 ? `Uploading ${progress.done} / ${progress.total}…` : 'Uploading…';
  });
  readonly photoError = signal<string | null>(null);

  /**
   * Bumped by every write to `photoError` that is NOT a loader clearing up
   * after itself (F-326).
   *
   * `loadPhotos` reads it before its first await and clears the error only if
   * it has not moved — so a load may retire an error that PREDATES it, and
   * may never retire one raised while it was in flight. A later load still
   * clears a stale "Couldn't load more photos", which is what F-287 wanted;
   * an earlier one can no longer swallow the refusal a member is waiting to
   * read.
   *
   * A counter rather than a boolean because loads overlap: two in flight
   * would each have to know whether the OTHER had been superseded, and a
   * flag cannot say that.
   */
  private errorGeneration = 0;

  /** Every non-loader write. See `errorGeneration`. */
  private setPhotoError(message: string | null): void {
    this.errorGeneration++;
    this.photoError.set(message);
  }

  /**
   * Set after a SUCCESSFUL `.mov` upload — advice, not a failure, which is why
   * it is not folded into photoError. See uploadPhotos for why it exists.
   */
  readonly movWarning = signal<string | null>(null);
  /**
   * Set when the fetch itself failed, so the timeline can say "couldn't load"
   * instead of rendering its "No photos yet" empty state — which tells the user
   * their photos don't exist when the truth is we never managed to ask.
   */
  readonly photosLoadFailed = signal(false);

  /**
   * Re-sign one photo's URL after its `<img>` failed to load, and swap the new
   * URL into the list so the binding actually changes.
   *
   * This is what lets SIGNED_URL_TTL_SECONDS be an hour instead of twelve
   * (F-189): an expired URL used to mean a broken thumbnail until a full
   * reload, so the TTL had to outlive any plausible sitting-on-the-page.
   *
   * **One attempt per photo, and that bound lives here** — which is a
   * correction to what this comment used to say. It claimed
   * `SignedUrlCache.refresh`'s own guard was enough, and that guard fires only
   * when *signing* fails: a viewer who has lost access, and nothing else. Every
   * other reason an element can fail to load — an object deleted out from under
   * a valid signature, a codec this browser has no decoder for — signs
   * perfectly, rebinds `[src]`, reloads, fails, and asks for another signature.
   * Measured on the detail page before this was added: ten `error` events, ten
   * signed-URL requests, unbounded for as long as the page stayed open (F-265).
   *
   * Both the full URL and the thumbnail are repaired together, since the grid
   * and the detail page read different ones.
   */
  async repairPhotoUrl(photoId: string): Promise<void> {
    const photo = this.allPhotos().find((candidate) => candidate.id === photoId);
    if (!photo || this.repairedPhotoIds.has(photoId)) {
      return;
    }
    this.repairedPhotoIds.add(photoId);

    const [url, thumbUrl] = await Promise.all([
      this.signedUrls.refresh(photo.storagePath),
      photo.thumbPath ? this.signedUrls.refresh(photo.thumbPath) : Promise.resolve(null),
    ]);

    if (!url && !thumbUrl) {
      return;
    }

    this.allPhotos.update((photos) =>
      photos.map((candidate) =>
        candidate.id === photoId
          ? {
              ...candidate,
              url: url ?? candidate.url,
              // Same fallback rule as the loader: a video with no poster must
              // not be handed its own mp4 to render in an <img>.
              thumbUrl: thumbUrl ?? (url && candidate.mediaType !== 'video' ? url : candidate.thumbUrl),
            }
          : candidate,
      ),
    );
  }

  /** Whether photos older than the oldest currently loaded exist (F-163). */
  readonly hasMore = signal(false);
  /** True while a "load more" fetch is in flight. */
  readonly loadingMore = signal(false);

  /** Raw DB `created_at` of the oldest loaded photo — the paging cursor. */
  /**
   * The keyset cursor: the sort_at of the oldest row loaded.
   *
   * It follows the ORDER BY, and has to. Paging on created_at while ordering by
   * sort_at compares upload times against a capture-ordered list, which skips
   * and repeats rows at every page boundary — a bug invisible on page one.
   */
  private oldestSortAt: string | null = null;

  // media_type joins the select, and NO query filters on it any more: the
  // timeline is one chronological stream of photos and videos (F-140).
  // sort_at is selected because it is the CURSOR, not because anything
  // renders it: paging reads it off the last row of each page.
  private readonly MEDIA_SELECT =
    'id, storage_path, thumb_path, caption, uploaded_by, created_at, media_type, taken_at, sort_at, width, height';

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
  /**
   * The loud/quiet contract (the expenses store's, applied here the same day):
   * the loading flag means "fetching with nothing trustworthy to show", not
   * "fetching" — a re-read keeps the rows already on screen and swaps them in
   * one pass. Loud only for the first-ever load, or after a failed one.
   */
  private everLoaded = false;

  private async loadPhotos(): Promise<void> {
    // Read BEFORE any await, so it names the state this load set out from.
    const generationAtStart = this.errorGeneration;
    const experience = this.context.experience;
    if (!experience) {
      return;
    }

    // Loud after a failure too: that path CLEARS the grid, so there is
    // nothing trustworthy left to keep on screen.
    if (!this.everLoaded || this.photosLoadFailed()) {
      this.photosLoading.set(true);
      this.photosLoadFailed.set(false);
    }
    // A reload is a fresh chance for every row: the objects are re-signed, so a
    // photo that failed last time deserves one more attempt rather than being
    // banned for the life of the store.
    this.repairedPhotoIds.clear();

    const page = await fetchPage<MediaRow>((limit) =>
      this.supabase.client
        .from('media')
        .select(this.MEDIA_SELECT)
        .eq('experience_id', experience.id)
        .order('sort_at', { ascending: false })
        .limit(limit),
    );

    if (!page) {
      this.allPhotos.set([]);
      this.photosLoadFailed.set(true);
      this.photosLoading.set(false);
      this.everLoaded = true;
      return;
    }

    const signed = await this.signRows(page.rows);
    if (!signed) {
      this.allPhotos.set([]);
      this.photosLoadFailed.set(true);
      this.photosLoading.set(false);
      this.everLoaded = true;
      return;
    }

    this.allPhotos.set(signed);
    this.hasMore.set(page.hasOlder);
    this.oldestSortAt = page.rows.at(-1)?.sort_at ?? null;
    this.photosLoading.set(false);
    this.everLoaded = true;
    this.photosLoadFailed.set(false);
    // Cleared on a successful read (F-287). Without it a "Couldn't load more
    // photos" survived every later refresh, since nothing but an upload ever
    // reset it.
    //
    // But ONLY if nothing set one while this load was in flight (F-326). The
    // rule used to be "write handlers set theirs after awaiting this", which
    // holds when the write controls the ordering — and does not when a load
    // that started EARLIER lands later. The constructor fires this
    // un-awaited, so on a slow first load a member who picks files
    // immediately gets their storage-cap refusal wiped by the initial read:
    // no message, nothing uploaded, no way to tell why. F-269 exposed it
    // when a spec stopped relying on a JPEG encode to serialise the two.
    if (this.errorGeneration === generationAtStart) {
      this.photoError.set(null);
    }
  }

  /** Pages older photos in, appending to the grid. */
  async loadMore(): Promise<void> {
    const experience = this.context.experience;
    if (!experience || !this.hasMore() || this.loadingMore() || !this.oldestSortAt) {
      return;
    }

    this.loadingMore.set(true);
    try {
      const cursor = this.oldestSortAt;
      const page = await fetchPage<MediaRow>((limit) =>
        this.supabase.client
          .from('media')
          .select(this.MEDIA_SELECT)
          .eq('experience_id', experience.id)
            .lt('sort_at', cursor)
          .order('sort_at', { ascending: false })
          .limit(limit),
      );

      if (!page) {
        // A failed "load more" leaves what's shown intact — it is additive, so
        // there is nothing to blank out; surfacing the error is enough.
        this.setPhotoError("Couldn't load more photos. Try again.");
        return;
      }

      const signed = await this.signRows(page.rows);
      if (!signed) {
        this.setPhotoError("Couldn't load more photos. Try again.");
        return;
      }

      this.allPhotos.update((existing) => [...existing, ...signed]);
      this.hasMore.set(page.hasOlder);
      this.oldestSortAt = page.rows.at(-1)?.sort_at ?? this.oldestSortAt;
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
        const mediaType = toMediaType(row.media_type);
        return {
          id: row.id,
          url,
          // Falls back to the full image when the row predates thumbnails, or
          // when the thumbnail object could not be signed — a missing thumb
          // should cost bytes, never a blank grid cell.
          // Falling back to `url` is right for a PHOTO and wrong for a video:
          // the grid renders this in an <img>, so a poster-less video would
          // hand it an mp4 and paint a broken tile. Video with no poster gets
          // an empty string, and the template shows a placeholder instead.
          thumbUrl: (row.thumb_path ? byPath.get(row.thumb_path) : null) ?? (mediaType === 'video' ? '' : url),
          caption: row.caption,
          storagePath: row.storage_path,
          thumbPath: row.thumb_path,
          uploadedBy: row.uploaded_by,
          createdAt: row.created_at,
          mediaType,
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

    const accepted = files.filter(isAcceptable);
    const skipped = files.length - accepted.length;

    // Ask before spending the bandwidth (F-173). The trigger is the boundary
    // and this is the courtesy: it fires after every object is already in
    // storage, so without this check a member over their limit uploads a whole
    // batch, loses all of it, and leaves orphans for the sweeper to collect.
    //
    // A failed check does NOT block the upload. This is an optimisation on the
    // server's answer, not a second boundary, and letting an unrelated network
    // blip stop someone posting their holiday photos would be the worse bug.
    const incoming = accepted.reduce((sum, file) => sum + file.size, 0);
    const { data: used, error: usageError } = await this.supabase.client.rpc('experience_storage_bytes', {
      p_experience_id: experience.id,
    });
    if (!usageError && typeof used === 'number' && used + incoming > MAX_EXPERIENCE_STORAGE_BYTES) {
      this.setPhotoError(describeStorageCap(used, incoming));
      return;
    }

    this.uploadingPhotos.set(true);
    this.setPhotoError(null);

    // Held rather than set immediately: the re-read at the end clears
    // photoError, so a partial-batch outcome ("2 skipped") announced before it
    // would be wiped by the refresh that proves it (F-287).
    let outcome: string | null = null;
    this.movWarning.set(null);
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
            media_type: outcome.mediaType,
            // toISOString, not the Date: PostgREST wants a string, and null
            // here is the ordinary case rather than a failure.
            taken_at: outcome.takenAt?.toISOString() ?? null,
            width: outcome.width,
            height: outcome.height,
          })),
        );

        if (insertError) {
          failed += prepared.length;
        }
      }

      outcome = describeUploadOutcome({ skipped, unreadable, failed });

      // Separate from the error string, because it is not an error: the upload
      // worked. The decode gate proves the file plays HERE, and nothing
      // client-side can prove it plays for an Android viewer — so the person
      // who can still do something about it gets told.
      if (accepted.some((file) => file.type === 'video/quicktime') && prepared.length > 0) {
        this.movWarning.set(
          'That video was recorded on an iPhone, and some viewers may not be able to play it. ' +
            'Camera \u203a Formats \u203a Most Compatible records a more widely playable file.',
        );
      }

    } catch (error) {
      // Re-read first, then speak: loadPhotos clears photoError, and a batch
      // that partly landed before the failure is exactly the case where the
      // grid must show what actually made it (F-287).
      if (isStaleStateError(error)) {
        await this.loadPhotos();
      }
      this.setPhotoError(describeWriteError(error, "Couldn't upload one or more photos. Try again."));
      return;
    } finally {
      this.uploadingPhotos.set(false);
      this.uploadProgress.set(null);
    }

    // Outside the try, deliberately: this was its last statement, so a failed
    // re-read after a *successful* upload was reported as a failed upload —
    // telling the user to retry photos that are already stored (F-287).
    await this.loadPhotos();
    if (outcome) {
      this.setPhotoError(outcome);
    }
  }

  /**
   * Uploads one file's two objects and reports what happened, without throwing:
   * a rejection here would abandon the whole batch, including files already in
   * storage.
   */
  private async uploadOne(file: File, experienceId: string): Promise<UploadOutcome> {
    if (isVideo(file)) {
      return this.uploadOneVideo(file, experienceId);
    }
    try {
      // The downscale, the decode gate and the thumbnail live in
      // `photo-upload.ts` since the create-experience form needed the same
      // rules with no experience shell to host them. The progress tick below
      // stays here, because only a batch has progress.
      const result = await uploadPhotoObjects(this.supabase.client, file, experienceId);
      return result.kind === 'prepared' ? { ...result, mediaType: 'photo' } : result;
    } finally {
      this.uploadProgress.update((progress) => (progress ? { ...progress, done: progress.done + 1 } : progress));
    }
  }

  /**
   * Video, which differs from the photo path in one structural way: there is
   * no re-encode. ffmpeg.wasm is tens of megabytes and WebCodecs is not
   * universal, so the file is stored exactly as recorded and MAX_VIDEO_BYTES
   * does the work a transcode would have done.
   *
   * The poster comes FIRST, and not only because the grid needs one: extracting
   * a frame is the same operation as proving the browser can decode the file,
   * so it is also the gate. A video we cannot decode is refused before a single
   * byte goes over the wire — 25 MB of upload saved, and the user told at the
   * only moment they can still pick a different file.
   */
  private async uploadOneVideo(file: File, experienceId: string): Promise<UploadOutcome> {
    try {
      const poster = await extractVideoPoster(file, THUMBNAIL);
      if (poster.kind === 'undecodable') {
        return { kind: 'unreadable' };
      }

      const id = crypto.randomUUID();
      const ext = file.type === 'video/quicktime' ? 'mov' : 'mp4';
      const storagePath = `${experienceId}/${id}.${ext}`;

      const { error: uploadError } = await this.supabase.client.storage
        .from('media')
        .upload(storagePath, file, { contentType: file.type });

      if (uploadError) {
        return { kind: 'failed' };
      }

      let thumbPath: string | null = null;
      if (poster.kind === 'encoded') {
        const candidate = `${experienceId}/${id}.thumb.jpg`;
        const { error: thumbError } = await this.supabase.client.storage
          .from('media')
          .upload(candidate, poster.blob, { contentType: 'image/jpeg' });
        // A failed poster is not a failed upload, exactly as for photos — the
        // grid falls back to a placeholder tile rather than losing the video.
        if (!thumbError) {
          thumbPath = candidate;
        }
      }

      // Video carries no capture time or dimensions here: its metadata lives in
      // container atoms rather than EXIF, and the poster path never decodes the
      // file itself. sort_at falls back to the upload time, which is what every
      // video had before.
      return { kind: 'prepared', storagePath, thumbPath, mediaType: 'video', takenAt: null, width: null, height: null };
    } catch {
      return { kind: 'failed' };
    } finally {
      this.uploadProgress.update((progress) => (progress ? { ...progress, done: progress.done + 1 } : progress));
    }
  }
}
