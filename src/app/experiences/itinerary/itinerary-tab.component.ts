import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  afterRenderEffect,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  ItineraryItem,
  blockColorForId,
  formatDateRange,
  formatDayHeader,
  formatTime,
  timeToMinutes,
  todayLocalIsoDate,
} from '../../dashboard/experience';
import { ExperienceContext } from '../shell/experience-context';
import { ItineraryStore } from './itinerary.store';
import { ModalDirective } from '../../shared/modal.directive';
import { environment } from '../../../environments/environment';
import { TravelPlansStore } from '../travel/travel-plans.store';
import { TravelDayEvent, boardTime, travelEventDetail, travelEventTitle, travelEventsOn, formatBoardTime } from '../travel/travel-board';
import { ActivatedRoute, Router } from '@angular/router';
import { describeRpcWriteError } from '../../core/supabase-error';

interface ItineraryLayoutEntry {
  item: ItineraryItem;
  left: string;
  width: string;
}

type ItineraryViewMode = 'agenda' | 'calendar';

@Component({
  selector: 'app-itinerary-tab',
  templateUrl: './itinerary-tab.component.html',
  imports: [FormsModule, ModalDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ItineraryTabComponent {
  protected readonly itinerary = inject(ItineraryStore);
  protected readonly context = inject(ExperienceContext);
  private readonly travelPlans = inject(TravelPlansStore);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  // ---- view mode (agenda / calendar toggle) ---------------------------------
  //
  // Persisted per experience, versioned like the member-filter key it
  // replaces: `v1` so a later change in what the stored string means can't be
  // misread under the old meaning.
  private readonly viewModeStorageKey = `trippy-itinerary-view-v1:${this.context.experience?.id ?? ''}`;
  protected readonly viewMode = signal<ItineraryViewMode>(
    localStorage.getItem(this.viewModeStorageKey) === 'calendar' ? 'calendar' : 'agenda',
  );

  protected setViewMode(mode: ItineraryViewMode): void {
    this.viewMode.set(mode);
    localStorage.setItem(this.viewModeStorageKey, mode);
  }

  constructor() {
    // Constructed per navigation; the store is not — this is what makes
    // switching tabs re-read instead of showing whatever was fetched on entry
    // into the experience (F-113). Travel plans feed the derived rows below,
    // so they re-read on the same trigger.
    this.itinerary.refresh();
    this.travelPlans.refresh();

    // The agenda's default day: today, if the trip is currently in progress,
    // else the first trip day. The null-check is the whole guard — once set,
    // this never fires again even when itineraryDays() updates again on a
    // later background refresh, so a manual chip tap is never overridden.
    effect(() => {
      const days = this.itinerary.itineraryDays();
      if (days.length === 0 || this.selectedDay() !== null) {
        return;
      }
      const experience = this.context.experience;
      const today = todayLocalIsoDate();
      const inRange = !!experience && experience.startDate <= today && today <= experience.endDate;
      this.selectedDay.set(inRange ? today : days[0].date);
    });

    // The selected day chip scrolls into view every time selection changes —
    // that re-firing is wanted, unlike the calendar's one-shot positioning
    // below.
    afterRenderEffect(() => {
      const date = this.selectedDay();
      const row = this.chipRow()?.nativeElement;
      if (!date || !row) {
        return;
      }
      row.querySelector<HTMLElement>(`[data-date="${date}"]`)?.scrollIntoView({ inline: 'center', block: 'nearest' });
    });

    // The calendar's initial window position and scroll, run exactly once
    // per session (guarded by hasPositionedCalendar, not by the dependencies
    // this effect reads) — a naive effect reading itineraryDays() directly
    // would re-run on every background refresh and silently snap a user's
    // scroll position back after they had already paged or scrolled. Reads
    // used only to compute the position, not to decide whether to run, are
    // wrapped in untracked() so they can't be what re-triggers this.
    afterRenderEffect(() => {
      if (this.hasPositionedCalendar || this.viewMode() !== 'calendar') {
        return;
      }
      const days = this.itinerary.itineraryDays();
      if (days.length === 0) {
        return;
      }
      this.hasPositionedCalendar = true;

      const experience = untracked(() => this.context.experience);
      const today = todayLocalIsoDate();
      const inRange = !!experience && experience.startDate <= today && today <= experience.endDate;
      const startIndex = inRange ? Math.max(days.findIndex((d) => d.date === today), 0) : 0;
      this.calendarWindowStart.set(startIndex);

      const scroller = this.calendarScroller()?.nativeElement;
      if (!scroller) {
        return;
      }
      const columnWidth = this.calendarColumnWidth(scroller);
      if (columnWidth) {
        scroller.scrollLeft = startIndex * columnWidth;
      }

      const visibleDates = new Set(days.slice(startIndex, startIndex + this.CALENDAR_VISIBLE_DAYS).map((d) => d.date));
      const earliestItem = days
        .filter((d) => visibleDates.has(d.date))
        .flatMap((d) => d.items)
        .sort((a, b) => timeToMinutes(a.startTime) - timeToMinutes(b.startTime))[0];
      if (earliestItem) {
        scroller.querySelector<HTMLElement>(`[data-item-id="${earliestItem.id}"]`)?.scrollIntoView({ block: 'nearest' });
      }
    });
  }

  // ---- agenda -----------------------------------------------------------------

  protected readonly selectedDay = signal<string | null>(null);
  private readonly chipRow = viewChild<ElementRef<HTMLElement>>('chipRow');

  protected selectDay(date: string): void {
    this.selectedDay.set(date);
  }

  protected readonly selectedDayItems = computed<ItineraryItem[]>(() => {
    const date = this.selectedDay();
    if (!date) {
      return [];
    }
    const day = this.itinerary.itineraryDays().find((d) => d.date === date);
    return day ? this.sortByStart(day.items) : [];
  });

  private sortByStart(items: ItineraryItem[]): ItineraryItem[] {
    return [...items].sort(
      (a, b) => timeToMinutes(a.startTime) - timeToMinutes(b.startTime) || timeToMinutes(a.endTime) - timeToMinutes(b.endTime),
    );
  }

  // ---- derived travel rows (PR B) ------------------------------------------
  //
  // The share trigger has claimed "was added to the itinerary" since PR A;
  // these rows are what make that sentence true. Derived from
  // TravelPlansStore at render — never itinerary_items rows, so the feed
  // (which reads itinerary_items server-side) and the RSVP machinery cannot
  // see them by construction. Read-only here; a tap lands on the board,
  // where the actions live.

  protected readonly selectedDayTravelEvents = computed<TravelDayEvent[]>(() => {
    const date = this.selectedDay();
    return date ? travelEventsOn(this.travelPlans.plans(), date) : [];
  });

  /** The agenda's combined list: items and travel rows on one time rail. */
  protected readonly selectedDayEntries = computed<
    ({ kind: 'item'; item: ItineraryItem } | { kind: 'travel'; event: TravelDayEvent })[]
  >(() => {
    const entries: ({ kind: 'item'; item: ItineraryItem; minutes: number } | { kind: 'travel'; event: TravelDayEvent; minutes: number })[] = [
      ...this.selectedDayItems().map((item) => ({ kind: 'item' as const, item, minutes: timeToMinutes(item.startTime) })),
      // A timeless travel row sinks to the end (the board's own rule): it has
      // no place on the rail, and inventing one would claim a time nobody gave.
      ...this.selectedDayTravelEvents().map((event) => ({
        kind: 'travel' as const,
        event,
        minutes: event.time === null ? Number.POSITIVE_INFINITY : timeToMinutes(event.time),
      })),
    ];
    return entries.sort((a, b) => a.minutes - b.minutes);
  });

  protected travelTitle(event: TravelDayEvent): string {
    return travelEventTitle(event.plan, this.context.resolveAuthor(event.plan.userId).displayName);
  }

  protected travelDetail(event: TravelDayEvent): string | null {
    return travelEventDetail(event.plan);
  }

  protected travelTime(event: TravelDayEvent): string | null {
    return event.time ? formatBoardTime(event.time) : null;
  }

  /** Timed travel events only — the calendar grid needs a rail position. */
  protected timedTravelEventsFor(date: string): TravelDayEvent[] {
    return travelEventsOn(this.travelPlans.plans(), date).filter((event) => event.time !== null);
  }

  protected travelMarkerTop(event: TravelDayEvent): number {
    const [hour, minute] = (event.time ?? '00:00').split(':').map(Number);
    return (hour + minute / 60 - this.hours()[0]) * this.ROW_HEIGHT;
  }

  protected openTravelBoard(event: TravelDayEvent): void {
    this.router.navigate(['../getting-there'], {
      relativeTo: this.route,
      state: { selectTravelChip: { direction: event.plan.direction, date: event.plan.date } },
    });
  }

  /**
   * Splits a "HH:MM" time into its clock face and AM/PM parts for the
   * agenda card's stacked time column ("8:30" over "AM").
   *
   * Computed from the raw hour rather than by splitting formatTime()'s
   * locale-formatted output — ICU inserts a narrow no-break space before
   * AM/PM in some environments, which a plain `.split(' ')` would silently
   * mis-parse.
   */
  protected timeParts(time: string): { clock: string; period: string } {
    const [hourStr, minute] = time.split(':');
    const hour = Number(hourStr);
    const period = hour < 12 ? 'AM' : 'PM';
    const displayHour = hour % 12 === 0 ? 12 : hour % 12;
    return { clock: `${displayHour}:${minute}`, period };
  }

  /** "8:30 – 10:00 AM" when both times share a period, else "11:00 AM – 1:00 PM". */
  protected metaTimeRange(item: ItineraryItem): string {
    const start = this.timeParts(item.startTime);
    const end = this.timeParts(item.endTime);
    if (start.period === end.period) {
      return `${start.clock} – ${end.clock} ${end.period}`;
    }
    return `${start.clock} ${start.period} – ${end.clock} ${end.period}`;
  }

  protected visibleAttendees(item: ItineraryItem) {
    return this.itinerary.attendingMembers(item).slice(0, 3);
  }

  protected extraAttendeeCount(item: ItineraryItem): number {
    return Math.max(0, this.itinerary.attendingMembers(item).length - 3);
  }

  // ---- calendar -----------------------------------------------------------------

  protected readonly ROW_HEIGHT = 56;
  protected readonly MIN_EVENT_HEIGHT = 24;
  protected readonly CALENDAR_VISIBLE_DAYS = 3;

  protected readonly calendarWindowStart = signal(0);
  private hasPositionedCalendar = false;
  private readonly calendarScroller = viewChild<ElementRef<HTMLElement>>('calendarScroller');

  protected readonly calendarRangeLabel = computed(() => {
    const days = this.itinerary.itineraryDays();
    if (days.length === 0) {
      return '';
    }
    const start = this.calendarWindowStart();
    const visible = days.slice(start, start + this.CALENDAR_VISIBLE_DAYS);
    return formatDateRange(visible[0].date, visible[visible.length - 1].date);
  });

  protected readonly canPageCalendarBack = computed(() => this.calendarWindowStart() > 0);
  protected readonly canPageCalendarForward = computed(
    () => this.calendarWindowStart() + this.CALENDAR_VISIBLE_DAYS < this.itinerary.itineraryDays().length,
  );

  private calendarColumnWidth(scroller: HTMLElement): number {
    return scroller.querySelector<HTMLElement>('[data-day-column]')?.offsetWidth ?? 0;
  }

  protected onCalendarScroll(event: Event): void {
    const el = event.target as HTMLElement;
    const columnWidth = this.calendarColumnWidth(el);
    if (!columnWidth) {
      return;
    }
    const maxStart = Math.max(0, this.itinerary.itineraryDays().length - this.CALENDAR_VISIBLE_DAYS);
    const index = Math.round(el.scrollLeft / columnWidth);
    this.calendarWindowStart.set(Math.max(0, Math.min(index, maxStart)));
  }

  protected pageCalendar(direction: -1 | 1): void {
    const el = this.calendarScroller()?.nativeElement;
    if (!el) {
      return;
    }
    const columnWidth = this.calendarColumnWidth(el);
    if (!columnWidth) {
      return;
    }
    el.scrollBy({ left: direction * this.CALENDAR_VISIBLE_DAYS * columnWidth, behavior: 'smooth' });
  }

  // Lays out a day's items so overlapping ones sit side by side instead of
  // fully covering each other. Events are chained into overlap groups (A
  // overlaps B, B overlaps C, ...) and each group gets its own column count,
  // so a busy afternoon doesn't narrow an unrelated morning event.
  protected layoutDayItems(items: ItineraryItem[]): ItineraryLayoutEntry[] {
    const sorted = this.sortByStart(items);

    const groups: ItineraryItem[][] = [];
    let group: ItineraryItem[] = [];
    let groupEnd = -Infinity;
    for (const item of sorted) {
      const start = timeToMinutes(item.startTime);
      if (group.length > 0 && start >= groupEnd) {
        groups.push(group);
        group = [];
        groupEnd = -Infinity;
      }
      group.push(item);
      groupEnd = Math.max(groupEnd, timeToMinutes(item.endTime));
    }
    if (group.length > 0) {
      groups.push(group);
    }

    const result: ItineraryLayoutEntry[] = [];
    for (const g of groups) {
      // Greedy column assignment: reuse the first column whose previous
      // occupant has already ended by this item's start time.
      const columnEnds: number[] = [];
      const columnByItemId = new Map<string, number>();
      for (const item of g) {
        const start = timeToMinutes(item.startTime);
        const end = timeToMinutes(item.endTime);
        let column = columnEnds.findIndex((colEnd) => colEnd <= start);
        if (column === -1) {
          column = columnEnds.length;
          columnEnds.push(end);
        } else {
          columnEnds[column] = end;
        }
        columnByItemId.set(item.id, column);
      }

      const columns = columnEnds.length;
      for (const item of g) {
        const column = columnByItemId.get(item.id)!;
        result.push({
          item,
          left: `calc(${(column / columns) * 100}% + 2px)`,
          width: `calc(${100 / columns}% - 4px)`,
        });
      }
    }
    return result;
  }

  protected readonly hours = computed<number[]>(() => {
    const items = this.itinerary.itineraryDays().flatMap((d) => d.items);
    // Travel markers position on this same rail, so their hours must widen
    // it too — a 6 AM landing with no 6 AM event would otherwise render
    // above the grid's top edge.
    const travelHours = this.travelPlans
      .plans()
      .map((plan) => boardTime(plan, plan.direction))
      .filter((time): time is string => time !== null)
      .map((time) => Number(time.split(':')[0]));
    const startHours = [...items.map((item) => Number(item.startTime.split(':')[0])), ...travelHours];
    const endHours = [
      ...items.map((item) => {
        const [h, m] = item.endTime.split(':').map(Number);
        return m > 0 ? h + 1 : h;
      }),
      ...travelHours.map((h) => h + 1),
    ];

    const start = Math.max(0, Math.min(8, ...startHours) - 1);
    const end = Math.min(23, Math.max(20, ...endHours) + 1);

    return Array.from({ length: end - start + 1 }, (_, i) => start + i);
  });

  /** "8A", "9A", "12P" — the calendar rail's compact hour label. */
  calendarHourLabel(hour: number): string {
    const period = hour < 12 ? 'A' : 'P';
    const displayHour = hour % 12 === 0 ? 12 : hour % 12;
    return `${displayHour}${period}`;
  }

  eventTop(item: ItineraryItem): number {
    const [hour, minute] = item.startTime.split(':').map(Number);
    return (hour + minute / 60 - this.hours()[0]) * this.ROW_HEIGHT;
  }

  eventHeight(item: ItineraryItem): number {
    const durationMinutes = timeToMinutes(item.endTime) - timeToMinutes(item.startTime);
    return Math.max(this.MIN_EVENT_HEIGHT, (durationMinutes / 60) * this.ROW_HEIGHT);
  }

  /**
   * The block background: the owner's hue at -700, not the -500 the avatars
   * use. White text fails AA on all eight -500 shades (F-231).
   */
  eventColor(item: ItineraryItem): string {
    return blockColorForId(item.ownerId);
  }

  /**
   * Whether a block is tall enough to carry its time line as well as its title.
   *
   * At 12 px/leading-tight the title needs 15 px, the time line 14 px, and the
   * block's own padding 8 — so below 40 px something has to give, and the time
   * is the part the grid position already tells you. Before F-231 both lines
   * were always rendered, which is why they had been shrunk to 10 px and 9 px
   * to fit a 24 px minimum block.
   */
  showsTime(item: ItineraryItem): boolean {
    return this.eventHeight(item) >= 40;
  }

  // ---- shared -----------------------------------------------------------------

  dayHeader(date: string): string {
    return formatDayHeader(date);
  }

  time(time: string): string {
    return formatTime(time);
  }

  weekdayLabel(date: string): string {
    return new Date(date + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short' });
  }

  dayNumber(date: string): number {
    return new Date(date + 'T00:00:00').getDate();
  }

  openItem(item: ItineraryItem) {
    this.itinerary.openItem(item);
  }

  /** The day a FAB tap targets: the selected agenda day, or the calendar's leading visible day. */
  protected readonly fabTargetDate = computed<string | null>(() => {
    if (this.viewMode() === 'agenda') {
      return this.selectedDay();
    }
    return this.itinerary.itineraryDays()[this.calendarWindowStart()]?.date ?? null;
  });

  // ---- add-event form -----------------------------------------------------------------

  protected readonly addingForDate = signal<string | null>(null);
  protected readonly titleError = signal<string | null>(null);
  protected readonly timeError = signal<string | null>(null);
  protected newItemTitle: string | null = '';
  protected newItemStartTime: string | null = '08:00';
  protected newItemEndTime: string | null = '09:00';
  protected newItemPrivate = false;
  protected readonly selectedInviteeIds = signal<Set<string>>(new Set());

  protected readonly inviteCandidatesForNewItem = computed(() =>
    (this.context.experience?.members ?? []).filter((m) => !this.context.isMe(m)),
  );

  protected openFab(): void {
    const date = this.fabTargetDate();
    if (date) {
      this.startAddItem(date);
    }
  }

  startAddItem(date: string) {
    this.newItemTitle = '';
    this.newItemStartTime = '08:00';
    this.newItemEndTime = '09:00';
    this.newItemPrivate = false;
    this.selectedInviteeIds.set(new Set());
    this.titleError.set(null);
    this.timeError.set(null);
    this.addingForDate.set(date);
  }

  cancelAddItem() {
    this.titleError.set(null);
    this.timeError.set(null);
    this.addingForDate.set(null);
  }

  isInvitee(memberId: string): boolean {
    return this.selectedInviteeIds().has(memberId);
  }

  toggleInvitee(memberId: string): void {
    this.selectedInviteeIds.update((ids) => {
      const next = new Set(ids);
      if (next.has(memberId)) {
        next.delete(memberId);
      } else {
        next.add(memberId);
      }
      return next;
    });
  }

  /**
   * Validates the add-event form and creates the item if it holds.
   *
   * Every rejection path has to leave the form as the user left it and say what
   * is missing. It did neither: the template submitted with
   * `addItem(); itemForm.resetForm()`, so the reset ran even when this method
   * bailed — an empty title wiped all four fields, kept the modal open and
   * explained nothing, and the one message that did exist described time inputs
   * the same reset had just blanked. Same shape as the chat composer's bug, in a
   * second form (see `chat-composer.spec.ts`); the reset is gone from the
   * template, and closing the modal is now the only thing that clears the form.
   *
   * Both fields are checked before either returns, so one submit reports
   * everything that is wrong rather than revealing it a field at a time.
   */
  addItem() {
    const date = this.addingForDate();
    if (!date) {
      return;
    }

    const title = (this.newItemTitle ?? '').trim();
    this.titleError.set(title ? null : 'Give the event a title.');

    // The store falls back to a default end time when one isn't usable, which is
    // right for an absent value and wrong for a mis-set one: 14:00-13:00 would
    // silently become 14:00-15:00. Say so instead of quietly changing it. A
    // blank *start* time is the same trade in the other direction — it used to
    // become 08:00 with no mention, which is a guess at where the event goes, so
    // it is now incomplete rather than defaulted.
    const startTime = this.newItemStartTime ?? '';
    if (!startTime) {
      this.timeError.set('Set a start time.');
    } else if (this.newItemEndTime && timeToMinutes(this.newItemEndTime) <= timeToMinutes(startTime)) {
      this.timeError.set('End time must be after the start time.');
    } else {
      this.timeError.set(null);
    }

    if (this.titleError() || this.timeError()) {
      return;
    }

    const inviteeIds = this.newItemPrivate ? [] : Array.from(this.selectedInviteeIds());
    this.itinerary.addItem(date, startTime, this.newItemEndTime, title, this.newItemPrivate, inviteeIds);
    this.addingForDate.set(null);
  }

  // ---- calendar subscription (the live feed) --------------------------------
  //
  // The sheet shows a per-user, per-experience feed URL a calendar app polls.
  // The token arrives when the sheet OPENS, not at construction: it is a
  // credential, and minting one for every member who merely looks at the
  // itinerary would scatter capability URLs nobody asked for.

  protected readonly feedSheetOpen = signal(false);
  protected readonly feedUrl = signal<string | null>(null);
  protected readonly feedError = signal<string | null>(null);
  protected readonly rotatingFeed = signal(false);
  /** 'idle' | 'copied' | 'failed' — the Zelle copy button's guarded pattern. */
  protected readonly feedCopyState = signal<'idle' | 'copied' | 'failed'>('idle');

  private feedUrlFor(token: string): string {
    return `${environment.supabaseUrl}/functions/v1/itinerary-feed?token=${token}`;
  }

  /** The webcal: spelling of the same URL — Apple Calendar opens it directly. */
  protected webcalUrl(): string | null {
    const url = this.feedUrl();
    return url ? url.replace(/^https:/, 'webcal:') : null;
  }

  /** Google's add-by-URL entry point, with the feed URL as the cid. */
  protected googleSubscribeUrl(): string | null {
    const webcal = this.webcalUrl();
    return webcal ? `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcal)}` : null;
  }

  protected async openFeedSheet(): Promise<void> {
    this.feedSheetOpen.set(true);
    this.feedCopyState.set('idle');
    this.feedError.set(null);
    if (this.feedUrl()) {
      return; // Get-or-create server-side; no need to re-fetch a shown URL.
    }
    try {
      this.feedUrl.set(this.feedUrlFor(await this.itinerary.feedToken()));
    } catch (err) {
      // One wording for every failure — except the demo account's, whose
      // refusal is the one thing here that IS actionable (create an account).
      this.feedError.set(describeRpcWriteError(err, "Couldn't get your calendar link. Try again."));
    }
  }

  protected closeFeedSheet(): void {
    this.feedSheetOpen.set(false);
  }

  protected async copyFeedUrl(): Promise<void> {
    const url = this.feedUrl();
    if (!url) {
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      this.feedCopyState.set('copied');
    } catch {
      // writeText rejects in an insecure context or on refused permission, and
      // an unhandled rejection leaves the button silently reading "Copy".
      this.feedCopyState.set('failed');
    }
  }

  protected async rotateFeed(): Promise<void> {
    if (this.rotatingFeed()) {
      return;
    }
    this.rotatingFeed.set(true);
    this.feedError.set(null);
    this.feedCopyState.set('idle');
    try {
      this.feedUrl.set(this.feedUrlFor(await this.itinerary.rotateFeedToken()));
    } catch {
      this.feedError.set("Couldn't reset the link. The old one still works.");
    } finally {
      this.rotatingFeed.set(false);
    }
  }
}
