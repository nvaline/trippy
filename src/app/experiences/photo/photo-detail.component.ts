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
import { AuthService } from '../../core/auth.service';
import { SupabaseService } from '../../core/supabase.service';
import { describeRpcWriteError, describeWriteError } from '../../core/supabase-error';
import { REACTION_EMOJI, toMediaType } from '../../core/db-enums';
import { ExperienceService } from '../../dashboard/experience.service';
import {
  Experience,
  ExperienceMember,
  dayLabel,
  isExperienceOrganiser,
  toLocalIsoDate,
} from '../../dashboard/experience';
// Shared with the timeline grid so the two signed-URL paths can't drift apart —
// this page had its own copy still set to one hour after the grid's was raised.
import { SIGNED_URL_TTL_SECONDS, SignedUrlCache } from '../shared/signed-url-cache';
import { ReportSheetComponent } from '../../shared/report-sheet.component';
import { browserDecodesHevc, isQuickTimePath } from '../timeline/video-codecs';
import { ReactionTally, summarizeReactions } from './reaction-summary';
import { BlocksService } from '../../friends/blocks.service';
import { DeadEndComponent } from '../../shared/dead-end.component';
import { ModalDirective } from '../../shared/modal.directive';
import { DepartedProfiles } from '../shell/departed-profiles';


/**
 * The sequence fetch's ceiling. PostgREST silently caps an unlimited select at
 * 1000 rows (see `page-query.ts`), which this query has always been subject to
 * without saying so. Stating it makes the truncation visible — `positionLabel`
 * renders "1000+" rather than quietly claiming a total it did not measure.
 */
const SEQUENCE_LIMIT = 1000;

/**
 * How close to a snap point the pager must be sitting before a scroll event is
 * treated as "the swipe landed".
 *
 * This is the smallest and most important number in the viewer. `Math.round`
 * on its own flips at the halfway point of a drag, so a handler without this
 * gate fires a navigation — and four network requests — while the finger is
 * still moving, and again on the way back if the user changes their mind.
 * Gating on "we are parked on a snap point" makes the handler fire exactly
 * once, when the snap settles, with no timer, no debounce and no dependence on
 * `scrollend` (which Safari only shipped in 18).
 */
const PAGER_SNAP_TOLERANCE_PX = 2;

/**
 * Vertical travel that commits a change of sheet detent. Below it, the press
 * is a tap and the sheet's own click handler owns it.
 */
const SHEET_SWIPE_THRESHOLD_PX = 32;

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
  /**
   * When it was uploaded, for the viewer's subtitle. Nullable because a row
   * fetched without the column must not become "Invalid Date" on screen — the
   * subtitle drops the date rather than printing nonsense.
   */
  createdAt: Date | null;
}

/**
 * One entry in the experience's photo sequence — the ordered list the viewer
 * pages through, and the source of "N of M".
 *
 * Narrower than `PhotoDetail` on purpose: this is fetched for every photo in
 * the trip, so it carries only what a slide needs to render a still and what
 * the block filter needs to judge it.
 */
interface PhotoRef {
  id: string;
  storagePath: string;
  thumbPath: string | null;
  mediaType: 'photo' | 'video';
  uploadedBy: string;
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
  imports: [RouterLink, FormsModule, DatePipe, ReportSheetComponent, DeadEndComponent, ModalDirective],
  // Window-scoped so the arrows work wherever focus happens to be in a
  // full-screen viewer — the handler itself declines when focus is in a field
  // or a dialog is open.
  host: { '(window:keydown)': 'onKeydown($event)' },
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
  /**
   * A signal, not a field: `sequenceIndex` and everything derived from it —
   * the position counter, prev/next, which slide is active — are computeds
   * over this, so the whole viewer follows the route rather than tracking it
   * in parallel.
   */
  private readonly photoId = signal('');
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
   * Media rows this browser could not play (F-265), by id. Set only after a
   * repair has already been spent, so it means "not the URL" rather than
   * "first failure" — and keyed by id so the verdict cannot follow the viewer
   * to the next video.
   */
  private readonly unplayableVideoIds = signal<ReadonlySet<string>>(new Set());
  protected isUnplayable(id: string): boolean {
    return this.unplayableVideoIds().has(id);
  }
  /**
   * One repair per media row, per visit. See `repairMediaUrl` — the cache's own
   * guard covers signing failures and nothing else, which left the retry
   * unbounded for every other cause.
   */
  private readonly repairAttempted = new Set<string>();
  /**
   * Signed stills for the slides either side of the active one — the preload
   * that keeps a swipe from landing on a blank frame. Full resolution rather
   * than thumbnails: the landing slide signs the same path, `SignedUrlCache`
   * returns the byte-identical memoised URL (F-165), and the browser serves it
   * from cache instead of visibly swapping a blurry thumb for a sharp photo.
   */
  private readonly stillUrls = signal<ReadonlyMap<string, string>>(new Map());
  protected stillUrl(id: string): string | null {
    return this.stillUrls().get(id) ?? null;
  }
  /**
   * Which slides render a still image: the active one and both neighbours.
   *
   * Including the active slide is what makes a swipe seamless. Between the
   * route changing and `loadPhoto()` resolving, `photo()` still holds the
   * previous photo, so the newly-active slide has no live element yet — it
   * falls to this still, which is the same signed URL it was already showing
   * as a neighbour (F-165) and therefore already downloaded. Without this the
   * slide would be blank for one round trip.
   */
  protected showsStill(index: number): boolean {
    return Math.abs(index - this.activeIndex()) <= 1;
  }

  // ---- viewer chrome, sheet and menus (design 1i) --------------------------

  /** Starts visible; a tap on the photo toggles it. */
  protected readonly chromeVisible = signal(true);
  protected readonly captionExpanded = signal(false);
  protected readonly sheetExpanded = signal(false);
  protected readonly menuOpen = signal(false);
  protected readonly pickerOpen = signal(false);

  protected toggleChrome(): void {
    this.chromeVisible.update((visible) => !visible);
  }

  protected expandSheet(): void {
    this.sheetExpanded.set(true);
  }

  protected collapseSheet(): void {
    this.sheetExpanded.set(false);
    // The track's overflow flips back on; re-park it on the active slide in
    // case toggling overflow-y moved scrollTop.
    this.syncPagerToActive('auto');
  }

  protected onSheetHeaderClick(): void {
    // A committed swipe is followed by a click the browser still delivers;
    // without this it would toggle straight back.
    if (this.suppressNextSheetClick) {
      return;
    }
    this.sheetExpanded.update((expanded) => !expanded);
  }

  protected openMenu(): void {
    this.menuOpen.set(true);
  }

  protected closeMenu(): void {
    this.menuOpen.set(false);
    this.confirmingPhotoDelete.set(false);
  }

  protected openPicker(): void {
    this.pickerOpen.set(true);
  }

  protected closePicker(): void {
    this.pickerOpen.set(false);
  }

  protected pickReaction(emoji: string): void {
    const tally = this.reactions().find((candidate) => candidate.emoji === emoji);
    this.pickerOpen.set(false);
    if (tally) {
      void this.toggleReaction(tally);
    }
  }

  /** All six, for the picker — the row itself shows only what has been used. */
  protected readonly allEmoji = REACTION_EMOJI;

  /**
   * The chips the row renders: emoji someone has actually used, plus any the
   * current user picked.
   *
   * This **reverses F-141**, which made all six render including zero-count
   * ones. That was right for a boxed row under a photo; floating six chips
   * over the photo itself is clutter, and the "+" pill beside them is a
   * shorter path to an unused emoji than scanning a row of blanks.
   */
  protected readonly visibleReactions = computed(() =>
    this.reactions().filter((tally) => tally.count > 0 || tally.mine),
  );

  protected readonly commentCount = computed(() => this.comments().length);
  /** Comments arrive oldest-first, so the newest — the one the peek shows — is last. */
  protected readonly latestComment = computed(() => this.comments().at(-1) ?? null);

  // The sheet's swipe. Modelled on the tab-scrub gesture: a threshold before
  // anything commits, the dominant axis decides, and pointer capture is
  // attempted inside a try/catch because synthetic events in specs have no
  // real pointer to capture.
  private sheetPointerId: number | null = null;
  private sheetStartX = 0;
  private sheetStartY = 0;
  private sheetGestureCommitted = false;
  private suppressNextSheetClick = false;

  protected onSheetPointerDown(event: PointerEvent): void {
    if (!event.isPrimary || event.button !== 0) {
      return;
    }
    this.sheetPointerId = event.pointerId;
    this.sheetStartX = event.clientX;
    this.sheetStartY = event.clientY;
    this.sheetGestureCommitted = false;
  }

  protected onSheetPointerMove(event: PointerEvent): void {
    if (event.pointerId !== this.sheetPointerId || this.sheetGestureCommitted) {
      return;
    }

    const dx = event.clientX - this.sheetStartX;
    const dy = event.clientY - this.sheetStartY;
    // Vertical, decisively — and since the pager went vertical too, the
    // dominance test is no longer about telling two axes apart. The sheet and
    // the pager now share a gesture and are separated by WHERE it starts: the
    // sheet is a z-30 sibling of the track, not a descendant, so a drag begun
    // on the handle never reaches the pager's scroll container and a drag
    // begun on the photo never reaches this handler. What survives here is the
    // threshold — an idle wobble on a tap must not toggle the detent.
    if (Math.abs(dy) < SHEET_SWIPE_THRESHOLD_PX || Math.abs(dy) <= Math.abs(dx)) {
      return;
    }

    this.sheetGestureCommitted = true;
    try {
      (event.currentTarget as HTMLElement | null)?.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic pointer events (specs) have no active pointer to capture.
    }

    if (dy < 0) {
      this.expandSheet();
    } else {
      this.collapseSheet();
    }
  }

  protected onSheetPointerUp(event: PointerEvent): void {
    if (event.pointerId !== this.sheetPointerId) {
      return;
    }
    if (this.sheetGestureCommitted) {
      this.suppressNextSheetClick = true;
      setTimeout(() => (this.suppressNextSheetClick = false));
    }
    this.endSheetGesture();
  }

  protected onSheetPointerCancel(event: PointerEvent): void {
    if (event.pointerId !== this.sheetPointerId) {
      return;
    }
    this.endSheetGesture();
  }

  private endSheetGesture(): void {
    this.sheetPointerId = null;
    this.sheetGestureCommitted = false;
  }

  private readonly pagerTrack = viewChild<ElementRef<HTMLElement>>('pagerTrack');
  /**
   * The index a scroll just settled on, held only until the resulting
   * navigation comes back through the params subscription. It is how the warm
   * load knows the DOM is already in the right place and must not be scrolled
   * again underneath the user's finger.
   */
  private scrollDrivenIndex: number | null = null;

  /**
   * The pager settled on a slide. See `PAGER_SNAP_TOLERANCE_PX` for why this
   * ignores everything except a landing.
   */
  protected onPagerScroll(event: Event): void {
    const track = event.currentTarget as HTMLElement | null;
    if (!track || track.children.length < 2) {
      return;
    }

    // Measured from the slides themselves rather than assumed to be the
    // viewport height, so a styling change cannot desynchronise the arithmetic
    // from what is on screen (the dashboard carousel's rule).
    const stride =
      (track.children[1] as HTMLElement).offsetTop - (track.children[0] as HTMLElement).offsetTop;
    if (stride <= 0) {
      return;
    }

    const index = Math.round(track.scrollTop / stride);
    if (Math.abs(track.scrollTop - index * stride) > PAGER_SNAP_TOLERANCE_PX) {
      return;
    }

    const clamped = Math.max(0, Math.min(index, this.slides().length - 1));
    if (clamped === this.activeIndex()) {
      return;
    }

    this.scrollDrivenIndex = clamped;
    this.goToIndex(clamped, false);
  }

  /**
   * Move to a slide. `scrollThere` is false when a gesture already did the
   * scrolling and true when something else asked (keyboard, a chevron).
   *
   * The route is the single source of truth: this navigates, and the params
   * subscription is what actually changes which photo is showing.
   */
  protected goToIndex(index: number, scrollThere: boolean): void {
    const slides = this.slides();
    if (index < 0 || index >= slides.length || index === this.activeIndex()) {
      return;
    }

    if (scrollThere) {
      this.syncPagerTo(index, 'smooth');
    }

    // replaceUrl, not push: twenty swipes must not mean twenty presses of Back
    // to escape a gallery. Back still means "leave the viewer", and a refresh
    // or a shared link still lands on the photo being looked at.
    void this.router.navigate(['/experiences', this.experienceId, 'photos', slides[index].id], {
      replaceUrl: true,
    });
  }

  private syncPagerTo(index: number, behavior: ScrollBehavior): void {
    const track = this.pagerTrack()?.nativeElement;
    if (!track) {
      return;
    }
    try {
      track.scrollTo({ top: index * track.clientHeight, behavior });
    } catch {
      // jsdom and older engines have no scrollTo options object; the pager is
      // an enhancement over a route that already works.
    }
  }

  private syncPagerToActive(behavior: ScrollBehavior): void {
    afterNextRender(() => this.syncPagerTo(this.activeIndex(), behavior), { injector: this.injector });
  }

  /**
   * Sign the active slide and its two neighbours in one batched request.
   *
   * `SignedUrlCache` memoises by path, so the paths the timeline grid already
   * signed cost nothing, and the URL the neighbour renders is byte-identical
   * to the one the live element will use when the swipe lands.
   */
  private async signWindow(): Promise<void> {
    const slides = this.slides();
    if (slides.length === 0) {
      return;
    }

    const active = this.activeIndex();
    const wanted = [slides[active - 1], slides[active], slides[active + 1]].filter(
      (ref): ref is PhotoRef => !!ref,
    );
    // A video's still is its poster; a photo's is the full-resolution file, so
    // the landing swap reuses an image the browser has already downloaded.
    const paths = wanted
      .map((ref) => ({ id: ref.id, path: ref.mediaType === 'video' ? ref.thumbPath : ref.storagePath }))
      .filter((entry): entry is { id: string; path: string } => !!entry.path)
      .filter((entry) => !this.stillUrls().has(entry.id));
    if (paths.length === 0) {
      return;
    }

    const signed = await this.signedUrls.signAll(paths.map((entry) => entry.path));
    if (!signed) {
      return;
    }

    this.stillUrls.update((urls) => {
      const next = new Map(urls);
      paths.forEach((entry, i) => {
        const url = signed[i];
        if (url) {
          next.set(entry.id, url);
        }
      });
      return next;
    });
  }

  /**
   * Left/Right move between photos for anyone on a hardware keyboard — the
   * path a pure-gesture viewer would silently remove, and one no lint rule and
   * no existing test can see.
   */
  protected onKeydown(event: KeyboardEvent): void {
    const target = event.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
    ) {
      return;
    }

    if (event.key === 'Escape' && this.sheetExpanded()) {
      this.collapseSheet();
      return;
    }

    // A dialog on top owns the arrows; ModalDirective owns its own Escape.
    if (this.menuOpen() || this.pickerOpen() || this.reportingPhoto() || this.reportingCommentId()) {
      return;
    }

    // Up/Down match the axis the pager actually moves on; Left/Right are kept
    // as aliases rather than retired. Dropping them would remove a working
    // path for no gain — and `preventDefault` matters more now than it did
    // horizontally, because Up/Down would ALSO scroll the track natively, so
    // without it one press moves two slides.
    if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
      event.preventDefault();
      this.goToIndex(this.activeIndex() - 1, true);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
      event.preventDefault();
      this.goToIndex(this.activeIndex() + 1, true);
    }
  }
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
  /**
   * Every photo in the experience, newest first — the same order the timeline
   * grid renders. One query already fetched this list to work out two
   * neighbour ids and threw the rest away; keeping it pays for the position
   * counter, the pager and the neighbour preload at no extra cost.
   */
  private readonly allSequence = signal<PhotoRef[]>([]);
  /**
   * The sequence minus blocked uploaders (AS-10), matching what the grid
   * shows. Before this filter existed, Next could walk you into a blocked
   * member's photo and land on the dead end — the filter had a hole in it one
   * navigation wide.
   */
  protected readonly sequence = computed(() => {
    const blocked = this.blocks.blockedIds();
    if (blocked.size === 0) {
      return this.allSequence();
    }
    return this.allSequence().filter((ref) => !blocked.has(ref.uploadedBy));
  });
  /** The sequence hit SEQUENCE_LIMIT, so the total is a floor rather than a count. */
  protected readonly sequenceTruncated = computed(() => this.allSequence().length === SEQUENCE_LIMIT);
  /**
   * What the pager renders. Falls back to the single loaded photo when the
   * sequence is empty — still in flight, failed, or a photo reached by a link
   * that is not in this trip's list — so the viewer degrades to one slide
   * rather than blanking.
   */
  protected readonly slides = computed<PhotoRef[]>(() => {
    const sequence = this.sequence();
    if (sequence.length > 0) {
      return sequence;
    }
    const current = this.photo();
    return current
      ? [
          {
            id: current.id,
            storagePath: current.storagePath,
            thumbPath: current.thumbPath,
            mediaType: current.mediaType,
            uploadedBy: current.uploadedBy,
          },
        ]
      : [];
  });
  /** Position in the block-filtered sequence, or -1 when it is not in there. */
  private readonly sequenceIndex = computed(() => this.sequence().findIndex((ref) => ref.id === this.photoId()));
  /**
   * Which slide is showing. Clamped, like the dashboard carousel's index: a
   * sequence that shrinks under a block must not strand the pager past its end.
   */
  protected readonly activeIndex = computed(() => {
    const index = this.slides().findIndex((ref) => ref.id === this.photoId());
    return Math.max(0, index);
  });
  protected readonly prevPhotoId = computed(() => {
    const index = this.sequenceIndex();
    return index > 0 ? this.sequence()[index - 1].id : null;
  });
  protected readonly nextPhotoId = computed(() => {
    const sequence = this.sequence();
    const index = this.sequenceIndex();
    return index >= 0 && index < sequence.length - 1 ? sequence[index + 1].id : null;
  });
  /** "4 of 24", or null when this photo is not in the sequence to be counted. */
  protected readonly positionLabel = computed(() => {
    const index = this.sequenceIndex();
    const total = this.sequence().length;
    if (index < 0 || total === 0) {
      return null;
    }
    return `${index + 1} of ${total}${this.sequenceTruncated() ? '+' : ''}`;
  });
  /**
   * The viewer's second line: "Sat, Aug 15 · by Alex · 4 of 24". Parts that
   * cannot be known are dropped rather than faked — a row fetched without
   * `created_at` loses the date, not the whole line.
   *
   * Reading `resolveAuthor` from a computed is deliberate: `DepartedProfiles`
   * defers its signal write past the render pass and caps at one lookup per
   * id, so a late profile lands and this re-renders (F-294).
   */
  protected readonly subtitle = computed(() => {
    const current = this.photo();
    if (!current) {
      return '';
    }
    const parts: string[] = [];
    if (current.createdAt) {
      parts.push(dayLabel(toLocalIsoDate(current.createdAt)));
    }
    parts.push(`by ${this.resolveAuthor(current.uploadedBy).displayName}`);
    const position = this.positionLabel();
    if (position) {
      parts.push(position);
    }
    return parts.join(' · ');
  });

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
  protected readonly sequenceLoadFailed = signal(false);
  // See ChatTabComponent: assigned after an await to restore a failed comment.
  protected readonly draft = signal('');

  constructor() {
    // Keep the active slide and its neighbours signed, so a swipe never lands
    // on a blank frame. Reads `slides` and `activeIndex`; writes `stillUrls`,
    // which it does not read — no cycle.
    effect(() => {
      this.slides();
      this.activeIndex();
      void untracked(() => this.signWindow());
    });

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
      const nextExperienceId = params.get('id')!;
      const nextPhotoId = params.get('photoId')!;

      // Moving within the sequence we already hold — a swipe, an arrow key, a
      // chevron — is the warm path: the pager's slides, the preloaded stills
      // and the repair budgets all stay valid, and only this photo's own state
      // is re-read. Anything else (deep link, refresh, a different trip, or a
      // photo that is not in this list) rebuilds from nothing.
      const inSequence =
        nextExperienceId === this.experienceId &&
        this.sequence().some((ref) => ref.id === nextPhotoId);

      this.experienceId = nextExperienceId;
      this.photoId.set(nextPhotoId);
      this.experience.set(this.experienceService.getById(this.experienceId));

      if (inSequence) {
        void this.loadForPhotoChange();
      } else {
        void this.loadForCurrentParams();
      }
    });
  }

  ngOnDestroy(): void {
    this.paramsSubscription?.unsubscribe();
  }

  /**
   * The cold path: everything is unknown, so everything resets and the
   * sequence is refetched. Runs on a deep link, a refresh, arrival from the
   * timeline, a different experience, or a photo that is not in the sequence
   * we already hold.
   */
  private async loadForCurrentParams(): Promise<void> {
    this.loading.set(true);
    this.photo.set(null);
    this.allSequence.set([]);
    this.sequenceLoadFailed.set(false);
    // Per-photo, keyed by media id: one shared budget would let the first
    // slide to fail consume every other slide's repair, and would carry the
    // "can't play" verdict to the next video the viewer swipes to.
    this.repairAttempted.clear();
    this.unplayableVideoIds.set(new Set());
    this.resetPerPhotoState();

    if (!this.experience()) {
      this.loading.set(false);
      return;
    }

    await Promise.all([
      this.loadPhoto(),
      this.loadComments(),
      this.loadReactions(),
      this.loadSequence(),
    ]);
    this.loading.set(false);

    // Park the track on the photo that was actually opened.
    //
    // This was missing, and it was the whole of the "tapping any photo but the
    // newest opens a viewer that never loads" bug. syncPagerToActive was
    // called from the warm path and from collapsing the sheet, and nowhere
    // else — so a COLD open (a tap from the grid, a deep link, a refresh) left
    // the track at slide 0 while photo() held the tapped photo. Slide 0 is
    // then not the active slide, so it renders a preloaded still, and the
    // preloader only signs active-1/active/active+1: nothing to render, blank
    // screen. Index 0 was the one case that worked, which is why it read as
    // "only the hero opens".
    //
    // AFTER the await, not before: activeIndex is derived from the sequence
    // loadSequence() fetches, so syncing earlier would scroll to a confident 0.
    // 'auto' rather than 'smooth' — arriving somewhere should not animate from
    // a slide the user never asked for, and instant scrolling is also the half
    // this project can actually verify.
    this.syncPagerToActive('auto');
  }

  /**
   * The warm path: the user moved to another photo in the sequence we already
   * hold.
   *
   * Deliberately does NOT flip `loading` or clear `photo()`. Between here and
   * `loadPhoto()` resolving, `photo()` still holds the *previous* photo — and
   * the active slide's `photo()?.id === ref.id` guard means that slide falls
   * back to the still it was already showing as a neighbour. The still is the
   * same signed URL the live element is about to use (F-165), so the swap is
   * invisible; blanking the screen for the round trip would not be.
   *
   * The sequence is not refetched: it is the thing that told us this move was
   * in-sequence in the first place.
   */
  private async loadForPhotoChange(): Promise<void> {
    this.resetPerPhotoState();

    // The DOM is already where the route says it should be when a scroll drove
    // the navigation; anything else (keyboard, chevron, Back) has to be caught
    // up. One comparison is the whole anti-fight guard between the pager and
    // the router.
    if (this.scrollDrivenIndex !== this.activeIndex()) {
      this.syncPagerToActive('smooth');
    }
    this.scrollDrivenIndex = null;

    await Promise.all([this.loadPhoto(), this.loadComments(), this.loadReactions()]);
  }

  /**
   * The state that belongs to *this photo* rather than to this visit. Shared
   * by both load paths so the warm one cannot drift from the cold one.
   */
  private resetPerPhotoState(): void {
    this.photoLoadFailed.set(false);
    this.allComments.set([]);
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
    this.coverError.set(null);
    this.coverSet.set(false);
  }

  private async loadPhoto(): Promise<void> {
    // Filter by experience_id too (not just id): a user who's a member of
    // multiple experiences could otherwise load a photo whose real
    // experience doesn't match the route's :id, which would let a later
    // comment insert carry a mismatched experience_id/media_id pair.
    const { data, error } = await this.supabase.client
      .from('media')
      .select('id, storage_path, thumb_path, caption, uploaded_by, media_type, created_at')
      .eq('id', this.photoId())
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
      // Guarded rather than trusted: a row fetched without the column would
      // otherwise become "Invalid Date" in the subtitle.
      createdAt: data.created_at ? new Date(data.created_at) : null,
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
   *
   * **Keyed by media id, not by page visit.** The viewer renders the active
   * slide and its two neighbours, so a single component-level flag would let
   * whichever slide errored first spend the only repair every other slide had
   * — and would carry a video's "can't play" verdict to the next video the
   * user swiped to.
   */
  protected async repairMediaUrl(id: string): Promise<void> {
    const active = this.photo();
    const isActive = active?.id === id;
    const ref = isActive ? null : this.sequence().find((candidate) => candidate.id === id) ?? null;
    if (!isActive && !ref) {
      return;
    }

    const storagePath = isActive ? active!.storagePath : ref!.storagePath;
    const thumbPath = isActive ? active!.thumbPath : ref!.thumbPath;
    const mediaType = isActive ? active!.mediaType : ref!.mediaType;

    if (this.repairAttempted.has(id)) {
      // A second failure on a URL we just re-signed was never about the URL.
      // For a video that is the only signal available that this browser cannot
      // play the file: MediaError.code reports SRC_NOT_SUPPORTED both for a
      // missing decoder and for a source that would not load, so the codes
      // cannot separate them and the sequence can.
      //
      // Only for the active slide: a neighbour renders a still image, never a
      // player, so it has nothing to say about whether a codec is decodable.
      if (isActive && mediaType === 'video') {
        this.unplayableVideoIds.update((ids) => new Set(ids).add(id));
      }
      return;
    }
    this.repairAttempted.add(id);

    const url = await this.signedUrls.refresh(storagePath);
    const thumbUrl = thumbPath ? await this.signedUrls.refresh(thumbPath) : null;
    if (!url && !thumbUrl) {
      return;
    }

    if (isActive && active) {
      this.photo.set({ ...active, url: url ?? active.url, thumbUrl: thumbUrl ?? active.thumbUrl });
    }

    // The neighbour still, if this row has one on screen, is re-pointed too —
    // otherwise a repaired photo stays broken until it becomes active.
    const still = mediaType === 'video' ? thumbUrl : url;
    if (still) {
      this.stillUrls.update((urls) => new Map(urls).set(id, still));
    }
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
      this.coverError.set(describeRpcWriteError(error, "Couldn't set that as the cover. Try again."));
      return;
    }

    // Confirmed rather than silent: the cover is not visible from this page, so
    // without a state change nothing tells the user it worked.
    this.coverSet.set(true);
    // The dashboard, calendar and map all read the cover from the cached list,
    // so it is re-read rather than left stale behind the user.
    await this.experienceService.load();
  }

  /**
   * The experience's whole photo sequence, newest first — the list the viewer
   * pages through.
   *
   * This query used to select only `id`, compute the two neighbouring ids, and
   * discard the index and the length it had just worked out. Widening it by
   * four narrow columns costs no extra round trip and pays for the position
   * counter, the pager's slides, the block filter and the neighbour preload.
   */
  private async loadSequence(): Promise<void> {
    // Same ordering as the Timeline grid (TimelinePhotoStore.loadPhotos):
    // newest first, and no media_type filter (F-140) — the viewer walks the
    // same stream the grid shows, so skipping videos would make a swipe jump
    // over tiles the user can see.
    const { data, error } = await this.supabase.client
      .from('media')
      .select('id, storage_path, thumb_path, media_type, uploaded_by')
      .eq('experience_id', this.experienceId)
      .order('created_at', { ascending: false })
      .limit(SEQUENCE_LIMIT);

    if (error || !data) {
      // Losing the sequence silently reads as "this is the only photo" — but
      // it's a navigation failure, not a comments failure, so it gets its own
      // signal: loadComments runs concurrently and clears its flag on success.
      // `slides` falls back to the single loaded photo, so the viewer still
      // shows what the user came for.
      this.sequenceLoadFailed.set(true);
      this.allSequence.set([]);
      return;
    }

    this.sequenceLoadFailed.set(false);
    this.allSequence.set(
      data.map((row) => ({
        id: row.id,
        storagePath: row.storage_path,
        thumbPath: row.thumb_path,
        mediaType: toMediaType(row.media_type),
        uploadedBy: row.uploaded_by,
      })),
    );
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
      .eq('media_id', this.photoId())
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
      .eq('media_id', this.photoId());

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
            .eq('media_id', this.photoId())
            .eq('user_id', userId)
            .eq('emoji', tally.emoji)
        : await this.supabase.client
            .from('reactions')
            .insert({ media_id: this.photoId(), user_id: userId, emoji: tally.emoji });

      if (error) {
        this.reactionError.set(describeWriteError(error, "Couldn't save that reaction. Try again."));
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
    } catch (err) {
      this.deletePhotoError.set(describeWriteError(err, "Couldn't delete this photo. Try again."));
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
    const { data: inserted, error } = await this.supabase.client
      .from('comments')
      .insert({
        experience_id: this.experienceId,
        media_id: this.photoId(),
        author_id: userId,
        body: text,
      })
      .select('id')
      .single();

    if (error || !inserted) {
      this.commentError.set(describeWriteError(error, "Couldn't post your comment. Try again."));
      return false;
    }

    await this.loadComments();

    // **A 201 is not proof the row survived** (F-288).
    //
    // `comments.media_id` is ON DELETE CASCADE, so the two orderings differ
    // entirely and only one used to be handled. Delete-wins is fine: the
    // insert fails 23503 and describeWriteError explains it. INSERT-wins was
    // the defect — the insert is accepted, the cascade then takes the row,
    // and the comment is gone with a 201 in hand. Measured: `photo delete ->
    // ok`, `comment write -> ok`, `DB: 0 comment row(s) survive`.
    //
    // The window is not milliseconds: it is every comment written between
    // this page loading and the owner's delete committing. Nothing announced
    // it either — the composer cleared, the draft was discarded, the thread
    // came back empty, and the photo stayed on screen because its signed URL
    // is good for an hour.
    //
    // The reload was already here, so it becomes the check rather than a new
    // round trip. `allComments` rather than the block-filtered view: the
    // author cannot have blocked themselves, and reading the raw signal
    // cannot mistake a filter for a deletion.
    if (!this.allComments().some((comment) => comment.id === inserted.id)) {
      // The photo is gone, so say so with the machinery that already exists.
      // reloadAfterMissingRow() is what the 403/409 effect calls: it re-reads,
      // and when the row is genuinely absent it sets `deletedWhileOpen` — the
      // DEFINITE "This photo was deleted / someone removed it while you were
      // looking at it", rather than the hedged "may have been deleted" that
      // reads as a second malfunction to someone who was just looking at it.
      await this.reloadAfterMissingRow();
      // Set AFTER both reads: they are what make the message true, and a
      // message set first is the F-287 mistake — a loader clearing the very
      // signal that explains it.
      this.commentError.set("That photo was deleted, so your comment wasn't saved.");
      return false;
    }

    return true;
  }
}
