import {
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
import { ExperienceCoverComponent } from '../../dashboard/experience-cover.component';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { dateRangeValidator } from '../shared/date-range-validator';
import { countItemsOutsideRange } from '../itinerary/items-outside-range';
import type { Subscription } from 'rxjs';
import { filter } from 'rxjs/operators';
import { ItineraryItem, describeTripLength, formatDayHeader, formatTime, timeToMinutes } from '../../dashboard/experience';
import { googleCalendarUrl, icsCalendar, type IcsTrip } from '../itinerary/itinerary-ics';
import { ExperienceService } from '../../dashboard/experience.service';
import { ExperienceChatStore } from '../chat/experience-chat.store';
import { ExperienceContext } from './experience-context';
import { ExperienceDetailStore } from './experience-detail.store';
import { ExpensesStore } from '../expenses/expenses.store';
import { IdeasStore } from '../ideas/ideas.store';
import { ItineraryStore, PendingConflict } from '../itinerary/itinerary.store';
import { ModalDirective } from '../../shared/modal.directive';
import { TimelinePhotoStore } from '../timeline/timeline-photo.store';
import { ShoppingStore } from '../shopping/shopping.store';
import { TravelPlansStore } from '../travel/travel-plans.store';
import { ReportSheetComponent } from '../../shared/report-sheet.component';
import { LocationAutocompleteComponent } from '../../shared/location-autocomplete.component';
import { DeadEndComponent } from '../../shared/dead-end.component';
import { Coordinates } from '../../map/geocoding.service';

/**
 * Avatars shown in the banner's stack before the "+N" chip. The design-1d
 * banner has one row for both the title and the people, so the stack is
 * smaller than the old member row's six.
 */
const BANNER_AVATAR_LIMIT = 3;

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
    TravelPlansStore,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ExperienceDetailComponent implements OnInit, OnDestroy {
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
  private readonly travelPlans = inject(TravelPlansStore);
  // Read here only for composerFocused() — the nav-hiding half of the
  // keyboard-docking behavior (design 11b). The realtime channel this store
  // owns is unaffected either way, since it's already provided (and thus
  // constructed) at this level regardless of who injects it.
  protected readonly chat = inject(ExperienceChatStore);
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

  protected readonly bannerAvatarLimit = BANNER_AVATAR_LIMIT;
  protected readonly extraMembers = computed(() => {
    const members = this.experience?.members ?? [];
    return Math.max(0, members.length - BANNER_AVATAR_LIMIT);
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

  // ---- add to calendar -----------------------------------------------------
  //
  // Per-item, one-off. The Google link is a real <a href> (copyable, works
  // without JS — the payment-link precedent), and the .ics is a blob download.
  // Both emit FLOATING times; itinerary-ics.ts carries the reasoning.

  private icsTrip(): IcsTrip {
    const experience = this.context.experience;
    return { name: experience?.name ?? 'trippy', location: experience?.location || null };
  }

  protected googleCalendarUrlFor(item: ItineraryItem): string {
    return googleCalendarUrl(item, this.icsTrip());
  }

  protected downloadItemIcs(item: ItineraryItem): void {
    const ics = icsCalendar([item], this.icsTrip(), new Date());
    // An anchor download is a navigation, not a resource load, so no CSP fetch
    // directive governs the blob: URL — unlike an <img> or <video> src.
    const url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${item.title.replace(/[\\:*?"<>|/]/g, '').trim() || 'event'}.ics`;
    anchor.click();
    URL.revokeObjectURL(url);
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

  private readonly scrollArea = viewChild<ElementRef<HTMLElement>>('scrollArea');

  /** F-271: which member the report sheet is open for. */
  protected readonly reportingMemberId = signal<string | null>(null);

  // ---- bottom tab bar + More sheet (design 1d) ----------------------------
  //
  // Component state, deliberately not store state: the sheet is pure view
  // state with no persistence and no cross-component reader, and adding a
  // member to ExperienceDetailStore forces a store-stubs.ts update in every
  // harness that renders this shell.

  protected readonly moreOpen = signal(false);

  protected openMore(): void {
    this.moreOpen.set(true);
  }

  protected closeMore(): void {
    this.moreOpen.set(false);
  }

  /**
   * The current tab's URL segment, for the More item's active state — Ideas
   * and Shopping live behind the More sheet, so no routerLinkActive can light
   * the button that opens it. Seeded at construction (the router commits the
   * URL before activation instantiates this shell) and refreshed by the
   * existing NavigationEnd subscription.
   */
  private readonly currentTab = signal(this.tabFromUrl());

  private tabFromUrl(): string {
    return this.router.url.split('?')[0].split('/').pop() ?? '';
  }

  protected readonly moreActive = computed(
    () => this.currentTab() === 'ideas' || this.currentTab() === 'shopping' || this.currentTab() === 'getting-there',
  );

  protected barItemClass(active: boolean): string {
    return active
      ? 'text-indigo-600 dark:text-indigo-400'
      : 'text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300';
  }

  protected barLabelClass(active: boolean): string {
    return active ? 'text-[10px] font-bold' : 'text-[10px] font-medium';
  }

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

    // The banner and bottom bar need no view measurement, so the listener that
    // used to wait for ngAfterViewInit registers here.
    document.addEventListener('visibilitychange', this.onVisibilityChange);

    // This component is the persistent parent shell for the tabs (only the
    // <router-outlet> content underneath swaps on tab switches, not this
    // component itself), so per-navigation state is reset here: the scroll
    // position, the More sheet, and the More item's active reading.
    this.navigationSubscription = this.router.events
      .pipe(filter((event): event is NavigationEnd => event instanceof NavigationEnd))
      .subscribe(() => {
        this.experienceService.refresh();
        this.currentTab.set(this.tabFromUrl());
        this.moreOpen.set(false);
        const scrollEl = this.scrollArea()?.nativeElement;
        if (scrollEl) {
          scrollEl.scrollTop = 0;
        }
      });
  }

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
    this.travelPlans.refresh();
  };

  ngOnDestroy(): void {
    this.navigationSubscription?.unsubscribe();
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
  }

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
