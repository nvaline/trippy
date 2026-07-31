import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ExperienceService } from '../dashboard/experience.service';

@Component({
  selector: 'app-join',
  templateUrl: './join.component.html',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class JoinComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly experienceService = inject(ExperienceService);

  protected readonly error = signal<string | null>(null);

  async ngOnInit(): Promise<void> {
    const token = this.route.snapshot.paramMap.get('token');
    if (!token) {
      this.error.set('This invite link is invalid.');
      return;
    }

    try {
      const experience = await this.experienceService.joinByToken(token);
      await this.router.navigate(['/experiences', experience.id]);
    } catch {
      this.error.set('This invite is invalid or has expired.');
    }
  }
}
