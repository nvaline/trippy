import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { formatDayHeader, formatTime } from '../dashboard/experience';
import { ExperienceDetailStore } from './experience-detail.store';

@Component({
  selector: 'app-experience-detail',
  templateUrl: './experience-detail.component.html',
  imports: [RouterLink, RouterLinkActive, RouterOutlet],
  providers: [ExperienceDetailStore],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ExperienceDetailComponent {
  protected readonly store = inject(ExperienceDetailStore);

  protected readonly experience = this.store.experience;
  protected readonly isCreator = this.store.isCreator;

  protected readonly extraMembers = computed(() => {
    const members = this.experience?.members ?? [];
    return Math.max(0, members.length - 6);
  });

  dayHeader(date: string): string {
    return formatDayHeader(date);
  }

  time(time: string): string {
    return formatTime(time);
  }

  isMe(member: { id: string }): boolean {
    return this.store.isMe(member);
  }
}
