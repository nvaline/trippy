import { Injectable, computed, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { ExperienceService } from '../dashboard/experience.service';
import {
  ChatMessage,
  CURRENT_USER_INITIALS,
  Idea,
  ItineraryItem,
  addMinutesToTime,
  experienceDays,
  mockChatMessages,
  mockIdeas,
  mockItinerary,
  mockPhotoThumbnails,
  timeToMinutes,
} from '../dashboard/experience';

export interface ItineraryDay {
  date: string;
  items: ItineraryItem[];
}

export type PendingConflict =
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

/**
 * Holds state shared across an experience's tabs (Chat/Itinerary/Ideas/etc.),
 * which are now separate lazy-loaded routed components. Provided per
 * ExperienceDetailComponent instance, so it's scoped to one experience.
 */
@Injectable()
export class ExperienceDetailStore {
  private readonly route = inject(ActivatedRoute);
  private readonly experienceService = inject(ExperienceService);

  readonly experience = this.experienceService.getById(this.route.snapshot.paramMap.get('id')!);
  readonly photos = this.experience ? mockPhotoThumbnails(this.experience) : [];
  readonly days = computed(() => (this.experience ? experienceDays(this.experience) : []));

  private me() {
    return (
      this.experience?.members.find((m) => m.initials === CURRENT_USER_INITIALS) ?? this.experience!.members[0]
    );
  }

  // Chat
  readonly messages = signal<ChatMessage[]>(this.experience ? mockChatMessages(this.experience) : []);

  sendMessage(text: string) {
    const trimmed = text.trim();
    if (!trimmed || !this.experience) {
      return;
    }

    this.messages.update((messages) => [
      ...messages,
      { id: `${this.experience!.id}-msg-${Date.now()}`, author: this.me(), text: trimmed, createdAt: new Date() },
    ]);
  }

  // Itinerary
  readonly itinerary = signal<ItineraryItem[]>(this.experience ? mockItinerary(this.experience) : []);

  readonly itineraryDays = computed<ItineraryDay[]>(() => {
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

  readonly notifications = signal<{ id: string; text: string }[]>([]);

  dismissNotification(id: string) {
    this.notifications.update((list) => list.filter((n) => n.id !== id));
  }

  // Itinerary item modal
  readonly selectedItemId = signal<string | null>(null);
  readonly confirmingDelete = signal(false);

  readonly selectedItem = computed(
    () => this.itinerary().find((item) => item.id === this.selectedItemId()) ?? null,
  );

  openItem(item: ItineraryItem) {
    this.selectItineraryItem(item.id);
  }

  selectItineraryItem(itemId: string) {
    this.selectedItemId.set(itemId);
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

  addItem(date: string, startTime: string, endTime: string | null, title: string, isPrivate: boolean) {
    this.tryCreateItineraryItem(date, startTime, endTime, title, isPrivate);
  }

  // Scheduling conflicts
  readonly pendingConflict = signal<PendingConflict | null>(null);

  readonly pendingTarget = computed(() => {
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

    const item: ItineraryItem = {
      id: `${this.experience.id}-itin-${Date.now()}`,
      date,
      startTime,
      endTime,
      title,
      owner: this.me(),
      private: isPrivate,
      attendees: [this.me().initials],
    };

    this.itinerary.update((items) => [...items, item]);
    return item;
  }

  // Ideas
  readonly ideas = signal<Idea[]>(this.experience ? mockIdeas(this.experience) : []);
  readonly ideaItineraryItemIds = signal<Map<string, string>>(new Map());

  readonly sortedIdeas = computed(() => [...this.ideas()].sort((a, b) => b.votes.length - a.votes.length));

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

  addIdeaToItinerary(idea: Idea, date: string, startTime: string, endTime: string | null, isPrivate: boolean) {
    this.tryCreateItineraryItem(date, startTime, endTime, idea.text, isPrivate, idea.id);
  }

  addIdea(text: string) {
    const trimmed = text.trim();
    if (!trimmed || !this.experience) {
      return;
    }

    this.ideas.update((ideas) => [
      ...ideas,
      { id: `${this.experience!.id}-idea-${Date.now()}`, text: trimmed, suggestedBy: this.me(), votes: [] },
    ]);
  }
}
