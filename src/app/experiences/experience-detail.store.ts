import { Injectable, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { AuthService } from '../core/auth.service';
import { ExperienceService } from '../dashboard/experience.service';
import {
  ChatMessage,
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
  private readonly router = inject(Router);
  private readonly experienceService = inject(ExperienceService);
  private readonly authService = inject(AuthService);

  readonly experience = this.experienceService.getById(this.route.snapshot.paramMap.get('id')!);
  readonly photos = this.experience ? mockPhotoThumbnails(this.experience) : [];
  readonly days = computed(() => (this.experience ? experienceDays(this.experience) : []));

  isMe(member: { id: string }): boolean {
    return member.id === this.authService.userId();
  }

  // Delete experience (creator-only)
  readonly isCreator = computed(() => !!this.experience && this.experience.createdBy === this.authService.userId());
  readonly confirmingExperienceDelete = signal(false);
  readonly deletingExperience = signal(false);
  readonly deleteExperienceError = signal<string | null>(null);

  async deleteExperience(): Promise<void> {
    if (!this.experience || !this.isCreator()) {
      return;
    }

    this.deletingExperience.set(true);
    this.deleteExperienceError.set(null);

    try {
      await this.experienceService.deleteExperience(this.experience.id);
      this.router.navigate(['/dashboard']);
    } catch {
      this.deleteExperienceError.set('Failed to delete experience. Please try again.');
      this.deletingExperience.set(false);
    }
  }

  // Invite people
  readonly invitingOpen = signal(false);
  readonly inviteLink = signal<string | null>(null);
  readonly inviteLoading = signal(false);
  readonly inviteError = signal<string | null>(null);
  readonly inviteCopied = signal(false);

  async openInviteModal(): Promise<void> {
    this.invitingOpen.set(true);
    this.inviteCopied.set(false);
    if (this.inviteLink() || !this.experience) {
      return;
    }

    this.inviteLoading.set(true);
    this.inviteError.set(null);
    try {
      this.inviteLink.set(await this.experienceService.getOrCreateInviteLink(this.experience.id));
    } catch {
      this.inviteError.set('Could not create an invite link. Please try again.');
    } finally {
      this.inviteLoading.set(false);
    }
  }

  closeInviteModal(): void {
    this.invitingOpen.set(false);
  }

  async copyInviteLink(): Promise<void> {
    const link = this.inviteLink();
    if (!link) {
      return;
    }
    await navigator.clipboard.writeText(link);
    this.inviteCopied.set(true);
  }

  private me() {
    return this.experience?.members.find((m) => this.isMe(m)) ?? this.experience!.members[0];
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

    const visible = this.itinerary().filter((item) => !item.private || this.isMe(item.owner));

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

  isAttending(item: ItineraryItem, member: { id: string }): boolean {
    return item.attendees.includes(member.id);
  }

  hasJoined(item: ItineraryItem): boolean {
    const myId = this.authService.userId();
    return !!myId && item.attendees.includes(myId);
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
    const myId = this.authService.userId();
    if (!myId) {
      return;
    }

    this.itinerary.update((items) =>
      items.map((i) => (i.id === itemId ? { ...i, attendees: [...new Set([...i.attendees, myId])] } : i)),
    );
  }

  leaveSelectedItem() {
    const item = this.selectedItem();
    const myId = this.authService.userId();
    if (!item || !myId) {
      return;
    }

    this.itinerary.update((items) =>
      items.map((i) => (i.id === item.id ? { ...i, attendees: i.attendees.filter((a) => a !== myId) } : i)),
    );
  }

  deleteSelectedItem() {
    const item = this.selectedItem();
    if (!item) {
      return;
    }

    const otherIds = item.attendees.filter((a) => a !== item.owner.id);
    const others = otherIds
      .map((id) => this.experience?.members.find((m) => m.id === id)?.initials)
      .filter((initials): initials is string => !!initials);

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
    const myId = this.authService.userId();

    return this.itinerary().filter((item) => {
      if (item.date !== date || !myId || !item.attendees.includes(myId)) {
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
    const myId = this.authService.userId();
    if (!pending || !myId) {
      return;
    }

    const conflictIds = new Set(pending.conflicts.map((c) => c.id));
    this.itinerary.update((items) =>
      items.map((i) => (conflictIds.has(i.id) ? { ...i, attendees: i.attendees.filter((a) => a !== myId) } : i)),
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

    const owner = this.me();
    const item: ItineraryItem = {
      id: `${this.experience.id}-itin-${Date.now()}`,
      date,
      startTime,
      endTime,
      title,
      owner,
      private: isPrivate,
      attendees: [owner.id],
    };

    this.itinerary.update((items) => [...items, item]);
    return item;
  }

  // Ideas
  readonly ideas = signal<Idea[]>(this.experience ? mockIdeas(this.experience) : []);
  readonly ideaItineraryItemIds = signal<Map<string, string>>(new Map());

  readonly sortedIdeas = computed(() => [...this.ideas()].sort((a, b) => b.votes.length - a.votes.length));

  hasVoted(idea: Idea): boolean {
    const myId = this.authService.userId();
    return !!myId && idea.votes.includes(myId);
  }

  toggleVote(idea: Idea) {
    const myId = this.authService.userId();
    if (!myId) {
      return;
    }

    this.ideas.update((ideas) =>
      ideas.map((i) =>
        i.id === idea.id
          ? { ...i, votes: this.hasVoted(i) ? i.votes.filter((v) => v !== myId) : [...i.votes, myId] }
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
