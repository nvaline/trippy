import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../core/auth.service';
import { initialsForName } from './experience';
import { ExperienceService } from './experience.service';

@Component({
  selector: 'app-dashboard',
  templateUrl: './dashboard.component.html',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DashboardComponent {
  private readonly router = inject(Router);
  private readonly authService = inject(AuthService);
  private readonly experienceService = inject(ExperienceService);

  protected readonly experiences = this.experienceService.experiences;

  protected readonly myInitials = computed(() => {
    const displayName = this.authService.profile()?.display_name;
    return displayName ? initialsForName(displayName) : '';
  });

  protected readonly myAvatarUrl = computed(() => this.authService.profile()?.avatar_url ?? null);

  createExperience() {
    this.router.navigate(['/experiences/new']);
  }
}
