import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { BrandMarkComponent } from '../shared/brand-mark.component';

@Component({
  selector: 'app-welcome',
  templateUrl: './welcome.component.html',
  imports: [RouterLink, BrandMarkComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WelcomeComponent {
  private readonly router = inject(Router);

  getStarted() {
    this.router.navigate(['/login']);
  }

  signIn() {
    this.router.navigate(['/login']);
  }
}
