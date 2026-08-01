import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ExperienceDetailStore } from '../experience-detail.store';

@Component({
  selector: 'app-timeline-tab',
  templateUrl: './timeline-tab.component.html',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TimelineTabComponent {
  protected readonly store = inject(ExperienceDetailStore);
  protected readonly experienceId = this.store.experience?.id ?? '';

  onFilesSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const files = input.files ? Array.from(input.files) : [];
    input.value = '';

    if (files.length > 0) {
      this.store.uploadPhotos(files);
    }
  }
}
