import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ExperienceDetailStore } from '../experience-detail.store';

@Component({
  selector: 'app-timeline-tab',
  templateUrl: './timeline-tab.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TimelineTabComponent {
  protected readonly store = inject(ExperienceDetailStore);

  onFilesSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const files = input.files ? Array.from(input.files) : [];
    input.value = '';

    if (files.length > 0) {
      this.store.uploadPhotos(files);
    }
  }
}
