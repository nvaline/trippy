import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { ExperienceService } from './experience.service';

@Component({
  selector: 'app-dashboard',
  templateUrl: './dashboard.component.html',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DashboardComponent {
  private readonly router = inject(Router);
  private readonly experienceService = inject(ExperienceService);

  protected readonly experiences = this.experienceService.experiences;

  createExperience() {
    this.router.navigate(['/experiences/new']);
  }
}
