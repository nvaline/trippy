import { ChangeDetectionStrategy, Component, Injector, computed, effect, inject, signal } from '@angular/core';
import {
  AbstractControl,
  FormBuilder,
  FormsModule,
  ReactiveFormsModule,
  ValidationErrors,
  ValidatorFn,
  Validators,
} from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { AuthService, type PaymentHandleRow, type ProfileNameRow } from '../core/auth.service';
import { describeAuthError } from '../core/auth-error';
import { MIN_PASSWORD_LENGTH } from '../core/password-policy';
import { nonBlankValidator } from '../auth/non-blank.validator';
import { describeWriteError } from '../core/supabase-error';
import { PushService } from '../core/push.service';
import { ModalDirective } from '../shared/modal.directive';
import { AccountDeletionService } from './account-deletion.service';
import { ThemeService, type ThemePreference } from '../core/theme.service';
import { initialsForName } from '../dashboard/experience';
import { handleProblem, profileUrl, zelleContactProblem, type PaymentProvider } from '../experiences/payment-links';
import { BlocksService } from '../friends/blocks.service';

/**
 * A form validator around `handleProblem`, carrying the provider's own message
 * so the field can say which rule it broke rather than "invalid".
 */
function handleValidator(provider: PaymentProvider): ValidatorFn {
  return (control: AbstractControl): ValidationErrors | null => {
    const problem = handleProblem(provider, control.value as string);
    return problem ? { handle: problem } : null;
  };
}

/**
 * Zelle takes an email address or a US mobile number rather than a username,
 * so it gets its own validator instead of a  entry — that
 * union means "a provider we can build a payment URL for", and Zelle is not one.
 */
function zelleValidator(): ValidatorFn {
  return (control: AbstractControl): ValidationErrors | null => {
    const problem = zelleContactProblem(control.value as string);
    return problem ? { handle: problem } : null;
  };
}

@Component({
  selector: 'app-profile',
  templateUrl: './profile.component.html',
  imports: [ReactiveFormsModule, RouterLink, FormsModule, ModalDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProfileComponent {
  private readonly fb = inject(FormBuilder);
  private readonly authService = inject(AuthService);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);

  /**
   * Resolved on first use, not on construction.
   *
   * `AccountDeletionService` reaches ExperienceService, which reaches
   * SignedUrlCache, which builds a real Supabase client — so injecting it as a
   * field made merely *rendering the profile page* construct the photo-URL
   * cache, and broke nineteen specs that have nothing to do with experiences.
   * A page should not pay for a dependency it needs only when someone presses
   * Delete; the specs that do exercise deletion construct it, which is right.
   */
  private get accountDeletion(): AccountDeletionService {
    return this.injector.get(AccountDeletionService);
  }
  protected readonly themeService = inject(ThemeService);
  /**
   * Eager, unlike accountDeletion above, and deliberately: the Blocked section
   * renders on every profile visit, and BlocksService touches only
   * SupabaseService/AuthService — the shallow dependency chain the comment
   * above warns about not having. The profile suites stub it.
   */
  protected readonly blocks = inject(BlocksService);
  protected readonly unblockError = signal<string | null>(null);

  // WP-A2: sign-out deletes this device's push registration while the session
  // can still authorize it. The profile suites stub it.
  private readonly push = inject(PushService);

  protected async unblock(userId: string): Promise<void> {
    this.unblockError.set(null);
    try {
      await this.blocks.unblock(userId);
    } catch (error) {
      this.unblockError.set(describeWriteError(error, "Couldn't unblock them. Try again."));
    }
  }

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

  /**
   * Own real names, and whether the read succeeded — the same pair, for the
   * same reason. `first_name`/`last_name` carry no select grant either, so they
   * arrive through own_profile_names() rather than on `Profile`, and a failed
   * read must not let Save write blanks over them.
   */
  private readonly ownNames = signal<ProfileNameRow | null>(null);
  private readonly namesLoaded = signal(false);

  protected readonly form = this.fb.nonNullable.group({
    // nonBlank as well as required: '   ' passes required, trims to '' below,
    // and used to reach the database (F-138).
    displayName: [this.authService.profile()?.display_name ?? '', [Validators.required, nonBlankValidator]],
    // Both required here, though the *column* allows an empty last_name: rows
    // predating the column were backfilled by splitting display_name, and a
    // single-token name had no surname to give. The database tolerates that
    // history; the form does not, so a legacy account supplies one the next
    // time it saves. That is the soft migration.
    firstName: ['', [Validators.required, nonBlankValidator, Validators.maxLength(80)]],
    lastName: ['', [Validators.required, nonBlankValidator, Validators.maxLength(80)]],
    // Validated against each provider's published rules, deliberately
    // leniently — see handleProblem(). A handle cannot be *verified* (no API,
    // and a profile fetch is CORS-blocked and unreliable besides), so catching
    // what is provably malformed is the honest half of the job.
    venmoHandle: ['', handleValidator('venmo')],
    cashappHandle: ['', handleValidator('cashapp')],
    paypalHandle: ['', handleValidator('paypal')],
      zelleHandle: ['', zelleValidator()],
  });

  /** The message for a malformed handle, or null. Read by the template. */
  protected handleError(provider: PaymentProvider | 'zelle'): string | null {
    const control = {
      venmo: this.form.controls.venmoHandle,
      cashapp: this.form.controls.cashappHandle,
      paypal: this.form.controls.paypalHandle,
      zelle: this.form.controls.zelleHandle,
    }[provider];
    return control.touched ? (control.errors?.['handle'] as string | undefined) ?? null : null;
  }

  /**
   * The provider's profile page for what is currently typed, or null.
   *
   * The only verification available: the user opens it and sees their own
   * account, or does not. A profile URL rather than a payment URL, so tapping
   * it can never start a transfer to a handle that turns out to be wrong.
   */
  protected testLink(provider: PaymentProvider): string | null {
    const raw = {
      venmo: this.form.controls.venmoHandle,
      cashapp: this.form.controls.cashappHandle,
      paypal: this.form.controls.paypalHandle,
    }[provider].value;
    return handleProblem(provider, raw) ? null : profileUrl(provider, raw);
  }

  protected readonly saving = signal(false);
  protected readonly saved = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly signingOut = signal(false);

  constructor() {
    // Gated re-read on page entry — the Blocked section should reflect a
    // block placed from a trip page moments ago.
    this.blocks.refresh();

    // The form above is seeded from a one-time read, so it is empty whenever
    // this component is constructed before the profile has loaded. `ready`
    // now covers that for route activation (F-132), but the profile signal
    // also changes *after* activation — a periodic TOKEN_REFRESHED re-reads it
    // — and a form built once can't see that. Re-sync only while pristine, so
    // an arriving profile can never overwrite something the user has typed.
    effect(() => {
      const profile = this.authService.profile();
      const handles = this.ownHandles();
      const names = this.ownNames();
      if (!profile || !handles || !names || !this.form.pristine) {
        return;
      }
      this.form.setValue({
        displayName: profile.display_name ?? '',
        firstName: names.first_name ?? '',
        lastName: names.last_name ?? '',
        venmoHandle: handles.venmo_handle ?? '',
        cashappHandle: handles.cashapp_handle ?? '',
        paypalHandle: handles.paypal_handle ?? '',
        zelleHandle: handles.zelle_handle ?? '',
      });
    });

    // One read on open. A failure leaves the handle fields empty rather than
    // blocking the screen — but it must not then be *saved* as a wipe, which
    // is why loadFailed guards the patch in save().
    void this.loadHandles();
    void this.loadNames();
  }

  private async loadHandles(): Promise<void> {
    const row = await this.authService.loadOwnPaymentHandles();
    this.ownHandles.set(
      row ?? { id: '', venmo_handle: null, cashapp_handle: null, paypal_handle: null, zelle_handle: null },
    );
    this.handlesLoaded.set(row !== null);
  }

  private async loadNames(): Promise<void> {
    const row = await this.authService.loadOwnNames();
    this.ownNames.set(row ?? { first_name: '', last_name: '' });
    this.namesLoaded.set(row !== null);
  }

  async save(): Promise<void> {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    const { displayName, firstName, lastName, venmoHandle, cashappHandle, paypalHandle, zelleHandle } =
      this.form.getRawValue();

    this.saving.set(true);
    this.saved.set(false);
    this.error.set(null);

    try {
      await this.authService.updateProfile({
        display_name: displayName.trim(),
        // Guarded the same way as the handles below: only written when the
        // read that populated them succeeded, so a failed load can never save
        // blanks over real names.
        ...(this.namesLoaded()
          ? { first_name: firstName.trim(), last_name: lastName.trim() }
          : {}),
        // Only written when the read that populated them succeeded — see
        // handlesLoaded. Otherwise the name still saves and the handles are
        // left exactly as they are.
        ...(this.handlesLoaded()
          ? {
              venmo_handle: venmoHandle.trim() || null,
              cashapp_handle: cashappHandle.trim() || null,
              paypal_handle: paypalHandle.trim() || null,
              zelle_handle: zelleHandle.trim() || null,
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
    // Push hygiene BEFORE the session ends — the registry delete needs it
    // (WP-A2). Best-effort by design: the register RPC's steal-on-conflict is
    // the load-bearing guarantee for a device that changes hands.
    await this.push.unregisterForSignOut();
    await this.authService.signOut();
    this.router.navigate(['/']);
  }

  // ---- deleting the account (F-243) ---------------------------------------
  //
  // The two-step shape is the one built for experience deletion: a warning that
  // names what happens, then typing the word, then a separate final press. The
  // stakes here are higher — this is the only action in the app that ends a
  // person's access to everything at once — so the same gate is reused rather
  // than a lighter one invented.

  protected readonly deleteOpen = signal(false);
  protected readonly deleteStep = signal<'warn' | 'confirm'>('warn');
  protected readonly deleteTyped = signal('');
  protected readonly deleting = signal(false);
  protected readonly deleteError = signal<string | null>(null);

  protected readonly deleteWordMatches = computed(() => this.deleteTyped().trim().toLowerCase() === 'delete');

  /**
   * The trips that will be destroyed rather than handed on, listed BY NAME in
   * the warning. "Your account is deleted" does not tell someone their solo
   * trip's photos go with it, and that is the part that cannot be undone.
   */
  protected readonly soloExperiences = computed(() => this.accountDeletion.soloOwnedExperiences());

  protected openDelete(): void {
    this.deleteOpen.set(true);
    this.deleteStep.set('warn');
    this.deleteTyped.set('');
    this.deleteError.set(null);
  }

  protected closeDelete(): void {
    this.deleteOpen.set(false);
    this.deleteStep.set('warn');
    this.deleteTyped.set('');
  }

  protected proceedToFinalConfirmation(): void {
    if (this.deleteWordMatches()) {
      this.deleteStep.set('confirm');
    }
  }

  async deleteAccount(): Promise<void> {
    // Both gates re-checked here rather than trusted from the template: this is
    // the call that cannot be taken back, and a disabled button is a UI state
    // rather than a guarantee.
    if (this.deleting() || !this.deleteWordMatches() || this.deleteStep() !== 'confirm') {
      return;
    }

    this.deleting.set(true);
    this.deleteError.set(null);

    try {
      await this.accountDeletion.deleteAccount();
      this.router.navigate(['/']);
    } catch {
      // Deliberately one message. The failure modes (a storage sweep that could
      // not finish, a refused RPC) are not distinguishable to the user and are
      // not separately actionable — and nothing has been deleted that would
      // make retrying unsafe.
      this.deleteError.set("Couldn't delete your account. Nothing was changed — check your connection and try again.");
      this.deleting.set(false);
    }
  }
}
