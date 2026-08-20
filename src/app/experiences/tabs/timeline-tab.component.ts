import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ExperienceContext } from '../experience-context';
import { TimelinePhotoStore } from '../timeline-photo.store';
import { groupPhotosByDay, photoLinkLabel, timelineDayView } from './timeline-grouping';

@Component({
  selector: 'app-timeline-tab',
  templateUrl: './timeline-tab.component.html',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TimelineTabComponent {
  protected readonly photos = inject(TimelinePhotoStore);

  constructor() {
    // Constructed per navigation; the store is not (F-113).
    this.photos.refresh();
  }
  protected readonly experienceId = inject(ExperienceContext).experience?.id ?? '';

  /** The grid, grouped into days (F-110). See `timeline-grouping.ts`. */
  private readonly days = computed(() => groupPhotosByDay(this.photos.photos()));

  /**
   * Days a "+N" tile has been expanded for, by date key. Component state on
   * purpose: the tab is recreated per navigation, so expansion resets on a tab
   * switch — acceptable, and it keeps the store's public surface unchanged.
   */
  protected readonly expandedDays = signal<ReadonlySet<string>>(new Set());

  protected readonly dayViews = computed(() =>
    this.days().map((day) => timelineDayView(day, this.expandedDays().has(day.date))),
  );

  protected expandDay(date: string): void {
    this.expandedDays.update((expanded) => new Set(expanded).add(date));
  }

  protected readonly photoLabel = photoLinkLabel;

  onFilesSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const files = input.files ? Array.from(input.files) : [];
    input.value = '';

    if (files.length > 0) {
      this.photos.uploadPhotos(files);
    }
  }
}
