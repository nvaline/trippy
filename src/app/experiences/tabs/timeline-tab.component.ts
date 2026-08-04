import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ExperienceContext } from '../experience-context';
import { TimelinePhotoStore } from '../timeline-photo.store';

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

  onFilesSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const files = input.files ? Array.from(input.files) : [];
    input.value = '';

    if (files.length > 0) {
      this.photos.uploadPhotos(files);
    }
  }
}
