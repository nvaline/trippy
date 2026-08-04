import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { AuthService } from '../core/auth.service';
import { describeAuthError } from '../core/auth-error';

/**
 * Where the recovery link lands. The link's callback fragment signs the user
 * in on the way here (the same mechanics the magic-link flow used), so this
 * page sits behind authGuard and only ever has to do one thing: set the new
 * password. A signed-in user navigating here deliberately just gets a
 * change-password form, which is harmless.
 */
@Component({
  selector: 'app-reset-password',
  templateUrl: './reset-password.component.html',
  imports: [ReactiveFormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ResetPasswordComponent {
  private readonly fb = inject(FormBuilder);
  private readonly authService = inject(AuthService);
  private readonly router = inject(Router);

  protected readonly form = this.fb.nonNullable.group({
    password: ['', [Validators.required, Validators.minLength(8)]],
  });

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
      await this.authService.updatePassword(this.form.getRawValue().password);
      await this.router.navigateByUrl('/dashboard');
    } catch (err) {
      this.error.set(describeAuthError(err, "Couldn't set the new password. Try again."));
      this.submitting.set(false);
    }
  }
}
