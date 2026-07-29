import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ExperienceDetailStore } from '../experience-detail.store';

@Component({
  selector: 'app-timeline-tab',
  templateUrl: './timeline-tab.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TimelineTabComponent {
  protected readonly store = inject(ExperienceDetailStore);

  addPhotos() {
    window.alert('Uploading photos is coming soon.');
  }
}
