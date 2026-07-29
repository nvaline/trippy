import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { ExperienceService } from '../dashboard/experience.service';
import {
  ChatMessage,
  CURRENT_USER_INITIALS,
  Idea,
  ItineraryItem,
  addMinutesToTime,
  experienceDays,
  formatDayHeader,
  formatTime,
  mockChatMessages,
  mockIdeas,
  mockItinerary,
  mockPhotoThumbnails,
  timeToMinutes,
} from '../dashboard/experience';

type Tab = 'chat' | 'timeline' | 'itinerary' | 'ideas' | 'expenses';

interface ItineraryDay {
  date: string;
  items: ItineraryItem[];
}

type PendingConflict =
  | {
      kind: 'create';
      date: string;
      startTime: string;
      endTime: string;
      title: string;
      private: boolean;
      sourceIdeaId?: string;
      conflicts: ItineraryItem[];
    }
  | { kind: 'join'; itemId: string; conflicts: ItineraryItem[] };

const DEFAULT_DURATION_MINUTES = 60;

@Component({
  selector: 'app-experience-detail',
  templateUrl: './experience-detail.component.html',
  imports: [RouterLink, FormsModule, DatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ExperienceDetailComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly experienceService = inject(ExperienceService);

  protected readonly experience = this.experienceService.getById(this.route.snapshot.paramMap.get('id')!);
  protected readonly photos = this.experience ? mockPhotoThumbnails(this.experience) : [];

  protected readonly activeTab = signal<Tab>('timeline');

  protected readonly extraMembers = computed(() => {
    const members = this.experience?.members ?? [];
    return Math.max(0, members.length - 6);
  });

  // Chat
  protected readonly messages = signal<ChatMessage[]>(this.experience ? mockChatMessages(this.experience) : []);
  protected draft: string | null = '';

  // Itinerary
  protected readonly itinerary = signal<ItineraryItem[]>(this.experience ? mockItinerary(this.experience) : []);
  protected readonly addingForDate = signal<string | null>(null);
  protected newItemTitle: string | null = '';
  protected newItemStartTime: string | null = '08:00';
  protected newItemEndTime: string | null = '09:00';
  protected newItemPrivate = false;

  protected readonly days = computed(() => (this.experience ? experienceDays(this.experience) : []));

  protected readonly itineraryDays = computed<ItineraryDay[]>(() => {
    if (!this.experience) {
      return [];
    }

    const visible = this.itinerary().filter(
      (item) => !item.private || item.owner.initials === CURRENT_USER_INITIALS,
    );

    return experienceDays(this.experience).map((date) => ({
      date,
      items: visible.filter((item) => item.date === date).sort((a, b) => a.startTime.localeCompare(b.startTime)),
    }));
  });

  protected readonly ROW_HEIGHT = 48;
  protected readonly MIN_EVENT_HEIGHT = 24;

  protected readonly hours = computed<number[]>(() => {
    const items = this.itineraryDays().flatMap((d) => d.items);
    const startHours = items.map((item) => Number(item.startTime.split(':')[0]));
    const endHours = items.map((item) => {
      const [h, m] = item.endTime.split(':').map(Number);
      return m > 0 ? h + 1 : h;
    });

    const start = Math.max(0, Math.min(8, ...startHours) - 1);
    const end = Math.min(23, Math.max(20, ...endHours) + 1);

    return Array.from({ length: end - start + 1 }, (_, i) => start + i);
  });

  // Ideas
  protected readonly ideas = signal<Idea[]>(this.experience ? mockIdeas(this.experience) : []);
  protected newIdeaText: string | null = '';
  protected readonly addingIdeaId = signal<string | null>(null);
  protected readonly ideaItineraryItemIds = signal<Map<string, string>>(new Map());
  protected ideaItemDate: string | null = '';
  protected ideaItemStartTime: string | null = '08:00';
  protected ideaItemEndTime: string | null = '09:00';
  protected ideaItemPrivate = false;

  protected readonly sortedIdeas = computed(() => [...this.ideas()].sort((a, b) => b.votes.length - a.votes.length));

  setTab(tab: Tab) {
    this.activeTab.set(tab);
  }

  isMe(member: { initials: string }): boolean {
    return member.initials === CURRENT_USER_INITIALS;
  }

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

  // Itinerary item modal
  protected readonly selectedItemId = signal<string | null>(null);
  protected readonly confirmingDelete = signal(false);
  protected readonly notifications = signal<{ id: string; text: string }[]>([]);

  protected readonly selectedItem = computed(
    () => this.itinerary().find((item) => item.id === this.selectedItemId()) ?? null,
  );

  openItem(item: ItineraryItem) {
    this.selectedItemId.set(item.id);
    this.confirmingDelete.set(false);
  }

  closeItemModal() {
    this.selectedItemId.set(null);
    this.confirmingDelete.set(false);
  }

  isAttending(item: ItineraryItem, member: { initials: string }): boolean {
    return item.attendees.includes(member.initials);
  }

  hasJoined(item: ItineraryItem): boolean {
    return item.attendees.includes(CURRENT_USER_INITIALS);
  }

  joinSelectedItem() {
    const item = this.selectedItem();
    if (!item) {
      return;
    }

    const conflicts = this.findConflicts(item.date, item.startTime, item.endTime);
    if (conflicts.length > 0) {
      this.pendingConflict.set({ kind: 'join', itemId: item.id, conflicts });
      return;
    }

    this.addAttendee(item.id);
  }

  private addAttendee(itemId: string) {
    this.itinerary.update((items) =>
      items.map((i) => (i.id === itemId ? { ...i, attendees: [...new Set([...i.attendees, CURRENT_USER_INITIALS])] } : i)),
    );
  }

  leaveSelectedItem() {
    const item = this.selectedItem();
    if (!item) {
      return;
    }

    this.itinerary.update((items) =>
      items.map((i) =>
        i.id === item.id ? { ...i, attendees: i.attendees.filter((a) => a !== CURRENT_USER_INITIALS) } : i,
      ),
    );
  }

  deleteSelectedItem() {
    const item = this.selectedItem();
    if (!item) {
      return;
    }

    const others = item.attendees.filter((a) => a !== item.owner.initials);

    this.itinerary.update((items) => items.filter((i) => i.id !== item.id));

    if (others.length > 0) {
      const names = others.join(', ');
      const verb = others.length === 1 ? 'was' : 'were';
      this.notifications.update((list) => [
        ...list,
        { id: `notif-${Date.now()}`, text: `"${item.title}" was removed from the calendar — ${names} ${verb} notified.` },
      ]);
    }

    this.closeItemModal();
  }

  dismissNotification(id: string) {
    this.notifications.update((list) => list.filter((n) => n.id !== id));
  }

  sendMessage() {
    const text = (this.draft ?? '').trim();
    if (!text || !this.experience) {
      return;
    }

    const me =
      this.experience.members.find((m) => m.initials === CURRENT_USER_INITIALS) ??
      this.experience.members[0];

    this.messages.update((messages) => [
      ...messages,
      { id: `${this.experience!.id}-msg-${Date.now()}`, author: me, text, createdAt: new Date() },
    ]);
    this.draft = '';
  }

  startAddItem(date: string) {
    this.newItemTitle = '';
    this.newItemStartTime = '08:00';
    this.newItemEndTime = '09:00';
    this.newItemPrivate = false;
    this.addingForDate.set(date);
  }

  cancelAddItem() {
    this.addingForDate.set(null);
  }

  addItem() {
    const date = this.addingForDate();
    const title = (this.newItemTitle ?? '').trim();
    if (!date || !title || !this.experience) {
      return;
    }

    this.tryCreateItineraryItem(date, this.newItemStartTime || '08:00', this.newItemEndTime, title, this.newItemPrivate);
    this.addingForDate.set(null);
  }

  // Scheduling conflicts
  protected readonly pendingConflict = signal<PendingConflict | null>(null);

  protected readonly pendingTarget = computed(() => {
    const pending = this.pendingConflict();
    if (!pending) {
      return null;
    }
    if (pending.kind === 'create') {
      return { title: pending.title, date: pending.date, startTime: pending.startTime, endTime: pending.endTime };
    }
    const item = this.itinerary().find((i) => i.id === pending.itemId);
    return item ? { title: item.title, date: item.date, startTime: item.startTime, endTime: item.endTime } : null;
  });

  private findConflicts(date: string, startTime: string, endTime: string): ItineraryItem[] {
    const start = timeToMinutes(startTime);
    const end = timeToMinutes(endTime);

    return this.itinerary().filter((item) => {
      if (item.date !== date || !item.attendees.includes(CURRENT_USER_INITIALS)) {
        return false;
      }
      const itemStart = timeToMinutes(item.startTime);
      const itemEnd = timeToMinutes(item.endTime);
      return start < itemEnd && itemStart < end;
    });
  }

  private tryCreateItineraryItem(
    date: string,
    startTime: string,
    endTime: string | null,
    title: string,
    isPrivate: boolean,
    sourceIdeaId?: string,
  ) {
    const resolvedEndTime =
      endTime && timeToMinutes(endTime) > timeToMinutes(startTime)
        ? endTime
        : addMinutesToTime(startTime, DEFAULT_DURATION_MINUTES);

    const conflicts = this.findConflicts(date, startTime, resolvedEndTime);

    if (conflicts.length === 0) {
      this.finalizeCreateItineraryItem(date, startTime, resolvedEndTime, title, isPrivate, sourceIdeaId);
      return;
    }

    this.pendingConflict.set({
      kind: 'create',
      date,
      startTime,
      endTime: resolvedEndTime,
      title,
      private: isPrivate,
      sourceIdeaId,
      conflicts,
    });
  }

  private finalizeCreateItineraryItem(
    date: string,
    startTime: string,
    endTime: string,
    title: string,
    isPrivate: boolean,
    sourceIdeaId?: string,
  ) {
    const item = this.createItineraryItem(date, startTime, endTime, title, isPrivate);
    if (item && sourceIdeaId) {
      this.ideaItineraryItemIds.update((ids) => new Map(ids).set(sourceIdeaId, item.id));
    }
  }

  cancelPendingConflict() {
    this.pendingConflict.set(null);
  }

  resolvePendingConflictByLeavingConflicts() {
    const pending = this.pendingConflict();
    if (!pending) {
      return;
    }

    const conflictIds = new Set(pending.conflicts.map((c) => c.id));
    this.itinerary.update((items) =>
      items.map((i) =>
        conflictIds.has(i.id) ? { ...i, attendees: i.attendees.filter((a) => a !== CURRENT_USER_INITIALS) } : i,
      ),
    );

    if (pending.kind === 'create') {
      this.finalizeCreateItineraryItem(
        pending.date,
        pending.startTime,
        pending.endTime,
        pending.title,
        pending.private,
        pending.sourceIdeaId,
      );
    } else {
      this.addAttendee(pending.itemId);
    }

    this.pendingConflict.set(null);
  }

  private createItineraryItem(
    date: string,
    startTime: string,
    endTime: string,
    title: string,
    isPrivate: boolean,
  ): ItineraryItem | null {
    if (!this.experience) {
      return null;
    }

    const me =
      this.experience.members.find((m) => m.initials === CURRENT_USER_INITIALS) ??
      this.experience.members[0];

    const item: ItineraryItem = {
      id: `${this.experience.id}-itin-${Date.now()}`,
      date,
      startTime,
      endTime,
      title,
      owner: me,
      private: isPrivate,
      attendees: [me.initials],
    };

    this.itinerary.update((items) => [...items, item]);
    return item;
  }

  hasVoted(idea: Idea): boolean {
    return idea.votes.includes(CURRENT_USER_INITIALS);
  }

  toggleVote(idea: Idea) {
    this.ideas.update((ideas) =>
      ideas.map((i) =>
        i.id === idea.id
          ? {
              ...i,
              votes: this.hasVoted(i)
                ? i.votes.filter((v) => v !== CURRENT_USER_INITIALS)
                : [...i.votes, CURRENT_USER_INITIALS],
            }
          : i,
      ),
    );
  }

  startAddIdeaToItinerary(idea: Idea) {
    this.ideaItemDate = this.days()[0] ?? '';
    this.ideaItemStartTime = '08:00';
    this.ideaItemEndTime = '09:00';
    this.ideaItemPrivate = false;
    this.addingIdeaId.set(idea.id);
  }

  cancelAddIdeaToItinerary() {
    this.addingIdeaId.set(null);
  }

  confirmAddIdeaToItinerary(idea: Idea) {
    const date = this.ideaItemDate;
    if (!date) {
      return;
    }

    this.tryCreateItineraryItem(
      date,
      this.ideaItemStartTime || '08:00',
      this.ideaItemEndTime,
      idea.text,
      this.ideaItemPrivate,
      idea.id,
    );
    this.addingIdeaId.set(null);
  }

  viewItineraryItem(ideaId: string) {
    const itemId = this.ideaItineraryItemIds().get(ideaId);
    if (!itemId) {
      return;
    }

    this.activeTab.set('itinerary');
    this.selectedItemId.set(itemId);
    this.confirmingDelete.set(false);
  }

  addIdea() {
    const text = (this.newIdeaText ?? '').trim();
    if (!text || !this.experience) {
      return;
    }

    const me =
      this.experience.members.find((m) => m.initials === CURRENT_USER_INITIALS) ??
      this.experience.members[0];

    this.ideas.update((ideas) => [
      ...ideas,
      { id: `${this.experience!.id}-idea-${Date.now()}`, text, suggestedBy: me, votes: [] },
    ]);

    this.newIdeaText = '';
  }

  addPhotos() {
    window.alert('Uploading photos is coming soon.');
  }
}
