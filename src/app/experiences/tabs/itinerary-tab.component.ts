import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ItineraryItem, formatDayHeader, formatTime, timeToMinutes } from '../../dashboard/experience';
import { ExperienceContext } from '../experience-context';
import { ItineraryStore } from '../itinerary.store';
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
  protected readonly context = inject(ExperienceContext);

  protected readonly addingForDate = signal<string | null>(null);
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

  private readonly memberFilterStorageKey = `trippy-itinerary-filter:${this.context.experience?.id ?? ''}`;
  protected readonly visibleMemberIds = signal<Set<string>>(this.loadVisibleMemberIds());

  protected readonly filteredItineraryDays = computed(() => {
    const visible = this.visibleMemberIds();
    return this.itinerary.itineraryDays().map((day) => ({
      date: day.date,
      items: this.layoutDayItems(day.items.filter((item) => visible.has(item.owner.id))),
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

  openItem(item: ItineraryItem) {
    this.itinerary.openItem(item);
  }

  isMemberVisible(memberId: string): boolean {
    return this.visibleMemberIds().has(memberId);
  }

  toggleMemberFilter(memberId: string): void {
    this.visibleMemberIds.update((ids) => {
      const next = new Set(ids);
      if (next.has(memberId)) {
        next.delete(memberId);
      } else {
        next.add(memberId);
      }
      this.saveVisibleMemberIds(next);
      return next;
    });
  }

  // A missing storage key means "never customized" (show everyone). A present
  // key with an empty array is a deliberate "show no one" choice and must be
  // respected, not treated as unset.
  private loadVisibleMemberIds(): Set<string> {
    const allIds = (this.context.experience?.members ?? []).map((m) => m.id);
    const raw = localStorage.getItem(this.memberFilterStorageKey);
    if (raw === null) {
      return new Set(allIds);
    }

    try {
      const stored: string[] = JSON.parse(raw);
      return new Set(stored.filter((id) => allIds.includes(id)));
    } catch {
      return new Set(allIds);
    }
  }

  private saveVisibleMemberIds(ids: Set<string>): void {
    localStorage.setItem(this.memberFilterStorageKey, JSON.stringify([...ids]));
  }

  startAddItem(date: string) {
    this.newItemTitle = '';
    this.newItemStartTime = '08:00';
    this.newItemEndTime = '09:00';
    this.newItemPrivate = false;
    this.selectedInviteeIds.set(new Set());
    this.addingForDate.set(date);
  }

  cancelAddItem() {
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

  addItem() {
    const date = this.addingForDate();
    const title = (this.newItemTitle ?? '').trim();
    if (!date || !title) {
      return;
    }

    const inviteeIds = this.newItemPrivate ? [] : Array.from(this.selectedInviteeIds());
    this.itinerary.addItem(date, this.newItemStartTime || '08:00', this.newItemEndTime, title, this.newItemPrivate, inviteeIds);
    this.addingForDate.set(null);
  }
}
