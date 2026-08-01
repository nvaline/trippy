import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ItineraryItem, formatDayHeader, formatTime, timeToMinutes } from '../../dashboard/experience';
import { ExperienceDetailStore } from '../experience-detail.store';

@Component({
  selector: 'app-itinerary-tab',
  templateUrl: './itinerary-tab.component.html',
  imports: [FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ItineraryTabComponent {
  protected readonly store = inject(ExperienceDetailStore);

  protected readonly addingForDate = signal<string | null>(null);
  protected newItemTitle: string | null = '';
  protected newItemStartTime: string | null = '08:00';
  protected newItemEndTime: string | null = '09:00';
  protected newItemPrivate = false;
  protected readonly selectedInviteeIds = signal<Set<string>>(new Set());

  protected readonly inviteCandidatesForNewItem = computed(() =>
    (this.store.experience?.members ?? []).filter((m) => !this.store.isMe(m)),
  );

  protected readonly ROW_HEIGHT = 48;
  protected readonly MIN_EVENT_HEIGHT = 24;

  protected readonly hours = computed<number[]>(() => {
    const items = this.store.itineraryDays().flatMap((d) => d.items);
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
    this.store.openItem(item);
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
    this.store.addItem(date, this.newItemStartTime || '08:00', this.newItemEndTime, title, this.newItemPrivate, inviteeIds);
    this.addingForDate.set(null);
  }
}
