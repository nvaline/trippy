import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ItineraryItem, blockColorForId, formatDayHeader, formatTime, timeToMinutes } from '../../dashboard/experience';
import { ExperienceContext } from '../experience-context';
import { ItineraryStore } from '../itinerary.store';
import { isMemberVisible, parseHiddenMemberIds, toggleMemberHidden } from './member-filter';
import { ModalDirective } from '../../shared/modal.directive';

interface ItineraryLayoutEntry {
  item: ItineraryItem;
  left: string;
  width: string;
}

@Component({
  selector: 'app-itinerary-tab',
  templateUrl: './itinerary-tab.component.html',
  imports: [FormsModule, ModalDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ItineraryTabComponent {
  protected readonly itinerary = inject(ItineraryStore);

  constructor() {
    // Constructed per navigation; the store is not — this is what makes
    // switching tabs re-read instead of showing whatever was fetched on entry
    // into the experience (F-113).
    this.itinerary.refresh();
  }
  protected readonly context = inject(ExperienceContext);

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

  protected readonly ROW_HEIGHT = 48;
  protected readonly MIN_EVENT_HEIGHT = 24;

  // v2: the stored value is now the set of *hidden* ids, not visible ones. The
  // key is versioned so an old allow-list isn't read under the new meaning,
  // which would invert every user's filter.
  private readonly memberFilterStorageKey = `trippy-itinerary-filter-v2:${this.context.experience?.id ?? ''}`;
  protected readonly hiddenMemberIds = signal<Set<string>>(
    parseHiddenMemberIds(localStorage.getItem(this.memberFilterStorageKey)),
  );

  protected readonly filteredItineraryDays = computed(() => {
    const hidden = this.hiddenMemberIds();
    return this.itinerary.itineraryDays().map((day) => ({
      date: day.date,
      items: this.layoutDayItems(day.items.filter((item) => isMemberVisible(hidden, item.owner.id))),
    }));
  });

  // Lays out a day's items so overlapping ones sit side by side instead of
  // fully covering each other. Events are chained into overlap groups (A
  // overlaps B, B overlaps C, ...) and each group gets its own column count,
  // so a busy afternoon doesn't narrow an unrelated morning event.
  private layoutDayItems(items: ItineraryItem[]): ItineraryLayoutEntry[] {
    const sorted = [...items].sort(
      (a, b) => timeToMinutes(a.startTime) - timeToMinutes(b.startTime) || timeToMinutes(a.endTime) - timeToMinutes(b.endTime),
    );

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
    const items = this.filteredItineraryDays().flatMap((d) => d.items.map((entry) => entry.item));
    const startHours = items.map((item) => Number(item.startTime.split(':')[0]));
    const endHours = items.map((item) => {
      const [h, m] = item.endTime.split(':').map(Number);
      return m > 0 ? h + 1 : h;
    });

    const start = Math.max(0, Math.min(8, ...startHours) - 1);
    const end = Math.min(23, Math.max(20, ...endHours) + 1);

    return Array.from({ length: end - start + 1 }, (_, i) => start + i);
  });

  dayHeader(date: string): string {
    return formatDayHeader(date);
  }

  time(time: string): string {
    return formatTime(time);
  }

  hourLabel(hour: number): string {
    const period = hour < 12 ? 'AM' : 'PM';
    const displayHour = hour % 12 === 0 ? 12 : hour % 12;
    return `${displayHour} ${period}`;
  }

  weekdayLabel(date: string): string {
    return new Date(date + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short' });
  }

  dayNumber(date: string): number {
    return new Date(date + 'T00:00:00').getDate();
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
    return blockColorForId(item.owner.id);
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

  openItem(item: ItineraryItem) {
    this.itinerary.openItem(item);
  }

  isMemberVisible(memberId: string): boolean {
    return isMemberVisible(this.hiddenMemberIds(), memberId);
  }

  toggleMemberFilter(memberId: string): void {
    this.hiddenMemberIds.update((ids) => {
      const next = toggleMemberHidden(ids, memberId);
      localStorage.setItem(this.memberFilterStorageKey, JSON.stringify([...next]));
      return next;
    });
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
}
