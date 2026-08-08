import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ExperienceContext } from '../experience-context';
import { TimelinePhotoStore } from '../timeline-photo.store';
import { groupPhotosByDay, photoLinkLabel } from './timeline-grouping';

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
  protected readonly days = computed(() => groupPhotosByDay(this.photos.photos()));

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
