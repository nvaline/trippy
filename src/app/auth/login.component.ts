import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthService } from '../core/auth.service';
import { describeAuthError } from '../core/auth-error';
import { returnUrlParams, safeReturnUrl } from './return-url';
import { BrandMarkComponent } from '../shared/brand-mark.component';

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
