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
  experienceDays,
  formatDayHeader,
  formatTime,
  mockChatMessages,
  mockIdeas,
  mockItinerary,
  mockPhotoThumbnails,
} from '../dashboard/experience';

type Tab = 'chat' | 'timeline' | 'itinerary' | 'ideas' | 'expenses';

interface ItineraryDay {
  date: string;
  items: ItineraryItem[];
}

interface PendingItineraryItem {
  date: string;
  time: string;
  title: string;
  private: boolean;
  sourceIdeaId?: string;
  conflicts: ItineraryItem[];
}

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
  protected newItemTime: string | null = '08:00';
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
      items: visible.filter((item) => item.date === date).sort((a, b) => a.time.localeCompare(b.time)),
    }));
  });

  protected readonly ROW_HEIGHT = 48;
  protected readonly EVENT_HEIGHT = 40;

  protected readonly hours = computed<number[]>(() => {
    const items = this.itineraryDays().flatMap((d) => d.items);
    const itemHours = items.map((item) => Number(item.time.split(':')[0]));

    const start = Math.max(0, Math.min(8, ...itemHours) - 1);
    const end = Math.min(23, Math.max(20, ...itemHours) + 1);

    return Array.from({ length: end - start + 1 }, (_, i) => start + i);
  });

  // Ideas
  protected readonly ideas = signal<Idea[]>(this.experience ? mockIdeas(this.experience) : []);
  protected newIdeaText: string | null = '';
  protected readonly addingIdeaId = signal<string | null>(null);
  protected readonly ideaItineraryItemIds = signal<Map<string, string>>(new Map());
  protected ideaItemDate: string | null = '';
  protected ideaItemTime: string | null = '08:00';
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
    const [hour, minute] = item.time.split(':').map(Number);
    return (hour + minute / 60 - this.hours()[0]) * this.ROW_HEIGHT;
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

    this.itinerary.update((items) =>
      items.map((i) => (i.id === item.id ? { ...i, attendees: [...new Set([...i.attendees, CURRENT_USER_INITIALS])] } : i)),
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
    this.newItemTime = '08:00';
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

    this.tryCreateItineraryItem(date, this.newItemTime || '08:00', title, this.newItemPrivate);
    this.addingForDate.set(null);
  }

  // Scheduling conflicts
  private readonly CONFLICT_WINDOW_MINUTES = 60;
  protected readonly pendingItem = signal<PendingItineraryItem | null>(null);

  private toMinutes(time: string): number {
    const [hour, minute] = time.split(':').map(Number);
    return hour * 60 + minute;
  }

  private findConflicts(date: string, time: string): ItineraryItem[] {
    return this.itinerary().filter(
      (item) =>
        item.date === date &&
        item.attendees.includes(CURRENT_USER_INITIALS) &&
        Math.abs(this.toMinutes(item.time) - this.toMinutes(time)) < this.CONFLICT_WINDOW_MINUTES,
    );
  }

  private tryCreateItineraryItem(date: string, time: string, title: string, isPrivate: boolean, sourceIdeaId?: string) {
    const conflicts = this.findConflicts(date, time);

    if (conflicts.length === 0) {
      this.finalizeCreateItineraryItem(date, time, title, isPrivate, sourceIdeaId);
      return;
    }

    this.pendingItem.set({ date, time, title, private: isPrivate, sourceIdeaId, conflicts });
  }

  private finalizeCreateItineraryItem(
    date: string,
    time: string,
    title: string,
    isPrivate: boolean,
    sourceIdeaId?: string,
  ) {
    const item = this.createItineraryItem(date, time, title, isPrivate);
    if (item && sourceIdeaId) {
      this.ideaItineraryItemIds.update((ids) => new Map(ids).set(sourceIdeaId, item.id));
    }
  }

  cancelPendingItem() {
    this.pendingItem.set(null);
  }

  resolvePendingItemByLeavingConflicts() {
    const pending = this.pendingItem();
    if (!pending) {
      return;
    }

    const conflictIds = new Set(pending.conflicts.map((c) => c.id));
    this.itinerary.update((items) =>
      items.map((i) =>
        conflictIds.has(i.id) ? { ...i, attendees: i.attendees.filter((a) => a !== CURRENT_USER_INITIALS) } : i,
      ),
    );

    this.finalizeCreateItineraryItem(pending.date, pending.time, pending.title, pending.private, pending.sourceIdeaId);
    this.pendingItem.set(null);
  }

  private createItineraryItem(date: string, time: string, title: string, isPrivate: boolean): ItineraryItem | null {
    if (!this.experience) {
      return null;
    }

    const me =
      this.experience.members.find((m) => m.initials === CURRENT_USER_INITIALS) ??
      this.experience.members[0];

    const item: ItineraryItem = {
      id: `${this.experience.id}-itin-${Date.now()}`,
      date,
      time,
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
    this.ideaItemTime = '08:00';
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

    this.tryCreateItineraryItem(date, this.ideaItemTime || '08:00', idea.text, this.ideaItemPrivate, idea.id);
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
