import { ChangeDetectionStrategy, Component } from '@angular/core';
import { Router } from '@angular/router';

@Component({
  selector: 'app-welcome',
  templateUrl: './welcome.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WelcomeComponent {
  constructor(private readonly router: Router) {}

  getStarted() {
    this.router.navigate(['/dashboard']);
  }

  signIn() {
    this.router.navigate(['/dashboard']);
  }
}
