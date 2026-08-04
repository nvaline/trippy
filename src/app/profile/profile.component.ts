import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../core/auth.service';
import { describeAuthError } from '../core/auth-error';
import { MIN_PASSWORD_LENGTH } from '../core/password-policy';
import { describeWriteError } from '../core/supabase-error';
import { ThemeService, type ThemePreference } from '../core/theme.service';
import { initialsForName } from '../dashboard/experience';

@Component({
  selector: 'app-profile',
  templateUrl: './profile.component.html',
  imports: [ReactiveFormsModule, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProfileComponent {
  private readonly fb = inject(FormBuilder);
  private readonly authService = inject(AuthService);
  private readonly router = inject(Router);
  protected readonly themeService = inject(ThemeService);

  protected readonly themeOptions: { value: ThemePreference; label: string }[] = [
    { value: 'light', label: 'Light' },
    { value: 'dark', label: 'Dark' },
    { value: 'system', label: 'System' },
    { value: 'trippy', label: 'Trippy' },
  ];

  protected readonly email = this.authService.session()?.user.email ?? '';

  protected readonly avatarUrl = computed(() => this.authService.profile()?.avatar_url ?? null);

  protected readonly initials = computed(() => {
    const displayName = this.authService.profile()?.display_name;
    return displayName ? initialsForName(displayName) : '';
  });

  protected readonly uploadingAvatar = signal(false);
  protected readonly avatarError = signal<string | null>(null);

  protected readonly form = this.fb.nonNullable.group({
    displayName: [this.authService.profile()?.display_name ?? '', Validators.required],
    venmoHandle: [this.authService.profile()?.venmo_handle ?? ''],
    cashappHandle: [this.authService.profile()?.cashapp_handle ?? ''],
    paypalHandle: [this.authService.profile()?.paypal_handle ?? ''],
  });

  protected readonly saving = signal(false);
  protected readonly saved = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly signingOut = signal(false);

  constructor() {
    // The form above is seeded from a one-time read, so it is empty whenever
    // this component is constructed before the profile has loaded. `ready`
    // now covers that for route activation (F-132), but the profile signal
    // also changes *after* activation — a periodic TOKEN_REFRESHED re-reads it
    // — and a form built once can't see that. Re-sync only while pristine, so
    // an arriving profile can never overwrite something the user has typed.
    effect(() => {
      const profile = this.authService.profile();
      if (!profile || !this.form.pristine) {
        return;
      }
      this.form.setValue({
        displayName: profile.display_name ?? '',
        venmoHandle: profile.venmo_handle ?? '',
        cashappHandle: profile.cashapp_handle ?? '',
        paypalHandle: profile.paypal_handle ?? '',
      });
    });
  }

  async save(): Promise<void> {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    const { displayName, venmoHandle, cashappHandle, paypalHandle } = this.form.getRawValue();

    this.saving.set(true);
    this.saved.set(false);
    this.error.set(null);

    try {
      await this.authService.updateProfile({
        display_name: displayName.trim(),
        venmo_handle: venmoHandle.trim() || null,
        cashapp_handle: cashappHandle.trim() || null,
        paypal_handle: paypalHandle.trim() || null,
      });
      this.saved.set(true);
    } catch (err) {
      this.error.set(describeWriteError(err, "Couldn't save your profile. Try again."));
    } finally {
      this.saving.set(false);
    }
  }

  async onAvatarSelected(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) {
      return;
    }

    this.uploadingAvatar.set(true);
    this.avatarError.set(null);

    try {
      await this.authService.uploadAvatar(file);
    } catch (err) {
      this.avatarError.set(err instanceof Error ? err.message : "Couldn't upload that image. Try again.");
    } finally {
      this.uploadingAvatar.set(false);
    }
  }

  protected readonly passwordForm = this.fb.nonNullable.group({
    currentPassword: ['', [Validators.required]],
    password: ['', [Validators.required, Validators.minLength(MIN_PASSWORD_LENGTH)]],
  });

  protected readonly changingPassword = signal(false);
  protected readonly passwordChanged = signal(false);
  protected readonly passwordError = signal<string | null>(null);

  async changePassword(): Promise<void> {
    if (this.passwordForm.invalid) {
      this.passwordForm.markAllAsTouched();
      return;
    }

    this.changingPassword.set(true);
    this.passwordChanged.set(false);
    this.passwordError.set(null);

    const { currentPassword, password } = this.passwordForm.getRawValue();

    try {
      await this.authService.changePassword(currentPassword, password);
      this.passwordForm.reset();
      this.passwordChanged.set(true);
    } catch (err) {
      this.passwordError.set(describeAuthError(err, "Couldn't change your password. Try again."));
    } finally {
      this.changingPassword.set(false);
    }
  }

  async signOut(): Promise<void> {
    this.signingOut.set(true);
    await this.authService.signOut();
    this.router.navigate(['/']);
  }
}
