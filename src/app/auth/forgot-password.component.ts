import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AuthService } from '../core/auth.service';
import { describeAuthError } from '../core/auth-error';
import { BrandMarkComponent } from '../shared/brand-mark.component';
import { returnUrlParams } from './return-url';

@Component({
  selector: 'app-forgot-password',
  templateUrl: './forgot-password.component.html',
  imports: [ReactiveFormsModule, RouterLink, BrandMarkComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ForgotPasswordComponent {
  private readonly fb = inject(FormBuilder);
  private readonly authService = inject(AuthService);

  protected readonly form = this.fb.nonNullable.group({
    email: ['', [Validators.required, Validators.email]],
  });

  protected readonly submitting = signal(false);
  protected readonly sent = signal(false);
  protected readonly error = signal<string | null>(null);

  private readonly route = inject(ActivatedRoute);
  /** Forwarded into the emailed link, and onto the "back to sign in" link (F-137). */
  private readonly rawReturnUrl = this.route.snapshot.queryParamMap.get('returnUrl');
  protected readonly onwardParams = returnUrlParams(this.rawReturnUrl);

  async submit(): Promise<void> {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    this.submitting.set(true);
    this.error.set(null);

    try {
      await this.authService.requestPasswordReset(this.form.getRawValue().email, this.rawReturnUrl);
      this.sent.set(true);
    } catch (err) {
      // A send failure renders the *same* screen as success, deliberately.
      //
      // The success copy was already neutral, but the failure was not, and
      // that quietly inverted the property this form exists to have: GoTrue
      // short-circuits an address it doesn't recognise and only attempts
      // delivery for one it does, so "couldn't send" was reachable *only* for
      // accounts that exist. An attacker enumerates by looking for the error,
      // not the success (F-133).
      //
      // The cost is real and accepted: a genuinely undeliverable address now
      // gets no feedback at all. That is the right trade for a form whose
      // whole purpose is to reveal nothing, and it is the reason the error is
      // logged rather than swallowed silently.
      //
      // The rate limit is the one exception — it describes the requester's IP,
      // not whether the account exists, so it discloses nothing and is the
      // only failure here a user can actually act on.
      const code = (err as { code?: string } | null)?.code;
      const status = (err as { status?: number } | null)?.status;
      if (code === 'over_email_send_rate_limit' || code === 'over_request_rate_limit' || status === 429) {
        this.error.set(describeAuthError(err, 'Too many attempts — wait a few minutes and try again.'));
        this.submitting.set(false);
        return;
      }

      console.error('[forgot-password] reset request failed', err);
      this.sent.set(true);
    }
  }
}
