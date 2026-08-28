import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { Idea, formatDayHeader, timeToMinutes } from '../../dashboard/experience';
import { ExperienceContext } from '../shell/experience-context';
import { ReportSheetComponent } from '../../shared/report-sheet.component';
import { IdeasStore } from './ideas.store';
import { ItineraryStore } from '../itinerary/itinerary.store';

@Component({
  selector: 'app-ideas-tab',
  templateUrl: './ideas-tab.component.html',
  imports: [FormsModule, ReportSheetComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class IdeasTabComponent {
  protected readonly ideas = inject(IdeasStore);

  constructor() {
    // Constructed per navigation; the store is not (F-113).
    this.ideas.refresh();
  }
  protected readonly context = inject(ExperienceContext);

  /** F-271: which idea the report sheet is open for. */
  protected readonly reportingIdeaId = signal<string | null>(null);
  // Only to open a scheduled idea's itinerary item; the component mediates so
  // neither store reaches into the other's UI state.
  private readonly itineraryStore = inject(ItineraryStore);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  // A signal, not a plain field: it is assigned after an await when a failed
  // post restores the text (F-156), and nothing would schedule change
  // detection for a plain field under zoneless — the same reasoning as
  // chat-tab's `draft`.
  protected readonly newIdeaText = signal('');
  protected readonly addingIdeaId = signal<string | null>(null);
  protected readonly timeError = signal<string | null>(null);
  protected readonly confirmingDeleteIdeaId = signal<string | null>(null);
  protected ideaItemDate: string | null = '';
  protected ideaItemStartTime: string | null = '08:00';
  protected ideaItemEndTime: string | null = '09:00';
  protected ideaItemPrivate = false;

  dayHeader(date: string): string {
    return formatDayHeader(date);
  }

  hasVoted(idea: Idea): boolean {
    return this.ideas.hasVoted(idea);
  }

  toggleVote(idea: Idea) {
    this.ideas.toggleVote(idea);
  }

  hasItineraryItem(idea: Idea): boolean {
    return this.ideas.itineraryItemIdForIdea(idea.id) !== null;
  }

  startAddIdeaToItinerary(idea: Idea) {
    this.ideaItemDate = this.context.days()[0] ?? '';
    this.ideaItemStartTime = '08:00';
    this.ideaItemEndTime = '09:00';
    this.ideaItemPrivate = false;
    this.timeError.set(null);
    this.addingIdeaId.set(idea.id);
  }

  cancelAddIdeaToItinerary() {
    this.timeError.set(null);
    this.addingIdeaId.set(null);
  }

  /**
   * See ItineraryTabComponent.addItem — this form had the same two faults, for
   * the same reason: it submitted with `…; ideaItinForm.resetForm()`, so a
   * rejected entry was wiped rather than explained. The store's end-time
   * fallback is for an absent value, not a mis-set one, and a missing day or
   * start time is incomplete rather than something to guess at.
   */
  confirmAddIdeaToItinerary(idea: Idea) {
    const date = this.ideaItemDate;
    if (!date) {
      this.timeError.set('Pick a day for this idea.');
      return;
    }

    const startTime = this.ideaItemStartTime ?? '';
    if (!startTime) {
      this.timeError.set('Set a start time.');
      return;
    }

    if (this.ideaItemEndTime && timeToMinutes(this.ideaItemEndTime) <= timeToMinutes(startTime)) {
      this.timeError.set('End time must be after the start time.');
      return;
    }

    this.timeError.set(null);
    this.ideas.addIdeaToItinerary(idea, date, startTime, this.ideaItemEndTime, this.ideaItemPrivate);
    this.addingIdeaId.set(null);
  }

  viewItineraryItem(ideaId: string) {
    const itemId = this.ideas.itineraryItemIdForIdea(ideaId);
    if (!itemId) {
      return;
    }

    this.itineraryStore.selectItineraryItem(itemId);
    this.router.navigate(['../itinerary'], { relativeTo: this.route });
  }

  async addIdea(): Promise<void> {
    const text = this.newIdeaText();
    this.newIdeaText.set('');

    // Cleared optimistically, restored on failure — chat's exact pattern
    // (F-156). Before this, a failed post threw the typed text away while the
    // error said "Try again" with nothing left to retry.
    const added = await this.ideas.addIdea(text);
    if (!added) {
      this.newIdeaText.set(text);
    }
  }

  /**
   * Author OR organiser (F-275) — mirrors the `creator or organiser can delete
   * an idea` policy, so the affordance never offers a press the server refuses.
   *
   * Note the voting affordance above it still keys on `context.isMe(...)`, and
   * deliberately: an organiser moderating a bad suggestion is a different
   * question from whether they may vote on their own.
   */
  protected canDeleteIdea(idea: Idea): boolean {
    return this.context.isMe({ id: idea.suggestedById }) || this.context.isOrganiser();
  }

  async deleteIdea(idea: Idea): Promise<void> {
    await this.ideas.deleteIdea(idea.id);
    this.confirmingDeleteIdeaId.set(null);
  }
}
