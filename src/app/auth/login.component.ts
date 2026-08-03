import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AuthService } from '../core/auth.service';
import { safeReturnUrl } from './return-url';

@Component({
  selector: 'app-login',
  templateUrl: './login.component.html',
  imports: [ReactiveFormsModule, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LoginComponent {
  private readonly fb = inject(FormBuilder);
  private readonly authService = inject(AuthService);
  private readonly route = inject(ActivatedRoute);

  protected readonly form = this.fb.nonNullable.group({
    email: ['', [Validators.required, Validators.email]],
  });

  protected readonly sending = signal(false);
  protected readonly sent = signal(false);
  protected readonly error = signal<string | null>(this.route.snapshot.queryParamMap.get('authError'));

  async submit(): Promise<void> {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    const { email } = this.form.getRawValue();
    // Attacker-controlled: anyone can hand a victim a /login?returnUrl=… link.
    const returnUrl = safeReturnUrl(this.route.snapshot.queryParamMap.get('returnUrl'));

    this.sending.set(true);
    this.error.set(null);

    try {
      await this.authService.signInWithMagicLink(email, returnUrl);
      this.sent.set(true);
    } catch (err) {
      const status = (err as { status?: number } | null)?.status;
      this.error.set(
        status === 429
          ? "Too many sign-in emails sent — Supabase's shared test email sender is rate-limited. Wait a few minutes and try again."
          : "Couldn't send the link. Check the email address and try again.",
      );
    } finally {
      this.sending.set(false);
    }
  }
}
