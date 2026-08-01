import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { Idea, formatDayHeader } from '../../dashboard/experience';
import { ExperienceDetailStore } from '../experience-detail.store';

@Component({
  selector: 'app-ideas-tab',
  templateUrl: './ideas-tab.component.html',
  imports: [FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class IdeasTabComponent {
  protected readonly store = inject(ExperienceDetailStore);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  protected newIdeaText: string | null = '';
  protected readonly addingIdeaId = signal<string | null>(null);
  protected readonly confirmingDeleteIdeaId = signal<string | null>(null);
  protected ideaItemDate: string | null = '';
  protected ideaItemStartTime: string | null = '08:00';
  protected ideaItemEndTime: string | null = '09:00';
  protected ideaItemPrivate = false;

  dayHeader(date: string): string {
    return formatDayHeader(date);
  }

  hasVoted(idea: Idea): boolean {
    return this.store.hasVoted(idea);
  }

  toggleVote(idea: Idea) {
    this.store.toggleVote(idea);
  }

  hasItineraryItem(idea: Idea): boolean {
    return this.store.itineraryItemIdForIdea(idea.id) !== null;
  }

  startAddIdeaToItinerary(idea: Idea) {
    this.ideaItemDate = this.store.days()[0] ?? '';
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

    this.store.addIdeaToItinerary(idea, date, this.ideaItemStartTime || '08:00', this.ideaItemEndTime, this.ideaItemPrivate);
    this.addingIdeaId.set(null);
  }

  viewItineraryItem(ideaId: string) {
    const itemId = this.store.itineraryItemIdForIdea(ideaId);
    if (!itemId) {
      return;
    }

    this.store.selectItineraryItem(itemId);
    this.router.navigate(['../itinerary'], { relativeTo: this.route });
  }

  async addIdea(): Promise<void> {
    const text = this.newIdeaText ?? '';
    this.newIdeaText = '';
    await this.store.addIdea(text);
  }

  async deleteIdea(idea: Idea): Promise<void> {
    await this.store.deleteIdea(idea.id);
    this.confirmingDeleteIdeaId.set(null);
  }
}
