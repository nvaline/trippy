import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ExperienceService } from '../dashboard/experience.service';

/**
 * Wraps a page whose content depends on the experience list, and renders the
 * loading and failure states around it.
 *
 * Owns those two states only — each page keeps its own empty state, because
 * "No upcoming experiences yet" and "No completed trips yet" are genuinely
 * different messages while "couldn't load them" is the same everywhere.
 *
 * Shared rather than repeated because the bug this fixes was a repetition
 * failure: the previous round added a failed-load branch to the two detail
 * pages and the timeline and didn't carry it to the dashboard, calendar or map,
 * which went on telling users they had no trips whenever a fetch failed. A
 * fourth list page now gets this for free instead of needing to remember.
 *
 * Takes no inputs: ExperienceService is root-provided and there is only ever one
 * experience list in play.
 */
@Component({
  selector: 'app-experience-load-state',
  templateUrl: './experience-load-state.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ExperienceLoadStateComponent {
  private readonly experienceService = inject(ExperienceService);

  protected readonly loading = this.experienceService.loading;
  protected readonly loadFailed = this.experienceService.loadFailed;

  protected retry(): void {
    this.experienceService.load();
  }
}
