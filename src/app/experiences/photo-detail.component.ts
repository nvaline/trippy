import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  OnDestroy,
  OnInit,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import type { Subscription } from 'rxjs';
import { AuthService } from '../core/auth.service';
import { SupabaseService } from '../core/supabase.service';
import { describeWriteError } from '../core/supabase-error';
import { toMediaType } from '../core/db-enums';
import { ExperienceService } from '../dashboard/experience.service';
import { Experience, ExperienceMember, isExperienceOrganiser } from '../dashboard/experience';
// Shared with the timeline grid so the two signed-URL paths can't drift apart —
// this page had its own copy still set to one hour after the grid's was raised.
import { SIGNED_URL_TTL_SECONDS, SignedUrlCache } from './signed-url-cache';
import { ReportSheetComponent } from '../shared/report-sheet.component';
import { browserDecodesHevc, isQuickTimePath } from './video-codecs';
import { ReactionTally, summarizeReactions } from './reaction-summary';
import { BlocksService } from '../friends/blocks.service';
import { DeadEndComponent } from '../shared/dead-end.component';
import { DepartedProfiles } from './departed-profiles';


interface PhotoDetail {
  id: string;
  url: string;
  caption: string | null;
  storagePath: string;
  /** Null for photos predating thumbnails; deleting must remove it when present. */
  thumbPath: string | null;
  /** The signed thumbnail — a video's poster frame, shown before it plays. */
  thumbUrl: string | null;
  uploadedBy: string;
  /** Photo or video (F-140): decides `<img>` against `<video controls>`. */
  mediaType: 'photo' | 'video';
}

interface PhotoComment {
  id: string;
  // The id, never a resolved member (F-294): resolution happens at render, so
  // a roster or profile lookup that lands late still corrects the name.
  authorId: string;
  // null once deleted — the row survives as a tombstone the thread renders as
  // "Comment deleted", and the original text is archived server-side.
  body: string | null;
  createdAt: Date;
  editedAt: Date | null;
  deletedAt: Date | null;
}

@Component({
  selector: 'app-photo-detail',
  templateUrl: './photo-detail.component.html',
  imports: [RouterLink, FormsModule, DatePipe, ReportSheetComponent, DeadEndComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PhotoDetailComponent implements OnInit, OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly experienceService = inject(ExperienceService);
  private readonly authService = inject(AuthService);
  private readonly supabase = inject(SupabaseService);
  private readonly signedUrls = inject(SignedUrlCache);
  private readonly blocks = inject(BlocksService);
  private readonly departedProfiles = inject(DepartedProfiles);

  // Navigating between two photos (Next/Previous) matches the same route
  // config with only :photoId changing, so Angular reuses this component
  // instance instead of destroying/recreating it — params must be read
  // reactively, not just once at construction, or Next/Previous would show
  // stale data.
  private experienceId = '';
  private photoId = '';
  private paramsSubscription: Subscription | null = null;

  private readonly injector = inject(Injector);
  private readonly captionInput = viewChild<ElementRef<HTMLInputElement>>('captionInput');
  private readonly commentEditInput = viewChild<ElementRef<HTMLInputElement>>('commentEditInput');
  private readonly commentDeleteCancel = viewChild<ElementRef<HTMLButtonElement>>('commentDeleteCancel');
  private readonly photoDeleteCancel = viewChild<ElementRef<HTMLButtonElement>>('photoDeleteCancel');

  /**
   * Each inline edit/confirm swaps the clicked button out of the DOM, which
   * drops keyboard focus to <body>. Focus the element the user asked for once
   * it exists — and for the delete confirms that is deliberately Cancel, not
   * the destructive button, so Enter-Enter can't delete by momentum.
   */
  private focusAfterRender(target: () => ElementRef<HTMLElement> | undefined): void {
    afterNextRender(() => target()?.nativeElement.focus(), { injector: this.injector });
  }

  // Assigned inside the params subscription below, so it must be a signal for
  // the template to track it once change detection isn't zone-driven.
  protected readonly experience = signal<Experience | undefined>(undefined);
  // See ExperienceDetailComponent: separates "no such experience" from "the fetch failed."
  protected readonly loadFailed = this.experienceService.loadFailed;

  protected readonly loading = signal(true);
  protected readonly photo = signal<PhotoDetail | null>(null);
  /**
   * This browser could not play the video (F-265). Set only after a repair has
   * already been spent, so it means "not the URL" rather than "first failure".
   */
  protected readonly videoUnplayable = signal(false);
  /**
   * One repair per media row, per visit. See `repairMediaUrl` — the cache's own
   * guard covers signing failures and nothing else, which left the retry
   * unbounded for every other cause.
   */
  private repairAttempted = false;
  /**
   * The photo fetch (row or signed URL) failed — as opposed to the row
   * genuinely not existing. Without this split, a dropped connection rendered
   * the confident lie "it may have been deleted" (F-063).
   */
  protected readonly photoLoadFailed = signal(false);
  private readonly allComments = signal<PhotoComment[]>([]);
  /** Loaded comments minus blocked authors (AS-10), reactive to a block landing mid-view. */
  protected readonly comments = computed(() => {
    const blocked = this.blocks.blockedIds();
    if (blocked.size === 0) {
      return this.allComments();
    }
    return this.allComments().filter((comment) => !blocked.has(comment.authorId));
  });
  /**
   * The photo's uploader is blocked (AS-10). The timeline already hides their
   * tiles, so this is reachable only by direct URL — chat links, history — and
   * renders the dead-end instead of the photo, because "hidden in the grid,
   * visible one navigation later" is a filter with a hole in it.
   */
  protected readonly uploaderBlocked = computed(() => {
    const current = this.photo();
    return !!current && this.blocks.blockedIds().has(current.uploadedBy);
  });
  protected readonly prevPhotoId = signal<string | null>(null);
  protected readonly nextPhotoId = signal<string | null>(null);

  /** All six tallies, in palette order — zero-count ones included (F-141). */
  protected readonly reactions = signal<ReactionTally[]>(summarizeReactions([], null));
  /**
   * The emoji whose toggle is in flight, or null. Per-emoji rather than a
   * single boolean so reacting with 🎉 doesn't freeze 👍 — and present at all
   * because "Mark paid" shipped without one and a double-click rendered an
   * error beside the row it had just settled (F-116).
   */
  protected readonly togglingEmoji = signal<string | null>(null);
  protected readonly reactionError = signal<string | null>(null);

  protected readonly downloadLoading = signal(false);
  protected readonly photoDownloadError = signal<string | null>(null);

  protected readonly confirmingPhotoDelete = signal(false);
  protected readonly deletingPhoto = signal(false);
  protected readonly deletePhotoError = signal<string | null>(null);

  protected readonly editingCaption = signal(false);
  protected readonly captionDraft = signal('');
  protected readonly savingCaption = signal(false);
  protected readonly captionError = signal<string | null>(null);

  protected readonly editingCommentId = signal<string | null>(null);
  protected readonly commentEditDraft = signal('');
  protected readonly savingCommentEdit = signal(false);
  protected readonly commentEditError = signal<string | null>(null);
  protected readonly confirmingCommentDeleteId = signal<string | null>(null);
  protected readonly deletingCommentId = signal<string | null>(null);
  protected readonly commentDeleteError = signal<string | null>(null);

  protected readonly commentError = signal<string | null>(null);
  /**
   * Set when the fetch itself failed, so the list can say "couldn't load" rather
   * than "be the first to say something". postComment re-runs loadComments, so a
   * persistent failure would otherwise make the user's own comment vanish.
   */
  protected readonly commentsLoadFailed = signal(false);
  /** The prev/next arrows couldn't be resolved; the photo and comments are fine. */
  protected readonly adjacentLoadFailed = signal(false);
  // See ChatTabComponent: assigned after an await to restore a failed comment.
  protected readonly draft = signal('');

  constructor() {
    // The photo half of F-115. A photo deleted while this page is open left it
    // fully rendered — caption, Download, comments, Edit/Delete — with every
    // action failing "Try again" forever. `loadPhoto` already tells a genuinely
    // missing row (PGRST116) from a fetch failure, and the template already has
    // both terminal states; nothing ever re-asked. This is the re-ask.
    //
    // Only when something is on screen to be wrong about: during the initial
    // load `photo()` is null and `loadForCurrentParams` is already in flight.
    effect(() => {
      const at = this.supabase.rowGoneAt();
      if (at === this.lastSeenRowGone) {
        return;
      }
      this.lastSeenRowGone = at;

      // `untracked`, or the effect would also depend on `photo()` — which
      // `reloadAfterMissingRow` writes, making every successful re-read
      // schedule another one.
      if (untracked(() => this.photo()) && !this.reloadingAfterMissingRow) {
        void this.reloadAfterMissingRow();
      }
    });
  }

  /** Guards the effect against a burst of failures queuing a re-read each. */
  private reloadingAfterMissingRow = false;

  /**
   * Already-accounted-for value of the running `rowGoneAt` total. An effect
   * runs once on creation, so without this every photo opened by asking the
   * server about a failure that happened on an earlier screen.
   */
  private lastSeenRowGone = this.supabase.rowGoneAt();

  /**
   * A re-read confirmed the photo is gone, having previously rendered it.
   *
   * Same distinction the experience shell draws: the hedged "it may have been
   * deleted" is right for a cold load or a stale link, and reads as a second
   * malfunction to someone who was just looking at the thing.
   */
  protected readonly deletedWhileOpen = signal(false);

  private async reloadAfterMissingRow(): Promise<void> {
    this.reloadingAfterMissingRow = true;
    try {
      // loadPhoto sets photo to null on PGRST116 and photoLoadFailed on
      // anything else, so the terminal states pick themselves.
      await this.loadPhoto();
      if (!this.photo() && !this.photoLoadFailed()) {
        this.deletedWhileOpen.set(true);
      }
    } finally {
      this.reloadingAfterMissingRow = false;
    }
  }

  ngOnInit(): void {
    this.paramsSubscription = this.route.paramMap.subscribe((params) => {
      this.experienceId = params.get('id')!;
      this.photoId = params.get('photoId')!;
      this.experience.set(this.experienceService.getById(this.experienceId));
      this.loadForCurrentParams();
    });
  }

  ngOnDestroy(): void {
    this.paramsSubscription?.unsubscribe();
  }

  private async loadForCurrentParams(): Promise<void> {
    this.loading.set(true);
    this.photo.set(null);
    this.photoLoadFailed.set(false);
    // Per-photo, not per-page: prev/next navigate without re-creating the
    // component, so a stale verdict would follow the viewer to the next video.
    this.repairAttempted = false;
    this.videoUnplayable.set(false);
    this.allComments.set([]);
    this.prevPhotoId.set(null);
    this.nextPhotoId.set(null);
    this.adjacentLoadFailed.set(false);
    this.photoDownloadError.set(null);
    this.deletePhotoError.set(null);
    this.commentError.set(null);
    this.confirmingPhotoDelete.set(false);
    this.editingCaption.set(false);
    this.captionError.set(null);
    this.editingCommentId.set(null);
    this.commentEditError.set(null);
    this.confirmingCommentDeleteId.set(null);
    this.commentDeleteError.set(null);
    this.deletedWhileOpen.set(false);

    if (!this.experience()) {
      this.loading.set(false);
      return;
    }

    await Promise.all([
      this.loadPhoto(),
      this.loadComments(),
      this.loadReactions(),
      this.loadAdjacentPhotoIds(),
    ]);
    this.loading.set(false);
  }

  private async loadPhoto(): Promise<void> {
    // Filter by experience_id too (not just id): a user who's a member of
    // multiple experiences could otherwise load a photo whose real
    // experience doesn't match the route's :id, which would let a later
    // comment insert carry a mismatched experience_id/media_id pair.
    const { data, error } = await this.supabase.client
      .from('media')
      .select('id, storage_path, thumb_path, caption, uploaded_by, media_type')
      .eq('id', this.photoId)
      .eq('experience_id', this.experienceId)
      .single();

    if (error || !data) {
      this.photo.set(null);
      // .single() reports zero rows as PGRST116 — the photo genuinely doesn't
      // exist. Any other error is a fetch failure, not evidence of deletion.
      if (error?.code !== 'PGRST116') {
        this.photoLoadFailed.set(true);
      }
      return;
    }

    // Shares the timeline's cache: arriving here by tapping a grid photo
    // reuses the URL the grid already holds, so the browser serves the image
    // it just downloaded instead of re-fetching it under a new token (F-165).
    const url = await this.signedUrls.sign(data.storage_path);

    if (!url) {
      this.photo.set(null);
      // The row exists — only the URL signing failed. Definitely not deleted.
      this.photoLoadFailed.set(true);
      return;
    }

    // The poster is signed too, but its absence is not fatal the way the media
    // URL's is: a video without a poster still plays, it just opens on a black
    // frame instead of a still.
    const thumbUrl = data.thumb_path ? await this.signedUrls.sign(data.thumb_path) : null;

    this.photo.set({
      id: data.id,
      url,
      caption: data.caption,
      storagePath: data.storage_path,
      thumbPath: data.thumb_path,
      thumbUrl: thumbUrl || null,
      uploadedBy: data.uploaded_by,
      mediaType: toMediaType(data.media_type),
    });
  }

  /**
   * Re-sign this photo's URL after the element failed to load it (F-189).
   *
   * The detail page signs its own URLs — it is a sibling route, so it cannot
   * inject the timeline store — but it shares the cache, so the one-attempt
   * guard is shared too: a viewer who is no longer a member gets one refused
   * repair here and not a request per re-render.
   *
   * **That shared guard is not enough, and the gap is this method's own.**
   * `SignedUrlCache.refresh` gives up on a path only when *signing* fails.
   * Every other reason a media element can fail — a codec this browser has no
   * decoder for, an object deleted out from under a perfectly valid signature —
   * signs successfully, rebinds `[src]`, reloads, fails again, and asks for
   * another signature. Measured before this guard existed: ten `error` events,
   * ten signed-URL requests, and a real page keeps going for as long as it is
   * open. So the bound lives here, per media row, keyed on "we already tried"
   * rather than on why.
   */
  protected async repairMediaUrl(): Promise<void> {
    const photo = this.photo();
    if (!photo || this.repairAttempted) {
      // A second failure on a URL we just re-signed was never about the URL.
      // For a video that is the only signal available that this browser cannot
      // play the file: MediaError.code reports SRC_NOT_SUPPORTED both for a
      // missing decoder and for a source that would not load, so the codes
      // cannot separate them and the sequence can.
      if (photo?.mediaType === 'video') {
        this.videoUnplayable.set(true);
      }
      return;
    }
    this.repairAttempted = true;

    const url = await this.signedUrls.refresh(photo.storagePath);
    const thumbUrl = photo.thumbPath ? await this.signedUrls.refresh(photo.thumbPath) : null;
    if (!url && !thumbUrl) {
      return;
    }

    this.photo.set({ ...photo, url: url ?? photo.url, thumbUrl: thumbUrl ?? photo.thumbUrl });
  }

  /**
   * Whether this browser is missing the decoder, as opposed to something else
   * having gone wrong — used to word the message, never to raise it. `.mov`
   * alone would be a false alarm: iOS "Most Compatible" records H.264 in a
   * `.mov` and that plays everywhere.
   */
  protected readonly videoNeedsHevc = computed(() => {
    const photo = this.photo();
    return !!photo && isQuickTimePath(photo.storagePath) && !browserDecodesHevc();
  });

  // ---- set as cover (F-086) ------------------------------------------------
  //
  // Offered here rather than as a picker in the edit modal because this is the
  // moment someone decides a photo represents the trip: they are looking at it.
  // The page already has exactly one photo loaded, so the whole feature is a
  // button.
  //
  // Creator-only, matching update_experience and the RPC's own check. The
  // server refuses anyone else, so this only decides whether to offer it.
  protected readonly canSetCover = computed(
    () => this.experience()?.createdBy === this.authService.userId() && this.photo()?.mediaType !== 'video',
  );

  protected readonly coverError = signal<string | null>(null);
  /** F-271: which thing, if any, the report sheet is open for. */
  protected readonly reportingPhoto = signal(false);
  protected readonly reportingCommentId = signal<string | null>(null);

  protected readonly settingCover = signal(false);
  protected readonly coverSet = signal(false);

  protected async setAsCover(): Promise<void> {
    const experience = this.experience();
    const photo = this.photo();
    if (!experience || !photo || this.settingCover()) {
      return;
    }

    this.settingCover.set(true);
    const { error } = await this.supabase.client.rpc('set_experience_cover', {
      p_experience_id: experience.id,
      p_media_id: photo.id,
    });
    this.settingCover.set(false);

    if (error) {
      this.coverError.set("Couldn't set that as the cover. Try again.");
      return;
    }

    // Confirmed rather than silent: the cover is not visible from this page, so
    // without a state change nothing tells the user it worked.
    this.coverSet.set(true);
    // The dashboard, calendar and map all read the cover from the cached list,
    // so it is re-read rather than left stale behind the user.
    await this.experienceService.load();
  }

  private async loadAdjacentPhotoIds(): Promise<void> {
    // Same ordering as the Timeline grid (ExperienceDetailStore.loadPhotos):
    // newest first. Only ids are needed here, not signed URLs.
    const { data, error } = await this.supabase.client
      .from('media')
      .select('id')
      .eq('experience_id', this.experienceId)
      // No media_type filter (F-140): the arrows walk the same stream the grid
      // shows, and skipping videos would make next/prev jump over tiles the
      // user can see.
      .order('created_at', { ascending: false });

    if (error || !data) {
      // Losing these arrows silently reads as "this is the only photo" — but
      // it's a navigation failure, not a comments failure, so it gets its own
      // signal: loadComments runs concurrently and clears its flag on success.
      this.adjacentLoadFailed.set(true);
      return;
    }

    const ids = data.map((row) => row.id);
    const index = ids.indexOf(this.photoId);
    if (index === -1) {
      return;
    }

    this.prevPhotoId.set(index > 0 ? ids[index - 1] : null);
    this.nextPhotoId.set(index < ids.length - 1 ? ids[index + 1] : null);
  }

  /**
   * Roster first, then the shared departed-profile cache (F-294). This used to
   * be a private weaker copy of the context's resolver — no cache, no profile
   * lookup — so a departed or deleted-account commenter could NEVER become
   * their real name or the "Deleted user" shell the privacy policy promises.
   * Called from the template, which is the point: `experience` is a signal and
   * DepartedProfiles resolves through one, so a late roster or a landed lookup
   * re-renders the name with no reload.
   */
  protected resolveAuthor(authorId: string): ExperienceMember {
    return this.experience()?.members.find((m) => m.id === authorId) ?? this.departedProfiles.resolve(authorId);
  }

  private async loadComments(): Promise<void> {
    const { data, error } = await this.supabase.client
      .from('comments')
      .select('id, body, author_id, created_at, edited_at, deleted_at')
      .eq('media_id', this.photoId)
      .order('created_at', { ascending: true });

    if (error || !data) {
      this.commentsLoadFailed.set(true);
      return;
    }

    this.commentsLoadFailed.set(false);
    this.allComments.set(
      data.map((row) => ({
        id: row.id,
        authorId: row.author_id,
        body: row.body,
        createdAt: new Date(row.created_at),
        editedAt: row.edited_at ? new Date(row.edited_at) : null,
        deletedAt: row.deleted_at ? new Date(row.deleted_at) : null,
      })),
    );
  }

  private async loadReactions(): Promise<void> {
    const { data, error } = await this.supabase.client
      .from('reactions')
      .select('emoji, user_id')
      .eq('media_id', this.photoId);

    if (error || !data) {
      // Unlike comments this has no "couldn't load" state of its own: an empty
      // picker is still a usable one, and a failed read shouldn't put an error
      // above a photo the user came here to look at. The next open retries.
      this.reactions.set(summarizeReactions([], this.authService.userId()));
      return;
    }

    this.reactions.set(summarizeReactions(data, this.authService.userId()));
  }

  /**
   * Adds the reaction, or removes it if it is already mine.
   *
   * Not optimistic: the row is re-read after the write, so what the picker
   * shows is what the database holds. A six-button row does not earn the
   * rollback machinery optimism needs, and being briefly wrong about your own
   * reaction is worse than being briefly slow.
   */
  protected async toggleReaction(tally: ReactionTally): Promise<void> {
    const userId = this.authService.userId();
    if (!userId || this.togglingEmoji()) {
      return;
    }

    this.togglingEmoji.set(tally.emoji);
    this.reactionError.set(null);

    try {
      const { error } = tally.mine
        ? await this.supabase.client
            .from('reactions')
            .delete()
            .eq('media_id', this.photoId)
            .eq('user_id', userId)
            .eq('emoji', tally.emoji)
        : await this.supabase.client
            .from('reactions')
            .insert({ media_id: this.photoId, user_id: userId, emoji: tally.emoji });

      if (error) {
        this.reactionError.set("Couldn't save that reaction. Try again.");
        return;
      }

      await this.loadReactions();
    } finally {
      this.togglingEmoji.set(null);
    }
  }

  /** Mirrors `is_experience_admin()`, the predicate the DELETE policies use. */
  protected isOrganiser(): boolean {
    return isExperienceOrganiser(this.experience(), this.authService.userId());
  }

  canDeletePhoto(): boolean {
    const photo = this.photo();
    if (!photo) {
      return false;
    }
    // Uploader OR organiser since F-275: a reported photo used to have no
    // remedy but removing the person who posted it.
    return photo.uploadedBy === this.authService.userId() || this.isOrganiser();
  }

  /**
   * Uploader only — deliberately NOT `canDeletePhoto()` any more.
   *
   * These were the same predicate until F-275 widened delete, and leaving them
   * joined would have handed organisers a caption box that RLS refuses: the
   * media UPDATE grant pins every column but `caption` and the policy pins that
   * to the uploader, so moderation is "remove it", never "rewrite what someone
   * else said". Widening delete silently widening an unrelated affordance is
   * exactly the kind of coupling that ships a button which always errors.
   */
  canEditCaption(): boolean {
    const photo = this.photo();
    return !!photo && photo.uploadedBy === this.authService.userId();
  }

  startCaptionEdit(): void {
    this.captionDraft.set(this.photo()?.caption ?? '');
    this.captionError.set(null);
    this.editingCaption.set(true);
    this.focusAfterRender(this.captionInput);
  }

  async saveCaption(): Promise<void> {
    const photo = this.photo();
    if (!photo || this.savingCaption()) {
      return;
    }

    // An empty draft is a valid save: it clears the caption.
    const caption = this.captionDraft().trim() || null;

    this.savingCaption.set(true);
    this.captionError.set(null);

    // .select().single() so an update RLS filtered to zero rows errors
    // instead of returning a deceptive 204.
    const { data, error } = await this.supabase.client
      .from('media')
      .update({ caption })
      .eq('id', photo.id)
      .select('caption')
      .single();

    this.savingCaption.set(false);

    if (error || !data) {
      this.captionError.set(describeWriteError(error, "Couldn't save the caption. Try again."));
      return;
    }

    this.photo.set({ ...photo, caption: data.caption });
    this.editingCaption.set(false);
  }

  // A tombstoned comment is nobody's to edit or delete any more — the policy
  // and the RPC both refuse it, so the controls come off too.
  /**
   * Author only. Split from delete by F-275 for the same reason as
   * `canEditCaption`: moderation is "remove it", never "rewrite what someone
   * else said", and the comment UPDATE policy pins the body to its author.
   */
  canEditComment(comment: PhotoComment): boolean {
    return comment.authorId === this.authService.userId() && !comment.deletedAt;
  }

  /** Author OR organiser — mirrors `delete_comment()`'s two branches. */
  canDeleteComment(comment: PhotoComment): boolean {
    if (comment.deletedAt) {
      return false;
    }
    return comment.authorId === this.authService.userId() || this.isOrganiser();
  }

  startCommentEdit(comment: PhotoComment): void {
    this.commentEditDraft.set(comment.body ?? '');
    this.commentEditError.set(null);
    this.confirmingCommentDeleteId.set(null);
    this.editingCommentId.set(comment.id);
    this.focusAfterRender(this.commentEditInput);
  }

  async saveCommentEdit(): Promise<void> {
    const id = this.editingCommentId();
    const body = this.commentEditDraft().trim();
    if (!id || !body || this.savingCommentEdit()) {
      return;
    }

    this.savingCommentEdit.set(true);
    this.commentEditError.set(null);

    // edited_at comes back from the trigger; the same .select().single()
    // read-back guards against a zero-row 204.
    const { data, error } = await this.supabase.client
      .from('comments')
      .update({ body })
      .eq('id', id)
      .select('body, edited_at')
      .single();

    this.savingCommentEdit.set(false);

    if (error || !data) {
      this.commentEditError.set(describeWriteError(error, "Couldn't save your edit. Try again."));
      return;
    }

    this.allComments.set(
      this.allComments().map((comment) =>
        comment.id === id
          ? { ...comment, body: data.body, editedAt: data.edited_at ? new Date(data.edited_at) : null }
          : comment,
      ),
    );
    this.editingCommentId.set(null);
  }

  confirmCommentDelete(id: string): void {
    this.commentDeleteError.set(null);
    this.confirmingCommentDeleteId.set(id);
    this.focusAfterRender(this.commentDeleteCancel);
  }

  confirmPhotoDelete(): void {
    this.confirmingPhotoDelete.set(true);
    this.focusAfterRender(this.photoDeleteCancel);
  }

  async deleteComment(id: string): Promise<void> {
    if (this.deletingCommentId()) {
      return;
    }

    this.deletingCommentId.set(id);
    this.commentDeleteError.set(null);

    // Soft delete: the RPC archives the text, clears the body and stamps the
    // tombstone. comments has no DELETE policy, so a direct .delete() would
    // silently match zero rows.
    const { error } = await this.supabase.client.rpc('delete_comment', { p_comment_id: id });

    this.deletingCommentId.set(null);
    this.confirmingCommentDeleteId.set(null);

    if (error) {
      this.commentDeleteError.set(describeWriteError(error, "Couldn't delete the comment. Try again."));
      return;
    }

    // Kept in place rather than filtered out: the author sees the same
    // "Comment deleted" tombstone everyone else does.
    this.allComments.set(
      this.allComments().map((comment) =>
        comment.id === id ? { ...comment, body: null, deletedAt: new Date() } : comment,
      ),
    );
  }

  async downloadPhoto(): Promise<void> {
    const photo = this.photo();
    if (!photo || this.downloadLoading()) {
      return;
    }

    this.downloadLoading.set(true);
    this.photoDownloadError.set(null);

    // Deliberately not cached: `download: true` signs a *different* URL for the
    // same object (it carries a content-disposition), so caching it under the
    // path would hand the `<img>` a URL that downloads instead of displaying.
    // It is also one-shot and user-initiated, so there is nothing to reuse.
    const { data, error } = await this.supabase.client.storage
      .from('media')
      .createSignedUrl(photo.storagePath, SIGNED_URL_TTL_SECONDS, { download: true });

    this.downloadLoading.set(false);

    if (error || !data) {
      this.photoDownloadError.set("Couldn't prepare the download. Try again.");
      return;
    }

    const link = document.createElement('a');
    link.href = data.signedUrl;
    link.click();
  }

  async deletePhoto(): Promise<void> {
    const photo = this.photo();
    if (!photo || !this.canDeletePhoto() || this.deletingPhoto()) {
      return;
    }

    this.deletingPhoto.set(true);
    this.deletePhotoError.set(null);

    try {
      // Storage object first, then the media row — same ordering as the
      // removed store method, for the same RLS-subquery reason.
      // Both objects, in one call. The thumbnail is only deletable because the
      // uploader's storage policy matches thumb_path as well as storage_path —
      // keyed on storage_path alone it would match no media row, and every
      // deleted photo would strand an undeletable orphan (F-164).
      const objects = photo.thumbPath ? [photo.storagePath, photo.thumbPath] : [photo.storagePath];
      const { error: storageError } = await this.supabase.client.storage.from('media').remove(objects);
      if (storageError) {
        throw storageError;
      }

      const { error: dbError } = await this.supabase.client.from('media').delete().eq('id', photo.id);
      if (dbError) {
        throw dbError;
      }

      this.signedUrls.forget(objects);

      await this.router.navigate(['/experiences', this.experienceId, 'timeline']);
    } catch {
      this.deletePhotoError.set("Couldn't delete this photo. Try again.");
      this.deletingPhoto.set(false);
      this.confirmingPhotoDelete.set(false);
    }
  }

  async addComment(): Promise<void> {
    const text = this.draft().trim();
    this.draft.set('');
    if (!text) {
      return;
    }

    const posted = await this.postComment(text);
    if (!posted) {
      this.draft.set(text);
    }
  }

  private async postComment(text: string): Promise<boolean> {
    const userId = this.authService.userId();
    if (!userId) {
      return false;
    }

    this.commentError.set(null);
    const { error } = await this.supabase.client.from('comments').insert({
      experience_id: this.experienceId,
      media_id: this.photoId,
      author_id: userId,
      body: text,
    });

    if (error) {
      this.commentError.set(describeWriteError(error, "Couldn't post your comment. Try again."));
      return false;
    }

    await this.loadComments();
    return true;
  }
}
