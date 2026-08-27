import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthService, isEmailLinkType, type EmailLinkType } from '../core/auth.service';
import { describeAuthError } from '../core/auth-error';
import { sameOriginPath } from './return-url';
import { BrandMarkComponent } from '../shared/brand-mark.component';

type State = 'verifying' | 'failed' | 'instructions';

/**
 * Where an emailed link lands: `/auth/confirm?token_hash=…&type=…&next=…`.
 *
 * The email templates link here, on our own origin, instead of to GoTrue's
 * `/verify` on `supabase.co` — the link-domain mismatch that was helping
 * Yahoo and Hotmail file confirmation mail as spam (2026-08-27), and the
 * GET-driven endpoint a mail scanner's prefetch could consume before the user
 * clicked. The exchange is now a POST this component makes, so a plain fetch
 * of the link spends nothing. The reasoning is on `AuthService.verifyEmailLink`.
 *
 * Three states, decided here rather than by a guard (reset-password's F-130
 * lesson: a guard short-circuits on a live session and reads no error):
 *
 *   token + known type  → verifying: exchange it, then land on `next`
 *   exchange refused    → failed: say why, and offer ONE way to a fresh link
 *   no token            → instructions: open the link from your email
 *
 * `next` is `{{ .RedirectTo }}` — the absolute `emailRedirectTo` the app sent,
 * which GoTrue admits for any loopback literal regardless of the allow-list
 * (F-134). It is reduced to a same-origin path before anything navigates to
 * it, against the same origin every auth email is pinned to. A `type` outside
 * the whitelist never reaches `verifyOtp`.
 */
@Component({
  selector: 'app-confirm-email',
  templateUrl: './confirm-email.component.html',
  imports: [ReactiveFormsModule, RouterLink, BrandMarkComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ConfirmEmailComponent {
  private readonly fb = inject(FormBuilder);
  private readonly authService = inject(AuthService);
  private readonly router = inject(Router);
  private readonly params = inject(ActivatedRoute).snapshot.queryParamMap;

  private readonly tokenHash = this.params.get('token_hash');
  private readonly rawType = this.params.get('type');

  /**
   * Sanitised at this hop like every returnUrl, and against the origin the
   * link was pinned to — not merely the one the tab happens to be on.
   */
  private readonly nextPath = sameOriginPath(this.params.get('next'), this.authService.authWebOrigin());

  protected readonly linkType: EmailLinkType | null = isEmailLinkType(this.rawType) ? this.rawType : null;

  /** A refused recovery link gets a new one from /forgot-password; a refused confirmation gets a resend. */
  protected readonly isRecovery = this.linkType === 'recovery';
  protected readonly canResend = this.linkType === 'email' || this.linkType === 'signup';

  protected readonly state = signal<State>('verifying');
  protected readonly error = signal<string | null>(null);

  // ---- the resend, for a refused confirmation link --------------------------
  //
  // The address is typed, never carried in the URL: an email link is forwarded
  // and pasted, and the token it carries is already the sensitive part.
  protected readonly resendForm = this.fb.nonNullable.group({
    email: ['', [Validators.required, Validators.email]],
  });
  protected readonly resending = signal(false);
  protected readonly resent = signal(false);
  protected readonly resendError = signal<string | null>(null);

  constructor() {
    if (!this.tokenHash) {
      this.state.set('instructions');
      return;
    }
    if (!this.linkType) {
      // Refused here, not by GoTrue: a `type` we did not put in a template is
      // not a link we sent, whatever the hash would have done.
      this.error.set("This link isn't one we sent.");
      this.state.set('failed');
      return;
    }
    void this.verify(this.tokenHash, this.linkType);
  }

  private async verify(tokenHash: string, type: EmailLinkType): Promise<void> {
    try {
      await this.authService.verifyEmailLink(tokenHash, type);
      await this.router.navigateByUrl(this.nextPath);
    } catch (err) {
      this.error.set(describeAuthError(err, "This link didn't work."));
      this.state.set('failed');
    }
  }

  async resend(): Promise<void> {
    if (this.resendForm.invalid) {
      this.resendForm.markAllAsTouched();
      return;
    }
    if (this.resending() || this.resent()) {
      return;
    }

    this.resending.set(true);
    this.resendError.set(null);

    try {
      // The same origin-pinned construction as the original signup, and the
      // same onward path — so a fresh link still brings an invitee back to
      // their invitation rather than to the dashboard.
      await this.authService.resendSignupConfirmation(this.resendForm.getRawValue().email.trim(), this.nextPath);
      this.resent.set(true);
    } catch (err) {
      this.resendError.set(describeAuthError(err, "Couldn't send a new link. Wait a moment and retry."));
    } finally {
      this.resending.set(false);
    }
  }
}
