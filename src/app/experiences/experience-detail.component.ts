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

  // Ideas
  protected readonly ideas = signal<Idea[]>(this.experience ? mockIdeas(this.experience) : []);
  protected newIdeaText: string | null = '';
  protected readonly addingIdeaId = signal<string | null>(null);
  protected readonly addedIdeaIds = signal<Set<string>>(new Set());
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

    this.createItineraryItem(date, this.newItemTime || '08:00', title, this.newItemPrivate);
    this.addingForDate.set(null);
  }

  private createItineraryItem(date: string, time: string, title: string, isPrivate: boolean) {
    if (!this.experience) {
      return;
    }

    const me =
      this.experience.members.find((m) => m.initials === CURRENT_USER_INITIALS) ??
      this.experience.members[0];

    this.itinerary.update((items) => [
      ...items,
      {
        id: `${this.experience!.id}-itin-${Date.now()}`,
        date,
        time,
        title,
        owner: me,
        private: isPrivate,
      },
    ]);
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

    this.createItineraryItem(date, this.ideaItemTime || '08:00', idea.text, this.ideaItemPrivate);
    this.addedIdeaIds.update((ids) => new Set(ids).add(idea.id));
    this.addingIdeaId.set(null);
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
