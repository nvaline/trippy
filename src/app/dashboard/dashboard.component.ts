import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../core/auth.service';
import { FriendsService } from '../friends/friends.service';
import { ExperienceLoadStateComponent } from '../shared/experience-load-state.component';
import { filterExperiences, initialsForName } from './experience';
import { ExperienceService } from './experience.service';

@Component({
  selector: 'app-dashboard',
  templateUrl: './dashboard.component.html',
  imports: [RouterLink, FormsModule, ExperienceLoadStateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DashboardComponent {
  private readonly router = inject(Router);
  private readonly authService = inject(AuthService);
  private readonly experienceService = inject(ExperienceService);
  private readonly friendsService = inject(FriendsService);

  protected readonly searchQuery = signal('');

  // Filtered client-side: the full list is already in memory, so searching
  // costs nothing and needs no round trip.
  protected readonly experiences = computed(() =>
    filterExperiences(this.experienceService.experiences(), this.searchQuery()),
  );
  protected readonly hasExperiences = computed(() => this.experienceService.experiences().length > 0);
  protected readonly pendingFriendRequestCount = computed(() => this.friendsService.incomingRequests().length);

  protected readonly myInitials = computed(() => {
    const displayName = this.authService.profile()?.display_name;
    return displayName ? initialsForName(displayName) : '';
  });

  protected readonly myAvatarUrl = computed(() => this.authService.profile()?.avatar_url ?? null);

  createExperience() {
    this.router.navigate(['/experiences/new']);
  }
}
