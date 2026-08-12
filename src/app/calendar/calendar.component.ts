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
    // async: the first render usually has no sections at all. Two subtleties,
    // both learned by watching it NOT scroll:
    //
    // - The effect must read `loading()` too. The sections can be computed
    //   (the service caches the list) while the load-state wrapper is still
    //   showing its spinner, and an attempt made then finds no anchor. The
    //   read makes the effect re-run when the spinner clears.
    // - The one-shot flag is set only once the anchor has actually been
    //   scrolled to (or is known unnecessary) — a flag consumed on a failed
    //   attempt is how the first version silently never scrolled.
    effect(() => {
      const sections = this.sections();
      const loading = this.experienceService.loading();
      if (this.scrolledToToday || loading) {
        return;
      }
      const index = sections.findIndex((section) => section.kind === 'month' && section.isCurrent);
      if (index === -1) {
        return;
      }
      if (index === 0) {
        // Nothing above the current month — scrolling would only jitter.
        this.scrolledToToday = true;
        return;
      }
      this.scrolledToToday = true;
      // setTimeout, NOT requestAnimationFrame — the house lesson (F-269, "rAF
      // is not a clock") applies to product code too: rAF fires ZERO times
      // while a tab is not being composited, so an rAF-scheduled scroll in a
      // background tab is parked until the user looks at it, and this page is
      // exactly the kind someone opens in a background tab. Watched happen
      // during this feature's own screenshot run, not theorised. A macrotask
      // also lands after the change-detection pass that renders the sections,
      // so the anchor exists by the time it is looked up; the retries cover a
      // slow first render, and a still-missing anchor leaves the page at the
      // top, which is where it already is.
      const attempt = (retriesLeft: number): void => {
        const anchor = document.getElementById('calendar-current-month');
        if (anchor) {
          anchor.scrollIntoView();
          return;
        }
        if (retriesLeft > 0) {
          setTimeout(() => attempt(retriesLeft - 1), 50);
        }
      };
      setTimeout(() => attempt(10), 0);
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
