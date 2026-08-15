import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  OnDestroy,
  OnInit,
  afterNextRender,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { DatePipe } from '@angular/common';
import { ExperienceCoverComponent } from '../dashboard/experience-cover.component';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { dateRangeValidator } from './date-range-validator';
import { countItemsOutsideRange } from './items-outside-range';
import type { Subscription } from 'rxjs';
import { filter } from 'rxjs/operators';
import { ItineraryItem, describeTripLength, formatDayHeader, formatTime, timeToMinutes } from '../dashboard/experience';
import { ExperienceService } from '../dashboard/experience.service';
import { ExperienceChatStore } from './experience-chat.store';
import { ExperienceContext } from './experience-context';
import { ExperienceDetailStore } from './experience-detail.store';
import { ExpensesStore } from './expenses.store';
import { IdeasStore } from './ideas.store';
import { ItineraryStore, PendingConflict } from './itinerary.store';
import { ModalDirective } from '../shared/modal.directive';
import { TimelinePhotoStore } from './timeline-photo.store';
import { ShoppingStore } from './shopping.store';
import { ReportSheetComponent } from '../shared/report-sheet.component';
import { LocationAutocompleteComponent } from '../shared/location-autocomplete.component';
import { DeadEndComponent } from '../shared/dead-end.component';
import { Coordinates } from '../map/geocoding.service';

// How much of a wheel/touch scroll's delta (in px) it takes to fully
// collapse the header — tunable "animation distance," not a real
// scrollable length.
const HEADER_SHRINK_DISTANCE = 150;
// Fraction of the cover image's natural height removed once fully
// collapsed (a 66% reduction leaves it at 34% of its original height).
const HEADER_SHRINK_FRACTION = 0.66;
// How far into the shrink gesture (0-1) the back/delete buttons and member
// row's contents finish fading out. Deliberately faster than the height
// collapse itself, which spans the full gesture — otherwise the fade and
// the clipping race each other and users briefly see a half-clipped
// avatar/button rather than it just cleanly not being there anymore.
const HEADER_CHROME_FADE_FRACTION = 0.4;

/**
 * Ceiling on the cover photo, as a fraction of viewport height. 0.32 leaves
 * roughly 300px of content on a 720px laptop, where the unclamped aspect ratio
 * left 64px.
 */
const COVER_MAX_VIEWPORT_FRACTION = 0.32;

/**
 * Where the back button ends, measured from the cover's top: `top-4` (16px)
 * plus `h-9` (36px). It is exempt from the chrome fade — it is the only way out
 * of an experience — so unlike the buttons beside it, it is still there when the
 * cover has finished collapsing, and the title must not climb underneath it.
 */
const BACK_BUTTON_BOTTOM_PX = 52;

/** Clear air between that button and the title block below it. */
const TITLE_CLEARANCE_PX = 8;

/** The title block's own offset from the bottom of the cover (`bottom-4`). */
const TITLE_BOTTOM_INSET_PX = 16;

/** Child routes of the experience shell, in the order the pills render. */
const TAB_ROUTES = ['chat', 'timeline', 'itinerary', 'ideas', 'expenses', 'shopping'] as const;

/**
 * How far a pointer must travel horizontally before a press on the tab bar
 * becomes a scrub. Below this it is a tap, and taps must reach the routerLink
 * anchors exactly as they always have.
 */
const SCRUB_THRESHOLD_PX = 10;

/**
 * The height the cover *would* take from its aspect ratio alone.
 *
 * Its rendered height can't be measured directly once there's anything to
 * re-measure for: `[style.height.px]` pins it, so getBoundingClientRect would
 * just read back the value we set. Deriving it from the current width and the
 * ratio the stylesheet actually applied (`aspect-[16/9]`, `sm:aspect-[21/9]`)
 * keeps this honest without duplicating those numbers in TypeScript.
 */
function naturalHeightOf(element: HTMLElement): number {
  const rect = element.getBoundingClientRect();
  const declared = getComputedStyle(element).aspectRatio;
  const [w, h] = declared.split('/').map((part) => Number.parseFloat(part.trim()));

  return Number.isFinite(w) && Number.isFinite(h) && h > 0 ? rect.width * (h / w) : rect.height;
}

@Component({
  selector: 'app-experience-detail',
  templateUrl: './experience-detail.component.html',
  imports: [RouterLink, RouterLinkActive, RouterOutlet, ModalDirective, DatePipe, ReactiveFormsModule, FormsModule, ExperienceCoverComponent, ReportSheetComponent, LocationAutocompleteComponent, DeadEndComponent],
  // ExperienceContext must be listed before the stores that inject it.
  providers: [
    ExperienceContext,
    ExperienceDetailStore,
    TimelinePhotoStore,
    ExperienceChatStore,
    ItineraryStore,
    IdeasStore,
    ExpensesStore,
    ShoppingStore,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ExperienceDetailComponent implements OnInit, AfterViewInit, OnDestroy {
  protected readonly store = inject(ExperienceDetailStore);
  // The item detail, conflict and invite-picker modals render in this shell's
  // own template rather than in the itinerary tab, which is why the store is
  // provided here and reachable from here.
  protected readonly itinerary = inject(ItineraryStore);
  // Only for the tab-bar dot — the Expenses tab injects the same instance.
  protected readonly expenses = inject(ExpensesStore);
  // Not rendered here; injected so the visibility handler below can refresh
  // every store the shell provides, including tabs that aren't currently open.
  private readonly ideas = inject(IdeasStore);
  private readonly photos = inject(TimelinePhotoStore);
  private readonly shoppingStore = inject(ShoppingStore);
  protected readonly context = inject(ExperienceContext);
  private readonly router = inject(Router);

  private readonly experienceService = inject(ExperienceService);

  // Distinguishes "this experience isn't yours / doesn't exist" from "we never
  // managed to fetch your experiences at all" — both leave getById() returning
  // undefined, but only one of them is the user's fault to act on.
  protected readonly loadFailed = this.experienceService.loadFailed;

  // A getter for the same reason ExperienceContext's is one: the template must
  // re-read the cached row so an edit (F-142) repaints the hero immediately.
  protected get experience() {
    return this.context.experience;
  }
  protected readonly isCreator = this.store.isCreator;

  protected readonly extraMembers = computed(() => {
    const members = this.experience?.members ?? [];
    return Math.max(0, members.length - 6);
  });

  // ---- edit experience (F-142) -------------------------------------------

  private readonly fb = inject(FormBuilder);

  // No `name` control: an experience cannot be renamed after creation (see
  // EditExperienceInput). The modal shows the name as read-only context so it
  // is clear which experience is being edited.
  protected readonly editForm = this.fb.nonNullable.group(
    {
      location: [''],
      startDate: ['', Validators.required],
      endDate: [''],
    },
    { validators: dateRangeValidator },
  );

  private readonly editFormValue = toSignal(this.editForm.valueChanges, {
    initialValue: this.editForm.getRawValue(),
  });

  /**
   * Itinerary items that would fall outside the dates currently typed into the
   * edit form.
   *
   * A warning, never a block. Narrowing a trip's dates is a legitimate edit and
   * the items survive it untouched — but `experienceDays` generates the day grid
   * from start_date..end_date, so anything outside the new range stops being
   * rendered and would otherwise vanish with no explanation.
   */
  protected readonly itemsOutsideEditedRange = computed(() => {
    const { startDate, endDate } = this.editFormValue();
    return countItemsOutsideRange(
      this.itinerary.itinerary().map((item) => item.date),
      startDate ?? '',
      endDate ?? '',
    );
  });

  /**
   * What the edited dates mean — the create form's summary line, here for
   * parity. Matters more in this dialog than it looks: a one-day trip reopens
   * with a BLANK end field (see openEditExperience), so without this line the
   * blank reads as "unset" when it actually means "same day".
   */
  protected readonly editTripLength = computed(() => {
    const { startDate, endDate } = this.editFormValue();
    return describeTripLength(startDate ?? '', endDate ?? '');
  });

  /**
   * Hands off from the edit dialog to the delete one.
   *
   * Closing edit first rather than stacking the two: nested dialogs give the
   * focus trap two hosts and a user two Escapes to press, and the second one
   * lands them back in a form they were leaving. One dialog at a time.
   */
  protected startExperienceDelete(): void {
    this.store.closeEditExperience();
    this.store.openExperienceDelete();
  }

  protected openEditExperience(): void {
    const experience = this.experience;
    if (!experience) {
      return;
    }

    this.editForm.reset({
      location: experience.location,
      startDate: experience.startDate,
      // An experience whose end equals its start is a one-day trip; showing
      // the end date back as blank matches how the create form takes it.
      endDate: experience.endDate === experience.startDate ? '' : experience.endDate,
    });
    this.editPickedCoords.set(null);
    this.store.openEditExperience();
  }

  /**
   * What the conflict dialog's confirm button finishes doing, per action.
   *
   * A method rather than a ternary chain in the template: with four kinds the
   * chain silently fell through to "accept" for the one added last (F-145),
   * which promised the wrong outcome on a button that deletes events first.
   */
  protected conflictActionLabel(kind: PendingConflict['kind']): string {
    switch (kind) {
      case 'create':
        return 'continue';
      case 'edit':
        return 'save';
      case 'join':
        return 'join';
      case 'acceptInvite':
        return 'accept';
    }
  }

  // ---- edit itinerary item (F-145) ---------------------------------------

  protected editItemTitle = '';
  protected editItemDate = '';
  protected editItemStartTime = '';
  protected editItemEndTime = '';
  protected readonly editItemError = signal<string | null>(null);

  // ---- focus management inside the item modal (F-221) ---------------------
  //
  // Five controls in the item modal remove themselves when clicked — the
  // edit/delete row swaps for a confirm or an edit form, the invite button
  // swaps for the picker — and a removed element drops keyboard focus to
  // <body>, outside the dialog that ModalDirective's Escape/Tab handling is
  // bound to. photo-detail's focusAfterRender is the established pattern; the
  // target choices follow its rule: entering an edit focuses the field,
  // entering a delete-confirm focuses **Cancel** (so Enter-momentum cannot
  // delete, F-084/F-062), and backing out focuses the control you came from.

  private readonly injector = inject(Injector);
  private readonly editItemTitleInput = viewChild<ElementRef<HTMLElement>>('editItemTitleInput');
  private readonly itemEditButton = viewChild<ElementRef<HTMLElement>>('itemEditButton');
  private readonly itemDeleteButton = viewChild<ElementRef<HTMLElement>>('itemDeleteButton');
  private readonly itemDeleteCancel = viewChild<ElementRef<HTMLElement>>('itemDeleteCancel');
  private readonly invitePickerRegion = viewChild<ElementRef<HTMLElement>>('invitePickerRegion');
  private readonly inviteMoreButton = viewChild<ElementRef<HTMLElement>>('inviteMoreButton');

  private focusAfterRender(target: () => HTMLElement | undefined): void {
    afterNextRender(() => target()?.focus(), { injector: this.injector });
  }

  protected startItemDeleteConfirm(): void {
    this.itinerary.confirmingDelete.set(true);
    this.focusAfterRender(() => this.itemDeleteCancel()?.nativeElement);
  }

  protected cancelItemDeleteConfirm(): void {
    this.itinerary.confirmingDelete.set(false);
    this.focusAfterRender(() => this.itemDeleteButton()?.nativeElement);
  }

  protected cancelItemEdit(): void {
    this.itinerary.cancelEditingItem();
    this.focusAfterRender(() => this.itemEditButton()?.nativeElement);
  }

  protected openItemInvitePicker(item: ItineraryItem): void {
    this.itinerary.openInviteMembersPicker(item.id);
    // The first candidate toggle is what the user came to press; falling back
    // to the region covers the "everyone's already invited" rendering.
    this.focusAfterRender(() => {
      const region = this.invitePickerRegion()?.nativeElement;
      return region?.querySelector<HTMLElement>('button') ?? region;
    });
  }

  protected closeItemInvitePicker(): void {
    this.itinerary.closeInviteMembersPicker();
    this.focusAfterRender(() => this.inviteMoreButton()?.nativeElement);
  }

  protected startItemEdit(item: ItineraryItem): void {
    this.editItemTitle = item.title;
    this.editItemDate = item.date;
    this.editItemStartTime = item.startTime;
    this.editItemEndTime = item.endTime;
    this.editItemError.set(null);
    this.itinerary.startEditingSelectedItem();
    this.focusAfterRender(() => this.editItemTitleInput()?.nativeElement);
  }

  protected saveItemEdit(item: ItineraryItem): void {
    const title = this.editItemTitle.trim();
    if (!title) {
      this.editItemError.set('Give the event a title.');
      return;
    }

    // The database's check (end_time > start_time) would refuse this anyway,
    // but as a raw constraint error rather than something actionable — the
    // same reason the add form validates it here (F-145 shares add's rule).
    if (timeToMinutes(this.editItemEndTime) <= timeToMinutes(this.editItemStartTime)) {
      this.editItemError.set('End time must be after the start time.');
      return;
    }

    this.editItemError.set(null);
    this.itinerary.editItem(item.id, this.editItemDate, this.editItemStartTime, this.editItemEndTime, title);
  }

  /**
   * The location autocomplete's latest answer: exact coordinates while the
   * location field holds a picked suggestion, null the moment it is edited.
   * Reset on every dialog open so a pick from a previous edit cannot leak
   * into this one. A signal because the "pinned" confirmation line renders
   * off it and must appear and disappear live.
   */
  protected readonly editPickedCoords = signal<Coordinates | null>(null);

  /** The couldn't-load dead end told users to reload without offering one (F-106). */
  protected reloadPage(): void {
    location.reload();
  }

  protected async submitEditExperience(): Promise<void> {
    if (this.editForm.invalid) {
      this.editForm.markAllAsTouched();
      return;
    }

    const { location, startDate, endDate } = this.editForm.getRawValue();
    await this.store.saveExperience({ location, startDate, endDate: endDate || startDate }, this.editPickedCoords());
  }

  private readonly coverContainer = viewChild<ElementRef<HTMLDivElement>>('coverContainer');
  private readonly coverTitle = viewChild<ElementRef<HTMLDivElement>>('coverTitle');
  private readonly tabNav = viewChild<ElementRef<HTMLElement>>('tabNav');
  private readonly memberRow = viewChild<ElementRef<HTMLDivElement>>('memberRow');
  private readonly scrollArea = viewChild<ElementRef<HTMLElement>>('scrollArea');

  // 0 = full size, 1 = fully collapsed. Scroll-jacked: while this is
  // between 0 and 1, wheel/touch scroll intent shrinks/grows the header
  // instead of moving the content underneath — only once it reaches 1
  // does the content itself start scrolling (and only once the content
  // is scrolled back to its own top does further upward scroll intent
  // start re-expanding the header).
  /** F-271: which member the report sheet is open for. */
  protected readonly reportingMemberId = signal<string | null>(null);

  protected readonly headerShrink = signal(0);
  private readonly naturalCoverHeight = signal(0);
  /** The title block's rendered height — one line or two, plus the date row. */
  private readonly titleHeight = signal(0);
  private readonly naturalMemberRowHeight = signal(0);

  private readonly viewportHeight = signal(window.innerHeight);

  /**
   * The cover is `aspect-[21/9]` of the full width above `sm`, which on a
   * 1280px laptop is 548px of a 720px viewport — leaving 64px for the
   * itinerary, chat or expenses underneath, i.e. the actual app (F-083).
   *
   * Clamping to a fraction of the viewport rather than the width keeps a
   * landscape cover from eating the page. It also *raises* the phone case
   * (~270px against the 219px the aspect ratio gives at 390px wide), so this
   * is a floor as much as a ceiling.
   */
  /**
   * How short the cover may get before the title runs into the back button.
   *
   * The title is anchored `bottom-4`, so it climbs as the cover collapses. With
   * the back button no longer fading out, a 66% collapse slid the name behind
   * it — measured on a real trip name, which is the case that matters: a
   * two-line `line-clamp-2` name is twice the height of the one-line name this
   * would have been eyeballed against.
   *
   * Derived from the measured title rather than a tuned constant for exactly
   * that reason. A fraction that clears a one-line name does not clear a
   * two-line one, and the difference is invisible until someone names a trip
   * "Sarah & Michael's Wedding Weekend".
   */
  private readonly minCoverHeightPx = computed(
    () => BACK_BUTTON_BOTTOM_PX + TITLE_CLEARANCE_PX + this.titleHeight() + TITLE_BOTTOM_INSET_PX,
  );

  protected readonly coverHeightPx = computed(() => {
    const natural = Math.min(this.naturalCoverHeight(), this.viewportHeight() * COVER_MAX_VIEWPORT_FRACTION);
    if (natural <= 0) {
      return null;
    }

    const collapsed = natural * (1 - HEADER_SHRINK_FRACTION * this.headerShrink());
    // `min(natural, …)` on the floor as well: on a short viewport the cover can
    // already be smaller than the floor would ask for, and growing it *past* its
    // natural size to make room would be a stranger bug than the one this fixes.
    return Math.max(collapsed, Math.min(natural, this.minCoverHeightPx()));
  });

  // Reaches 0 well before the shrink gesture finishes — see
  // HEADER_CHROME_FADE_FRACTION above.
  protected readonly chromeOpacity = computed(() =>
    Math.max(0, 1 - this.headerShrink() / HEADER_CHROME_FADE_FRACTION),
  );

  // The member row's own background is nearly the same near-black/near-white
  // color as the page behind it, so fading its opacity alone barely reads
  // as "disappearing" — collapsing its height too makes it visibly go away
  // instead of relying on a subtle color blend.
  protected readonly memberRowHeightPx = computed(() => {
    const natural = this.naturalMemberRowHeight();
    return natural > 0 ? natural * (1 - this.headerShrink()) : null;
  });

  // The row's own py-4 padding doesn't shrink just because its height is
  // bound to 0 — box-sizing: border-box still reserves at least the
  // padding's own space — so this needs to shrink in lockstep too.
  protected readonly memberRowPaddingPx = computed(() => 16 * (1 - this.headerShrink()));

  private navigationSubscription: Subscription | null = null;

  ngOnInit(): void {
    // The roster has no tab component of its own to re-read it on entry the way
    // the five stores do, so this shell is where that belongs (F-285). Fired
    // here for the initial entry and again on every tab navigation below, so
    // switching to Expenses re-reads who is on the trip at the same moment it
    // re-reads what they owe. Gated, so a burst of tab switches is one fetch.
    this.experienceService.refresh();

    // Arriving from the create page with nobody invited in-app: the share link
    // is the only way to bring the group, so the invite modal — which holds
    // the link, the share sheet and the friend list — opens itself at exactly
    // that moment. Router state rather than a query param so the URL stays
    // shareable; cleared immediately because history.state survives a reload
    // in some browsers, and a refresh of the trip page must not re-open it.
    if (history.state?.['openInvite']) {
      history.replaceState({}, '');
      this.store.openInviteModal();
    }

    // This component is the persistent parent shell for the Chat/Timeline/
    // Itinerary/Ideas/Expenses tabs (only the <router-outlet> content
    // underneath swaps on tab switches, not this component itself), so the
    // header's scroll-collapse state would otherwise carry over from
    // whichever tab you were just on — reset it fresh on every navigation.
    this.navigationSubscription = this.router.events
      .pipe(filter((event): event is NavigationEnd => event instanceof NavigationEnd))
      .subscribe(() => {
        this.experienceService.refresh();
        this.resetHeaderState();
      });
  }

  private resetHeaderState(): void {
    this.headerShrink.set(0);
    const scrollEl = this.scrollArea()?.nativeElement;
    if (scrollEl) {
      scrollEl.scrollTop = 0;
    }
  }

  /**
   * Re-measure the header's natural size. Skipped while the header is
   * collapsed: the elements are bound to their shrunken heights then, so
   * measuring mid-gesture would bake a collapsed value in as "natural" and the
   * header could never grow back. A resize during a collapse is rare, and the
   * next reset (any tab navigation) re-measures anyway.
   */
  private measureHeader(): void {
    this.viewportHeight.set(window.innerHeight);

    if (this.headerShrink() > 0) {
      return;
    }

    const coverEl = this.coverContainer()?.nativeElement;
    if (coverEl) {
      this.naturalCoverHeight.set(naturalHeightOf(coverEl));
    }

    const titleEl = this.coverTitle()?.nativeElement;
    if (titleEl) {
      // Never pinned by a style binding, so unlike the cover this can be read
      // directly — and it changes with the name's wrap, which is the point.
      this.titleHeight.set(titleEl.getBoundingClientRect().height);
    }

    const memberRowEl = this.memberRow()?.nativeElement;
    if (memberRowEl) {
      this.naturalMemberRowHeight.set(memberRowEl.getBoundingClientRect().height);
    }
  }

  private readonly onResize = (): void => this.measureHeader();

  /**
   * A tab left open goes stale silently — the audit measured one showing
   * "Everyone's settled up" against three live expenses after 38 minutes, which
   * no amount of tab-switching would have corrected (F-113). Coming back to the
   * window is the moment to re-read; each store rate-limits itself.
   *
   * Chat is excluded deliberately: it has a realtime channel, and that channel
   * backfills on rejoin (F-111).
   *
   * The roster joined this list for F-285. It is the one dataset here that a
   * single client can never keep current by itself — it changes only when
   * *someone else* joins, leaves, or is promoted — and leaving it out while
   * refreshing the expenses that reference it is what rendered a live member's
   * debt under "(no longer a member)".
   */
  private readonly onVisibilityChange = (): void => {
    if (document.visibilityState !== 'visible') {
      return;
    }

    this.experienceService.refresh();
    this.expenses.refresh();
    this.itinerary.refresh();
    this.ideas.refresh();
    this.photos.refresh();
    this.shoppingStore.refresh();
  };

  // ---- tab bar scrub (slide-to-select) -----------------------------------
  //
  // A finger can slide along the pill bar and release on a tab, the way an iOS
  // segmented control scrubs. While sliding, the highlight follows the finger
  // as a *preview*; the navigation happens once, on release — each tab is a
  // lazy-loaded route whose stores refresh on entry, so navigating live at
  // every crossing would load several pages in one gesture.

  /** True while a slide is in progress; drives the label hide below `sm`. */
  protected readonly scrubbing = signal(false);
  /** The pill under the finger, 0-4, or null outside a scrub. */
  protected readonly scrubIndex = signal<number | null>(null);

  /**
   * The sliding highlight's box, in the nav's own coordinates.
   *
   * A single absolutely-positioned thumb glides between pills with a CSS
   * transition. The class-swap highlight cannot do this: it moves the color
   * between separate elements, and there is nothing continuous for a
   * transition to animate — which read as the highlight "snapping rigidly"
   * from link to link.
   *
   * Measured in a requestAnimationFrame rather than inline: entering a scrub
   * hides the labels, which is itself a reflow, and rects read in the same
   * handler are the pre-reflow ones. One frame behind the finger at 60fps is
   * invisible; a thumb parked on stale geometry is not.
   */
  protected readonly thumbBox = signal<{ left: number; top: number; width: number; height: number } | null>(null);
  private thumbRaf: number | null = null;

  private scrubPointerId: number | null = null;
  private scrubStartX = 0;
  private scrubStartY = 0;
  /**
   * After a scrub commits, the browser still delivers a click to the anchor the
   * gesture *started* on — which would navigate to the wrong tab. Armed on
   * release and disarmed on the very next tick, so an absent click (pointer
   * capture makes delivery browser-dependent) can never swallow a later tap.
   */
  private suppressNextClick = false;

  protected onNavPointerDown(event: PointerEvent): void {
    if (!event.isPrimary || event.button !== 0) {
      return;
    }
    this.scrubPointerId = event.pointerId;
    this.scrubStartX = event.clientX;
    this.scrubStartY = event.clientY;
  }

  protected onNavPointerMove(event: PointerEvent): void {
    if (event.pointerId !== this.scrubPointerId) {
      return;
    }

    if (!this.scrubbing()) {
      const dx = event.clientX - this.scrubStartX;
      const dy = event.clientY - this.scrubStartY;
      // Horizontal, decisively: a mostly-vertical wobble is someone's thumb
      // resting on the bar mid-scroll, not a scrub.
      if (Math.abs(dx) < SCRUB_THRESHOLD_PX || Math.abs(dx) <= Math.abs(dy)) {
        return;
      }
      this.scrubbing.set(true);
      try {
        this.tabNav()?.nativeElement.setPointerCapture(event.pointerId);
      } catch {
        // Synthetic pointer events (specs) have no active pointer to capture.
      }
    }

    this.scrubIndex.set(this.pillIndexAt(event.clientX));
    this.scheduleThumbMeasure();
  }

  private scheduleThumbMeasure(): void {
    if (this.thumbRaf !== null) {
      return;
    }
    this.thumbRaf = requestAnimationFrame(() => {
      this.thumbRaf = null;
      const index = this.scrubIndex();
      const navEl = this.tabNav()?.nativeElement;
      if (index === null || !navEl) {
        return;
      }
      const pill = navEl.querySelectorAll('a')[index] as HTMLElement | undefined;
      if (pill) {
        // offsetLeft/offsetTop are relative to the nav (it is position:
        // relative for exactly this), so no viewport arithmetic can drift.
        this.thumbBox.set({
          left: pill.offsetLeft,
          top: pill.offsetTop,
          width: pill.offsetWidth,
          height: pill.offsetHeight,
        });
      }
    });
  }

  protected onNavPointerUp(event: PointerEvent): void {
    if (event.pointerId !== this.scrubPointerId) {
      return;
    }

    const index = this.scrubbing() ? this.scrubIndex() : null;
    if (index === null) {
      // A tap: the anchor's own routerLink click is about to handle it.
      this.endScrub();
      return;
    }

    this.suppressNextClick = true;
    setTimeout(() => (this.suppressNextClick = false));

    const id = this.experience?.id;
    const route = TAB_ROUTES[index];
    if (id && !this.router.url.split('?')[0].endsWith(`/${route}`)) {
      // The scrub state outlives the release, on purpose: ending it now would
      // hand the highlight back to the still-current route for the frames the
      // navigation takes, and the thumb would visibly jump backwards before
      // landing. It ends when routerLinkActive is ready to take over in place.
      void this.router.navigate(['/experiences', id, route]).finally(() => this.endScrub());
    } else {
      this.endScrub();
    }
  }

  protected onNavPointerCancel(event: PointerEvent): void {
    if (event.pointerId !== this.scrubPointerId) {
      return;
    }
    this.endScrub();
  }

  private endScrub(): void {
    this.scrubPointerId = null;
    this.scrubbing.set(false);
    this.scrubIndex.set(null);
    this.thumbBox.set(null);
    if (this.thumbRaf !== null) {
      cancelAnimationFrame(this.thumbRaf);
      this.thumbRaf = null;
    }
  }

  /**
   * Live rects rather than a cache: hiding the labels at scrub entry is itself
   * a reflow, and a cache taken before it settles is exactly the stale-geometry
   * bug the hide exists to prevent. Five rect reads per move is nothing.
   */
  private pillIndexAt(x: number): number {
    const pills = Array.from(this.tabNav()?.nativeElement.querySelectorAll('a') ?? []);
    for (let i = 0; i < pills.length; i++) {
      if (x < pills[i].getBoundingClientRect().right) {
        return i;
      }
    }
    // Past the right edge (the pointer is captured, so x can leave the bar):
    // clamp to the last pill, mirroring the loop's implicit left clamp.
    return Math.max(0, pills.length - 1);
  }

  private readonly onNavClickCapture = (event: MouseEvent): void => {
    if (this.suppressNextClick) {
      this.suppressNextClick = false;
      event.preventDefault();
      // Capture phase, so this stops the event before it ever reaches the
      // anchor's routerLink handler — preventDefault alone is not enough.
      event.stopPropagation();
    }
  };

  /**
   * The pill's color classes. During a scrub the gliding thumb carries the
   * background, so the pill under the finger recolors only its content —
   * giving both pills a background would double-paint while the thumb is
   * mid-glide between them.
   */
  protected pillClass(index: number, routerActive: boolean): string {
    if (this.scrubbing()) {
      return this.scrubIndex() === index
        ? 'text-white'
        : 'text-gray-500 dark:text-gray-400';
    }
    return routerActive
      ? 'bg-indigo-600 text-white shadow-sm'
      : 'text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200';
  }

  /**
   * The active tab's label is what makes its pill wider than its neighbours
   * below `sm`, so while a scrub is live every label hides and all five pills
   * sit at equal width — the targets stay still under the finger for the whole
   * slide. At `sm`+ every label is always visible and nothing here changes.
   */
  protected labelClass(routerActive: boolean): string {
    return !this.scrubbing() && routerActive ? '' : 'hidden sm:inline';
  }

  ngAfterViewInit(): void {
    this.measureHeader();

    // Without this the cover keeps whatever height it had when the component
    // first rendered — resize a phone-width window to desktop, or rotate a
    // phone, and it stays pinned at the old measurement (F-083).
    window.addEventListener('resize', this.onResize);
    document.addEventListener('visibilitychange', this.onVisibilityChange);

    // Capture phase, which a template binding cannot express: the post-scrub
    // click must be stopped before it descends to the anchor's routerLink
    // handler, and a bubble listener on the nav runs after it.
    this.tabNav()?.nativeElement.addEventListener('click', this.onNavClickCapture, { capture: true });

    const scrollEl = this.scrollArea()?.nativeElement;
    if (scrollEl) {
      scrollEl.addEventListener('wheel', this.onWheel, { passive: false });
      scrollEl.addEventListener('touchstart', this.onTouchStart, { passive: true });
      scrollEl.addEventListener('touchmove', this.onTouchMove, { passive: false });
      // 'scroll' doesn't bubble, so this needs the capture phase to also
      // catch a tab's own nested scroll container (e.g. Chat's message
      // list, which scrolls internally rather than scrolling <main> — see
      // resolveScrollTarget below).
      scrollEl.addEventListener('scroll', this.onScroll, { passive: true, capture: true });
    }
  }

  ngOnDestroy(): void {
    this.navigationSubscription?.unsubscribe();
    window.removeEventListener('resize', this.onResize);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.tabNav()?.nativeElement.removeEventListener('click', this.onNavClickCapture, { capture: true });
    if (this.thumbRaf !== null) {
      cancelAnimationFrame(this.thumbRaf);
    }

    const scrollEl = this.scrollArea()?.nativeElement;
    if (scrollEl) {
      scrollEl.removeEventListener('wheel', this.onWheel);
      scrollEl.removeEventListener('touchstart', this.onTouchStart);
      scrollEl.removeEventListener('touchmove', this.onTouchMove);
      scrollEl.removeEventListener('scroll', this.onScroll, { capture: true });
    }
  }

  // Some tabs (e.g. Chat) scroll their own nested container instead of
  // <main> itself (see the "constrain chat to its own scroll area" work),
  // so the relevant scrollable element for gating/positioning purposes
  // isn't always <main> — it's whichever scrollable ancestor of the actual
  // event target is the one that would really move. Falls back to <main>
  // if no such nested container is found (which is also correctly "no
  // overflow" when <main> itself doesn't overflow either).
  private resolveScrollTarget(eventTarget: EventTarget | null): HTMLElement {
    const mainEl = this.scrollArea()!.nativeElement;

    let el = eventTarget instanceof Element ? eventTarget : null;
    while (el && el !== mainEl) {
      const overflowY = getComputedStyle(el).overflowY;
      if ((overflowY === 'auto' || overflowY === 'scroll') && el.scrollHeight > el.clientHeight) {
        return el as HTMLElement;
      }
      el = el.parentElement;
    }

    return mainEl;
  }

  // Safety net: browsers can let a wheel/touch scroll's momentum ("fling")
  // phase bypass preventDefault (deliberately, so a page can't trap a
  // fling forever), which could otherwise leave content scrolled while
  // the header still looks fully expanded. Whenever content is scrolled
  // at all, the header should always read as collapsed.
  private readonly onScroll = (event: Event): void => {
    const scrolledEl = event.target as HTMLElement | null;
    if (scrolledEl && scrolledEl.scrollTop > 0 && this.headerShrink() < 1) {
      this.headerShrink.set(1);
    }
  };

  // Collapsing only makes sense if there's actually overflow content for it
  // to reveal — on a tab with too little content to scroll (e.g. Timeline
  // with just a couple of photos), there's nothing for the shrink to
  // "make room for," so scrolling down should just do nothing. Expanding
  // back is never gated on overflow, though: if the header arrived here
  // already collapsed (state persists across tab switches) a user should
  // still be able to scroll up to bring it back.
  /**
   * Live query rather than a stored boolean: the setting can change mid-session,
   * and a `MediaQueryList` needs no listener — and therefore no teardown — to
   * report a current answer from `.matches`.
   */
  private readonly reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  private applyShrinkDelta(delta: number, scrollEl: HTMLElement): boolean {
    const shrink = this.headerShrink();

    // The scroll-jack is the largest motion effect in the app and it is driven
    // by JavaScript, so no media query in the stylesheet can reach it (F-109).
    // Under reduced motion the header still collapses — the space it frees is
    // functional, and F-083 was `<main>` left 64px tall — but it does so in one
    // step, and the scroll is never intercepted: returning false here means no
    // preventDefault, so the content scrolls natively instead of the finger
    // dragging the header through intermediate sizes.
    if (this.reducedMotion.matches) {
      if (delta > 0 && shrink < 1 && scrollEl.scrollHeight > scrollEl.clientHeight) {
        this.headerShrink.set(1);
      } else if (delta < 0 && scrollEl.scrollTop <= 0 && shrink > 0) {
        this.headerShrink.set(0);
      }
      return false;
    }

    if (delta > 0 && shrink < 1 && scrollEl.scrollHeight > scrollEl.clientHeight) {
      this.headerShrink.set(Math.min(1, shrink + delta / HEADER_SHRINK_DISTANCE));
      return true;
    }

    if (delta < 0 && scrollEl.scrollTop <= 0 && shrink > 0) {
      this.headerShrink.set(Math.max(0, shrink + delta / HEADER_SHRINK_DISTANCE));
      return true;
    }

    return false;
  }

  private readonly onWheel = (event: WheelEvent): void => {
    const scrollEl = this.resolveScrollTarget(event.target);

    if (this.applyShrinkDelta(event.deltaY, scrollEl)) {
      event.preventDefault();
    }
  };

  private touchStartY = 0;

  private readonly onTouchStart = (event: TouchEvent): void => {
    this.touchStartY = event.touches[0].clientY;
  };

  private readonly onTouchMove = (event: TouchEvent): void => {
    const scrollEl = this.resolveScrollTarget(event.target);

    const currentY = event.touches[0].clientY;
    const delta = this.touchStartY - currentY; // positive = finger moving up = scrolling down
    this.touchStartY = currentY;

    if (this.applyShrinkDelta(delta, scrollEl)) {
      event.preventDefault();
    }
  };

  dayHeader(date: string): string {
    return formatDayHeader(date);
  }

  time(time: string): string {
    return formatTime(time);
  }

  isMe(member: { id: string }): boolean {
    return this.context.isMe(member);
  }
}
