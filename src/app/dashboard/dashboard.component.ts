import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MOCK_EXPERIENCES } from './experience';

@Component({
  selector: 'app-dashboard',
  templateUrl: './dashboard.component.html',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DashboardComponent {
  protected readonly experiences = MOCK_EXPERIENCES;

  createExperience() {
    window.alert('Creating a new experience is coming soon.');
  }
}
