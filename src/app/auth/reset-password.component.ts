import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthService } from '../core/auth.service';
import { describeAuthError } from '../core/auth-error';
import { authErrorFromUrl } from './auth-error-fragment';
import { safeReturnUrl } from './return-url';
import { MIN_PASSWORD_LENGTH } from '../core/password-policy';
import { BrandMarkComponent } from '../shared/brand-mark.component';

/**
 * Where the recovery link lands, and the only place a password may be set
 * without knowing the current one.
 *
 * This route deliberately carries **no guard**. It used to sit behind
 * `authGuard`, which meant it offered the form to any live session and read no
 * error fragment at all — `authGuard` only checks for one on its deny branch,
 * so a session short-circuited it. The result (F-130): a signed-in user
 * clicking someone else's *expired* recovery link was told "You're signed in —
 * set a new password to finish", and changed their own password instead. Its
 * sibling `/forgot-password` is `guestGuard`, and that opposition is what
 * created the gap.
 *
 * So the component owns the decision, in three states:
 *   error fragment  → show the error, never the form
 *   session         → the form, naming the account it will act on
 *   neither         → tell them to open the link from their email
 *
 * Naming the account is what converts a silent wrong-account write into a
 * visible one, and it is the part that does not depend on any Supabase event
 * firing.
 */
@Component({
  selector: 'app-reset-password',
  templateUrl: './reset-password.component.html',
  imports: [ReactiveFormsModule, RouterLink, BrandMarkComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ResetPasswordComponent {
  private readonly fb = inject(FormBuilder);
  private readonly authService = inject(AuthService);
  private readonly router = inject(Router);

  /**
   * Read once, at construction: auth-js consumes the fragment when it
   * processes the callback, so this cannot be re-derived later.
   */
  protected readonly linkError = signal<string | null>(authErrorFromUrl());

  protected readonly accountEmail = computed(() => this.authService.session()?.user.email ?? null);
  protected readonly canSetPassword = computed(() => !this.linkError() && !!this.accountEmail());

  protected readonly form = this.fb.nonNullable.group({
    password: ['', [Validators.required, Validators.minLength(MIN_PASSWORD_LENGTH)]],
  });

  /**
   * Where to go once the password is set — the invite the user was following
   * when they detoured through a reset, or the dashboard (F-137).
   *
   * Re-sanitised here rather than trusted: it travelled through an email, and
   * the rule is that a returnUrl passes `safeReturnUrl` at every hop.
   */
  private readonly returnUrl = safeReturnUrl(inject(ActivatedRoute).snapshot.queryParamMap.get('returnUrl'));

  protected readonly submitting = signal(false);
  protected readonly showPassword = signal(false);
  protected readonly error = signal<string | null>(null);

  async submit(): Promise<void> {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    this.submitting.set(true);
    this.error.set(null);

    try {
      await this.authService.setPasswordFromRecovery(this.form.getRawValue().password);
      await this.router.navigateByUrl(this.returnUrl);
    } catch (err) {
      this.error.set(describeAuthError(err, "Couldn't set the new password. Try again."));
      this.submitting.set(false);
    }
  }
}
