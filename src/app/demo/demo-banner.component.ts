import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { AuthService } from '../core/auth.service';
import { DemoService } from '../core/demo.service';
import { ThemeService } from '../core/theme.service';
import { SignupAvailability } from '../core/signup-availability';

/**
 * The standing fact at the top of every demo screen: this is a demo, nothing
 * is saved, and the two ways out. Rendered by `AppComponent` outside the
 * router outlet, so it survives every navigation and no page has to know.
 *
 * `role="status"`, not `alert`: a standing fact, not a failure (the
 * distinction the friends and profile screens spell out).
 *
 * Exit is NOT `ProfileComponent.signOut()`: that unregisters the push token
 * first, a delete the demo cannot make. It is theme reset → local sign-out →
 * welcome. The theme reset is what keeps "theme doesn't persist" true — the
 * key survives an ordinary sign-out on purpose (audit/ACCEPTED.md).
 */
@Component({
  selector: 'app-demo-banner',
  templateUrl: './demo-banner.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DemoBannerComponent {
  private readonly authService = inject(AuthService);
  private readonly themeService = inject(ThemeService);
  private readonly router = inject(Router);
  protected readonly demo = inject(DemoService);
  protected readonly signupsOpen = inject(SignupAvailability).open;

  protected readonly leaving = signal(false);

  /** Leaves the demo and lands on signup — the banner's reason to exist. */
  async createAccount(): Promise<void> {
    await this.leave('/signup');
  }

  async exit(): Promise<void> {
    await this.leave('/');
  }

  private async leave(to: string): Promise<void> {
    if (this.leaving()) {
      return;
    }
    this.leaving.set(true);
    try {
      this.themeService.clearForDemoExit();
      await this.authService.signOut();
      await this.router.navigateByUrl(to);
    } finally {
      this.leaving.set(false);
    }
  }
}
