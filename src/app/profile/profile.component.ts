import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../core/auth.service';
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

  protected readonly email = this.authService.session()?.user.email ?? '';

  protected readonly initials = computed(() => {
    const displayName = this.authService.profile()?.display_name;
    return displayName ? initialsForName(displayName) : '';
  });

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
    } catch {
      this.error.set("Couldn't save your profile. Try again.");
    } finally {
      this.saving.set(false);
    }
  }

  async signOut(): Promise<void> {
    this.signingOut.set(true);
    await this.authService.signOut();
    this.router.navigate(['/']);
  }
}
