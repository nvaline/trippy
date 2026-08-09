import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { AuthService, type PaymentHandleRow } from '../core/auth.service';
import { describeAuthError } from '../core/auth-error';
import { MIN_PASSWORD_LENGTH } from '../core/password-policy';
import { nonBlankValidator } from '../auth/non-blank.validator';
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

  /**
   * Own payment handles, read once when this screen opens.
   *
   * Not on `Profile`: since F-186 the columns carry no select grant and come
   * back through payment_handles_for(). Null means "not loaded yet", which is
   * why the sync effect below waits for it rather than seeding empty strings
   * over real handles.
   */
  private readonly ownHandles = signal<PaymentHandleRow | null>(null);

  /**
   * False when the handle read failed, as opposed to returning no handles.
   *
   * The distinction matters on save: a failed read leaves three empty inputs
   * that look exactly like "the user cleared them", and submitting that would
   * wipe real handles the user never touched. When this is false the save
   * omits the handle columns entirely instead of writing nulls.
   */
  private readonly handlesLoaded = signal(false);

  protected readonly form = this.fb.nonNullable.group({
    // nonBlank as well as required: '   ' passes required, trims to '' below,
    // and used to reach the database (F-138).
    displayName: [this.authService.profile()?.display_name ?? '', [Validators.required, nonBlankValidator]],
    // Mirrors profiles_username_format, with one deliberate relaxation: the
    // column is lowercase-only, but this accepts either case and `save()`
    // lowercases on the way out. Refusing "Dana" would be pedantry about a
    // rule the user cannot see, and the friends search folds case the same way.
    // The database is still the enforcement — a rule enforced only in
    // TypeScript is not enforced — but matching it here means a bad handle is
    // refused before a round trip, with a message naming the rule it broke.
    username: [
      this.authService.profile()?.username ?? '',
      [Validators.required, Validators.pattern(/^[A-Za-z0-9_]{3,30}$/)],
    ],
    venmoHandle: [''],
    cashappHandle: [''],
    paypalHandle: [''],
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
      const handles = this.ownHandles();
      if (!profile || !handles || !this.form.pristine) {
        return;
      }
      this.form.setValue({
        displayName: profile.display_name ?? '',
        username: profile.username ?? '',
        venmoHandle: handles.venmo_handle ?? '',
        cashappHandle: handles.cashapp_handle ?? '',
        paypalHandle: handles.paypal_handle ?? '',
      });
    });

    // One read on open. A failure leaves the handle fields empty rather than
    // blocking the screen — but it must not then be *saved* as a wipe, which
    // is why loadFailed guards the patch in save().
    void this.loadHandles();
  }

  private async loadHandles(): Promise<void> {
    const row = await this.authService.loadOwnPaymentHandles();
    this.ownHandles.set(
      row ?? { id: '', venmo_handle: null, cashapp_handle: null, paypal_handle: null },
    );
    this.handlesLoaded.set(row !== null);
  }

  async save(): Promise<void> {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    const { displayName, username, venmoHandle, cashappHandle, paypalHandle } = this.form.getRawValue();

    this.saving.set(true);
    this.saved.set(false);
    this.error.set(null);

    try {
      await this.authService.updateProfile({
        display_name: displayName.trim(),
        // Lowercased on the way out, so a user typing "Dana" gets the handle
        // they expect rather than a format error. The column is lowercase-only
        // precisely so the stored form is the canonical one.
        username: username.trim().toLowerCase(),
        // Only written when the read that populated them succeeded — see
        // handlesLoaded. Otherwise the name still saves and the handles are
        // left exactly as they are.
        ...(this.handlesLoaded()
          ? {
              venmo_handle: venmoHandle.trim() || null,
              cashapp_handle: cashappHandle.trim() || null,
              paypal_handle: paypalHandle.trim() || null,
            }
          : {}),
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
