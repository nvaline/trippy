import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { ExperienceService } from '../dashboard/experience.service';
import { mockPhotoThumbnails } from '../dashboard/experience';

type Tab = 'timeline' | 'expenses' | 'documents';

@Component({
  selector: 'app-experience-detail',
  templateUrl: './experience-detail.component.html',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ExperienceDetailComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly experienceService = inject(ExperienceService);

  protected readonly experience = this.experienceService.getById(this.route.snapshot.paramMap.get('id')!);
  protected readonly photos = this.experience ? mockPhotoThumbnails(this.experience) : [];

  protected readonly activeTab = signal<Tab>('timeline');

  protected readonly extraMembers = computed(() => {
    const members = this.experience?.members ?? [];
    return Math.max(0, members.length - 6);
  });

  setTab(tab: Tab) {
    this.activeTab.set(tab);
  }

  addPhotos() {
    window.alert('Uploading photos is coming soon.');
  }

  uploadDocument() {
    window.alert('Uploading documents is coming soon.');
  }
}
