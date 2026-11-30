import { ChangeDetectionStrategy, Component, OnDestroy, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthService } from '../core/auth.service';
import { describeAuthError } from '../core/auth-error';
import { nonBlankValidator } from './non-blank.validator';
import { isInviteReturnUrl, returnUrlParams, safeReturnUrl } from './return-url';
import { MIN_PASSWORD_LENGTH } from '../core/password-policy';
import { BrandMarkComponent } from '../shared/brand-mark.component';
import { SIGNUPS_CLOSED_MESSAGE, SignupAvailability } from '../core/signup-availability';

/** Long enough that a second press is a considered one, short enough not to strand anyone. */
const RESEND_COOLDOWN_SECONDS = 45;

@Component({
  selector: 'app-signup',
  templateUrl: './signup.component.html',
  imports: [ReactiveFormsModule, RouterLink, BrandMarkComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SignupComponent implements OnDestroy {
  private readonly fb = inject(FormBuilder);
  private readonly authService = inject(AuthService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  protected readonly form = this.fb.nonNullable.group({
    firstName: ['', [Validators.required, nonBlankValidator, Validators.maxLength(80)]],
    lastName: ['', [Validators.required, nonBlankValidator, Validators.maxLength(80)]],
    // nonBlank, not just required: '   ' passes required and trims to '' on
    // the way to the database (F-138).
    displayName: ['', [Validators.required, nonBlankValidator, Validators.maxLength(80)]],
    email: ['', [Validators.required, Validators.email]],
    // Mirrors the dashboard's minimum; the server still enforces its own.
    password: ['', [Validators.required, Validators.minLength(MIN_PASSWORD_LENGTH)]],
  });

  // Portfolio mode: the live `disable_signup`, read once at boot. Closed
  // replaces the form with the reason and the way that still works (the demo).
  protected readonly signupsOpen = inject(SignupAvailability).open;
  protected readonly closedMessage = SIGNUPS_CLOSED_MESSAGE;

  protected readonly submitting = signal(false);
  protected readonly showPassword = signal(false);
  // "Check your inbox" — only reached when confirmations are on and signUp
  // returned no session (production). Dev signs straight in.
  protected readonly awaitingConfirmation = signal(false);
  protected readonly error = signal<string | null>(null);

  // ---- the "check your inbox" dead end (F-135) ---------------------------
  //
  // Production's only terminal signup state, and both of its failure modes are
  // invisible from inside it: a typo'd address, and an address GoTrue
  // obfuscates because the account already exists. Neither delivers mail, and
  // the screen used to be one sentence with nowhere to go — no resend, no way
  // to correct the address, not even a link to sign in. Compounded by F-168,
  // which had the mails that *were* sent landing in spam.

  /** The address the confirmation was actually sent to, frozen at submit. */
  protected readonly confirmationEmail = signal('');
  protected readonly resending = signal(false);
  protected readonly resent = signal(false);
  protected readonly resendError = signal<string | null>(null);

  /**
   * Seconds until another resend is allowed.
   *
   * GoTrue rate-limits the endpoint itself and answers 429; this exists so the
   * user meets a disabled button with a countdown instead of an error for
   * pressing a button the app offered them.
   */
  protected readonly resendCooldown = signal(0);
  private cooldownTimer: ReturnType<typeof setInterval> | null = null;

  ngOnDestroy(): void {
    this.stopCooldown();
  }

  private startCooldown(seconds: number): void {
    this.stopCooldown();
    this.resendCooldown.set(seconds);
    this.cooldownTimer = setInterval(() => {
      this.resendCooldown.update((n) => n - 1);
      if (this.resendCooldown() <= 0) {
        this.stopCooldown();
      }
    }, 1000);
  }

  private stopCooldown(): void {
    if (this.cooldownTimer !== null) {
      clearInterval(this.cooldownTimer);
      this.cooldownTimer = null;
    }
  }

  async resendConfirmation(): Promise<void> {
    if (this.resending() || this.resendCooldown() > 0) {
      return;
    }

    this.resending.set(true);
    this.resent.set(false);
    this.resendError.set(null);

    try {
      await this.authService.resendSignupConfirmation(this.confirmationEmail(), this.returnUrl);
      this.resent.set(true);
      this.startCooldown(RESEND_COOLDOWN_SECONDS);
    } catch (err) {
      this.resendError.set(describeAuthError(err, "Couldn't send it again. Wait a moment and retry."));
    } finally {
      this.resending.set(false);
    }
  }

  /**
   * Back to the form with everything still filled in, so correcting one
   * character of an address does not mean retyping a name and a password.
   */
  useDifferentEmail(): void {
    this.stopCooldown();
    this.awaitingConfirmation.set(false);
    this.resent.set(false);
    this.resendError.set(null);
    this.resendCooldown.set(0);
    this.submitting.set(false);
    this.form.controls.email.reset('');
  }

  // Attacker-controlled; same contract as login's. An invite's /join/:token
  // must survive signup, not just sign-in — that is the growth path.
  private readonly returnUrl = safeReturnUrl(this.route.snapshot.queryParamMap.get('returnUrl'));
  // So the "Already have an account? Sign in" detour keeps the invite (F-137).
  protected readonly onwardParams = returnUrlParams(this.route.snapshot.queryParamMap.get('returnUrl'));
  // Whether an invitation is what brought them here, so the screen can say so
  // — including from the confirmation dead end, where the question "did my
  // invite survive this email?" has no other answer (F-245).
  protected readonly fromInvite = isInviteReturnUrl(this.route.snapshot.queryParamMap.get('returnUrl'));

  /**
   * Keeps the display name following "First Last" until the user takes it over.
   *
   * Three required name fields would otherwise be three fields of typing for
   * what is usually the same answer. `setValue` does not mark a control dirty,
   * and typing in the display name does — so the moment someone edits it, this
   * stops touching it, permanently and without a second flag to keep in sync.
   */
  protected syncDisplayName(): void {
    if (this.form.controls.displayName.dirty) {
      return;
    }
    const { firstName, lastName } = this.form.getRawValue();
    this.form.controls.displayName.setValue([firstName.trim(), lastName.trim()].filter(Boolean).join(' '));
  }

  async submit(): Promise<void> {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    const { firstName, lastName, displayName, email, password } = this.form.getRawValue();
    this.submitting.set(true);
    this.error.set(null);

    try {
      const signedIn = await this.authService.signUpWithPassword(
        email,
        password,
        displayName.trim(),
        { firstName: firstName.trim(), lastName: lastName.trim() },
        this.returnUrl,
      );
      if (signedIn) {
        await this.router.navigateByUrl(this.returnUrl);
      } else {
        // Frozen here rather than read from the form on the confirmation
        // screen: "use a different address" clears that field, and the resend
        // must still know where the first one went.
        this.confirmationEmail.set(email);
        this.awaitingConfirmation.set(true);
      }
    } catch (err) {
      this.error.set(describeAuthError(err, "Couldn't create your account. Try again."));
      this.submitting.set(false);
    }
  }
}
