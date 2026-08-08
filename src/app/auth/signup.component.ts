import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthService } from '../core/auth.service';
import { describeAuthError } from '../core/auth-error';
import { nonBlankValidator } from './non-blank.validator';
import { returnUrlParams, safeReturnUrl } from './return-url';
import { MIN_PASSWORD_LENGTH } from '../core/password-policy';
import { BrandMarkComponent } from '../shared/brand-mark.component';

@Component({
  selector: 'app-signup',
  templateUrl: './signup.component.html',
  imports: [ReactiveFormsModule, RouterLink, BrandMarkComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SignupComponent {
  private readonly fb = inject(FormBuilder);
  private readonly authService = inject(AuthService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  protected readonly form = this.fb.nonNullable.group({
    // nonBlank, not just required: '   ' passes required and trims to '' on
    // the way to the database (F-138).
    displayName: ['', [Validators.required, nonBlankValidator, Validators.maxLength(80)]],
    email: ['', [Validators.required, Validators.email]],
    // Mirrors the dashboard's minimum; the server still enforces its own.
    password: ['', [Validators.required, Validators.minLength(MIN_PASSWORD_LENGTH)]],
  });

  protected readonly submitting = signal(false);
  protected readonly showPassword = signal(false);
  // "Check your inbox" — only reached when confirmations are on and signUp
  // returned no session (production). Dev signs straight in.
  protected readonly awaitingConfirmation = signal(false);
  protected readonly error = signal<string | null>(null);

  // Attacker-controlled; same contract as login's. An invite's /join/:token
  // must survive signup, not just sign-in — that is the growth path.
  private readonly returnUrl = safeReturnUrl(this.route.snapshot.queryParamMap.get('returnUrl'));
  // So the "Already have an account? Sign in" detour keeps the invite (F-137).
  protected readonly onwardParams = returnUrlParams(this.route.snapshot.queryParamMap.get('returnUrl'));

  async submit(): Promise<void> {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    const { displayName, email, password } = this.form.getRawValue();
    this.submitting.set(true);
    this.error.set(null);

    try {
      const signedIn = await this.authService.signUpWithPassword(
        email,
        password,
        displayName.trim(),
        this.returnUrl,
      );
      if (signedIn) {
        await this.router.navigateByUrl(this.returnUrl);
      } else {
        this.awaitingConfirmation.set(true);
      }
    } catch (err) {
      this.error.set(describeAuthError(err, "Couldn't create your account. Try again."));
      this.submitting.set(false);
    }
  }
}
