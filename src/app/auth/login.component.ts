import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthService } from '../core/auth.service';
import { describeAuthError } from '../core/auth-error';
import { isInviteReturnUrl, returnUrlParams, safeReturnUrl } from './return-url';
import { BrandMarkComponent } from '../shared/brand-mark.component';
import { SIGNUPS_CLOSED_MESSAGE, SignupAvailability } from '../core/signup-availability';

@Component({
  selector: 'app-login',
  templateUrl: './login.component.html',
  imports: [ReactiveFormsModule, RouterLink, BrandMarkComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LoginComponent {
  private readonly fb = inject(FormBuilder);
  private readonly authService = inject(AuthService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  protected readonly form = this.fb.nonNullable.group({
    email: ['', [Validators.required, Validators.email]],
    password: ['', [Validators.required]],
  });

  protected readonly submitting = signal(false);
  protected readonly showPassword = signal(false);
  protected readonly error = signal<string | null>(this.route.snapshot.queryParamMap.get('authError'));

  // Attacker-controlled: anyone can hand a victim a /login?returnUrl=… link.
  // Signup gets the same returnUrl so an invite's /join/:token bounce
  // survives whichever door the invitee takes.
  protected readonly returnUrl = safeReturnUrl(this.route.snapshot.queryParamMap.get('returnUrl'));
  // Carried onto *both* ways out of this screen. "Forgot password?" used to
  // drop it, so an invitee who mistyped their password lost the invite (F-137).
  protected readonly onwardParams = returnUrlParams(this.route.snapshot.queryParamMap.get('returnUrl'));
  // An invitee is here because a share link bounced off authGuard, and by
  // definition cannot sign in — so this screen leads with Create an account
  // instead of "Welcome back" (F-245).
  protected readonly fromInvite = isInviteReturnUrl(this.route.snapshot.queryParamMap.get('returnUrl'));
  // Portfolio mode: with signups closed, both "Create an account" links would
  // lead only to a refusal — they become the reason plus the demo.
  protected readonly signupsOpen = inject(SignupAvailability).open;
  protected readonly closedMessage = SIGNUPS_CLOSED_MESSAGE;

  /**
   * One primary action per screen.
   *
   * Arriving from an invite, "Create an account" is the primary and signing in
   * is the secondary — reusing signup's existing secondary treatment
   * (`signup.component.html`, "Use a different address") rather than inventing
   * a third button style. `py-3` either way keeps it on the 44px floor (F-233).
   */
  protected readonly submitButtonClass = this.fromInvite
    ? 'w-full bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 text-gray-700 dark:text-gray-300 text-sm font-semibold rounded-lg px-4 py-3 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors disabled:opacity-60'
    : 'w-full bg-indigo-600 text-white text-sm font-semibold rounded-lg px-4 py-3 hover:bg-indigo-700 transition-colors disabled:opacity-60';

  async submit(): Promise<void> {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    const { email, password } = this.form.getRawValue();
    this.submitting.set(true);
    this.error.set(null);

    try {
      await this.authService.signInWithPassword(email, password);
      await this.router.navigateByUrl(this.returnUrl);
    } catch (err) {
      this.error.set(describeAuthError(err, "Couldn't sign you in. Try again."));
      this.submitting.set(false);
    }
  }
}
