import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../core/auth.service';
import { BrandMarkComponent } from '../shared/brand-mark.component';
import { SignupAvailability } from '../core/signup-availability';

type State = 'starting' | 'signed-in' | 'busy' | 'failed';

/**
 * `/demo` — where the portfolio sends people.
 *
 * Signs the visitor in as the shared, read-only demo account
 * (docs/areas/demo.md) and lands them on the dashboard. Unguarded, for the
 * reason `/auth/confirm` is: a guard would short-circuit on a live session,
 * and a real person's session must never be replaced silently — someone
 * signed in who follows the demo link is told so and given both choices.
 *
 * Four states, all decided here:
 *   starting   → the function mints a token, verifyOtp exchanges it, go
 *   signed-in  → a real session exists: sign out to try the demo, or go back
 *   busy       → the daily ceiling (429) or the demo switched off (503)
 *   failed     → anything else, with a retry
 */
@Component({
  selector: 'app-demo-start',
  templateUrl: './demo-start.component.html',
  imports: [RouterLink, BrandMarkComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DemoStartComponent {
  private readonly authService = inject(AuthService);
  private readonly router = inject(Router);

  // Portfolio mode: the busy state offers an account only while one can be made.
  protected readonly signupsOpen = inject(SignupAvailability).open;

  protected readonly state = signal<State>('starting');
  protected readonly accountEmail = computed(() => this.authService.session()?.user.email ?? null);

  constructor() {
    void this.begin();
  }

  private async begin(): Promise<void> {
    await this.authService.ready;
    // isDemo() is answered by a separate database ask that `ready` does not
    // wait for — branch on it only once it has settled (see demoSettled).
    await this.authService.demoSettled;
    if (this.authService.session() && !this.authService.isDemo()) {
      this.state.set('signed-in');
      return;
    }
    if (this.authService.isDemo()) {
      // Already in the demo — a reload of /demo, or the link pressed twice.
      await this.router.navigateByUrl('/dashboard');
      return;
    }
    await this.start();
  }

  protected async start(): Promise<void> {
    this.state.set('starting');
    try {
      await this.authService.startDemo();
      await this.router.navigateByUrl('/dashboard');
    } catch (err) {
      const status = statusOf(err);
      this.state.set(status === 429 || status === 503 ? 'busy' : 'failed');
    }
  }

  /** The signed-in branch's "sign out, then start". */
  protected async signOutAndStart(): Promise<void> {
    await this.authService.signOut();
    await this.start();
  }
}

/** The HTTP status a functions-js error carries, when it carries one. */
function statusOf(error: unknown): number | null {
  if (typeof error === 'object' && error !== null && 'context' in error) {
    const context = (error as { context: unknown }).context;
    if (typeof context === 'object' && context !== null && 'status' in context) {
      const status = (context as { status: unknown }).status;
      return typeof status === 'number' ? status : null;
    }
  }
  return null;
}
