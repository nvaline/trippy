import { ChangeDetectionStrategy, Component, computed, effect, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ExperienceCoverComponent } from '../dashboard/experience-cover.component';
import { Experience, colorForId, todayLocalIsoDate } from '../dashboard/experience';
import { ExperienceService } from '../dashboard/experience.service';
import { ExperienceLoadStateComponent } from '../shared/experience-load-state.component';
import { CalendarSection, WEEKDAY_LABELS, buildCalendar, describeCountdown } from './calendar-months';

/**
 * Real month grids with trips drawn as day-spans (F-107).
 *
 * The previous page was a month-grouped LIST of upcoming trips — a strict
 * subset of the dashboard plus month headers. It also held one half of a
 * quiet partition: calendar showed `isUpcoming`, the map shows exactly
 * `!isUpcoming`, and neither mentioned the other's half. All the shape lives
 * in `calendar-months.ts`, which is pure and spec'd; this class only wires
 * signals to it.
 */
@Component({
  selector: 'app-calendar',
  templateUrl: './calendar.component.html',
  imports: [RouterLink, ExperienceLoadStateComponent, ExperienceCoverComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CalendarComponent {
  private readonly experienceService = inject(ExperienceService);

  /**
   * Captured once — safe because every navigation here recreates the
   * component (see ExperienceContext's note on route reuse). A signal ticking
   * at midnight would be over-engineering for a page nobody leaves open.
   */
  private readonly today = todayLocalIsoDate();

  protected readonly weekdays = WEEKDAY_LABELS;

  protected readonly sections = computed<CalendarSection[]>(() =>
    buildCalendar(this.experienceService.experiences(), this.today),
  );

  private scrolledToToday = false;

  constructor() {
    // Open at the current month, not at the oldest trip. Past months render
    // ABOVE it now — that is the point of including them — so a person with
    // history would otherwise land on last year and scroll every visit.
    //
    // An effect rather than afterNextRender because the experiences load
    // async: the first render usually has no sections at all. The rAF hop
    // lets the @for commit to the DOM before the anchor is looked up, and
    // everything is defensive — a missing anchor simply leaves the page at
    // the top, which is where it already is.
    effect(() => {
      const sections = this.sections();
      if (this.scrolledToToday) {
        return;
      }
      const index = sections.findIndex((section) => section.kind === 'month' && section.isCurrent);
      if (index === -1) {
        return;
      }
      this.scrolledToToday = true;
      if (index === 0) {
        // Nothing above the current month — scrolling would only jitter.
        return;
      }
      requestAnimationFrame(() => {
        document.getElementById('calendar-current-month')?.scrollIntoView();
      });
    });
  }

  protected countdown(experience: Experience): string | null {
    return describeCountdown(experience, this.today);
  }

  /** The same stable color the grid drew this trip's span with. */
  protected dotColor(experience: Experience): string {
    return colorForId(experience.id);
  }
}
