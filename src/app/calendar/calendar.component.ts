import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { ExperienceCoverComponent } from '../dashboard/experience-cover.component';
import { RouterLink } from '@angular/router';
import { Experience, formatMonthYear, isUpcoming } from '../dashboard/experience';
import { ExperienceService } from '../dashboard/experience.service';
import { ExperienceLoadStateComponent } from '../shared/experience-load-state.component';

interface CalendarGroup {
  label: string;
  experiences: Experience[];
}

@Component({
  selector: 'app-calendar',
  templateUrl: './calendar.component.html',
  imports: [RouterLink, ExperienceLoadStateComponent, ExperienceCoverComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CalendarComponent {
  private readonly experienceService = inject(ExperienceService);

  // experienceService.experiences() is already sorted ascending by start
  // date, so a single pass grouping consecutive same-month experiences is
  // enough — no separate sort needed here.
  protected readonly groups = computed<CalendarGroup[]>(() => {
    const upcoming = this.experienceService.experiences().filter(isUpcoming);
    const groups: CalendarGroup[] = [];

    for (const experience of upcoming) {
      const label = formatMonthYear(experience.startDate);
      const lastGroup = groups[groups.length - 1];
      if (lastGroup?.label === label) {
        lastGroup.experiences.push(experience);
      } else {
        groups.push({ label, experiences: [experience] });
      }
    }

    return groups;
  });
}
