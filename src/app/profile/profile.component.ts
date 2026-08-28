import { ChangeDetectionStrategy, Component, Injector, computed, effect, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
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
import { DemoService } from '../core/demo.service';
import { DEMO_REFUSAL } from '../core/demo-requests';
import { ModalDirective } from '../shared/modal.directive';
import { AccountDeletionService } from './account-deletion.service';
import { ThemeService, type ThemePreference } from '../core/theme.service';
import { initialsForName } from '../dashboard/experience';
import { handleProblem, profileUrl, zelleContactProblem, type PaymentProvider } from '../experiences/expenses/payment-links';
import { BlocksService } from '../friends/blocks.service';

type HandleProvider = PaymentProvider | 'zelle';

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
 * so it gets its own validator instead of a PaymentProvider entry — that
 * union means "a provider we can build a payment URL for", and Zelle is not one.
 */
function zelleValidator(): ValidatorFn {
  return (control: AbstractControl): ValidationErrors | null => {
    const problem = zelleContactProblem(control.value as string);
    return problem ? { handle: problem } : null;
  };
}

const HANDLE_COLUMN: Record<HandleProvider, keyof PaymentHandleRow> = {
  venmo: 'venmo_handle',
  cashapp: 'cashapp_handle',
  paypal: 'paypal_handle',
  zelle: 'zelle_handle',
};

/**
 * The two new-password fields must match character for character.
 *
 * On the GROUP rather than on the confirm control, because a mismatch is a
 * relationship between two values: a validator attached to one field re-runs
 * only when *that* field changes, so editing the first box would leave a stale
 * "these don't match" sitting under the second, or a stale absence of one.
 *
 * An empty confirm field returns null rather than a mismatch — its own
 * `required` already owns that case, and reporting both would put two messages
 * under one empty box.
 */
function passwordsMatchValidator(group: AbstractControl): ValidationErrors | null {
  const password = group.get('password')?.value as string;
  const confirmPassword = group.get('confirmPassword')?.value as string;
  if (!confirmPassword) {
    return null;
  }
  return password === confirmPassword ? null : { passwordMismatch: true };
}

/** "Alex Riviera" from first + last, trimmed — the name sheet's live suggestion. */
function suggestedName(first: string, last: string): string {
  return `${first} ${last}`.trim();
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

  // ---- blocked people ------------------------------------------------------
  //
  // Its own sheet, like Appearance and Password: the list used to sit open at
  // the bottom of the profile, where its explanatory paragraph was the largest
  // block of text on a screen most people open to change a payment handle.

  protected readonly blockedSheetOpen = signal(false);

  /**
   * The row's subtitle, which is the whole risk of collapsing a list into a
   * row: it now answers "how many" from the profile screen, where the list
   * itself used to be the answer.
   *
   * So it says what is *known*. An in-flight or failed read rendering as
   * "Nobody blocked" is the one wrong answer available here — it describes the
   * list as empty when the app has no idea whether it is (F-218, F-229), and
   * `BlocksService` deliberately keeps its previous list on a failed refresh
   * rather than emptying it, so the signal alone cannot be read as truth.
   */
  protected readonly blockedSummary = computed(() => {
    if (this.blocks.loadFailed()) {
      return "Couldn't load this list";
    }
    if (this.blocks.loading()) {
      return 'Checking…';
    }
    const count = this.blocks.blocked().length;
    if (count === 0) {
      return 'Nobody blocked';
    }
    return count === 1 ? '1 person' : `${count} people`;
  });

  protected openBlockedSheet(): void {
    this.unblockError.set(null);
    // Someone opening this list wants today's answer — a block placed from a
    // trip's members sheet minutes ago has to show. Gated, so opening and
    // closing it repeatedly is not a fetch storm.
    this.blocks.refresh();
    this.blockedSheetOpen.set(true);
  }

  protected closeBlockedSheet(): void {
    this.blockedSheetOpen.set(false);
    this.unblockError.set(null);
  }

  /** The failed-read retry. Ungated, unlike `refresh()` — a user pressing this is the signal. */
  protected retryBlocked(): void {
    void this.blocks.load();
  }

  protected readonly themeOptions: { value: ThemePreference; label: string }[] = [
    { value: 'light', label: 'Light' },
    { value: 'dark', label: 'Dark' },
    { value: 'trippy', label: 'Trippy' },
    { value: 'system', label: 'System' },
  ];

  /** The current theme's label for the Appearance row — Trippy renders its own gradient text instead. */
  protected themeLabel(): string {
    return this.themeOptions.find((option) => option.value === this.themeService.preference())?.label ?? '';
  }

  protected readonly email = this.authService.session()?.user.email ?? '';

  protected readonly displayName = computed(() => this.authService.profile()?.display_name ?? '');

  protected readonly avatarUrl = computed(() => this.authService.profile()?.avatar_url ?? null);

  protected readonly initials = computed(() => {
    const name = this.displayName();
    return name ? initialsForName(name) : '';
  });

  protected readonly uploadingAvatar = signal(false);
  protected readonly avatarError = signal<string | null>(null);
  private readonly demo = inject(DemoService);

  /**
   * Typographic brand marks (letter on tint) — no image assets. PayPal gets a
   * visibly different blue from Venmo's so the two don't read as the same
   * mark; Zelle's purple matches its real brand color.
   */
  protected readonly handleProviders: {
    id: HandleProvider;
    label: string;
    mark: string;
    markClasses: string;
    placeholder: string;
  }[] = [
    { id: 'venmo', label: 'Venmo', mark: 'V', markClasses: 'bg-sky-500/15 text-sky-500', placeholder: '@your-venmo' },
    {
      id: 'cashapp',
      label: 'Cash App',
      mark: '$',
      markClasses: 'bg-emerald-500/15 text-emerald-500',
      placeholder: '$your-cashtag',
    },
    {
      id: 'paypal',
      label: 'PayPal',
      mark: 'P',
      markClasses: 'bg-blue-700/15 text-blue-600 dark:text-blue-400',
      placeholder: 'your-paypal.me',
    },
    {
      id: 'zelle',
      label: 'Zelle',
      mark: 'Z',
      markClasses: 'bg-violet-500/15 text-violet-500',
      placeholder: 'you@example.com or 555-123-4567',
    },
  ];

  /**
   * Own payment handles, read once when this screen opens.
   *
   * Not on `Profile`: since F-186 the columns carry no select grant and come
   * back through payment_handles_for(). Null means "not loaded yet". Updated
   * locally (not re-fetched) after a successful row save, since updateProfile
   * only republishes the Profile signal — it has no idea this row exists.
   */
  private readonly ownHandles = signal<PaymentHandleRow | null>(null);

  /**
   * False when the handle read failed, as opposed to returning no handles.
   *
   * Gates every row's edit affordance: a failed read means we don't actually
   * know whether a handle is set, so autosaving over it would risk silently
   * replacing a real value nobody has actually seen fail.
   */
  protected readonly handlesLoaded = signal(false);

  /**
   * Own real names, and whether the read succeeded — the same pair, for the
   * same reason. `first_name`/`last_name` carry no select grant either, so they
   * arrive through own_profile_names() rather than on `Profile`.
   */
  private readonly ownNames = signal<ProfileNameRow | null>(null);
  protected readonly namesLoaded = signal(false);

  protected readonly namesAvailable = computed(() => {
    const names = this.ownNames();
    return this.namesLoaded() && !!names?.first_name && !!names?.last_name;
  });

  protected readonly fullName = computed(() => {
    const names = this.ownNames();
    return names ? suggestedName(names.first_name, names.last_name) : '';
  });

  constructor() {
    // Gated re-read on page entry — the Blocked section should reflect a
    // block placed from a trip page moments ago.
    this.blocks.refresh();

    void this.loadHandles();
    void this.loadNames();

    // Any real emission (never fires for the {emitEvent:false} seed/suggest/
    // chip writes below) means the user typed for real — stop auto-following.
    effect(() => {
      if (this.displayNameTyped() !== undefined) {
        this.displayNameDirty.set(true);
      }
    });

    // Live-follows first/last until the user opts out (above). Also
    // {emitEvent:false}, so this can never itself be mistaken for typing.
    effect(() => {
      // Read only to establish the dependency that re-runs this on typing —
      // the suggestion itself is computed from .value directly (below), not
      // from these, because {emitEvent:false} seeds (a fresh sheet open)
      // never reach them: whichever of the two fields wasn't just typed into
      // would otherwise still read its pre-seed value here.
      this.firstNameLive();
      this.lastNameLive();
      if (this.displayNameDirty()) {
        return;
      }
      const first = this.nameForm.controls.firstName.value;
      const last = this.nameForm.controls.lastName.value;
      this.nameForm.controls.displayName.setValue(suggestedName(first, last), { emitEvent: false });
    });

    // The password gate. A real `disabled` control state rather than a
    // `[disabled]` binding: reactive forms own that property, and the binding
    // both warns and leaves `control.disabled` disagreeing with the DOM.
    //
    // `{emitEvent: false}` because the only thing listening is
    // currentPasswordLive, which watches a control this never touches — so an
    // emission here would be pure noise, and the day something else listens it
    // would be a loop.
    effect(() => {
      const unlocked = this.newPasswordUnlocked();
      for (const control of [this.passwordForm.controls.password, this.passwordForm.controls.confirmPassword]) {
        if (unlocked) {
          control.enable({ emitEvent: false });
        } else {
          // Values are kept, not cleared: shortening the current password by a
          // keystroke must not destroy a new password already typed.
          control.disable({ emitEvent: false });
        }
      }
    });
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

  async onAvatarSelected(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) {
      return;
    }
    // Demo mode: refused before the image is downscaled or uploaded — the
    // storage policy would refuse the upload anyway; this is the sentence.
    if (this.demo.isDemo()) {
      this.avatarError.set(DEMO_REFUSAL);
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

  // ---- payment handles: one row open for editing at a time, autosaved on blur ----
  //
  // Each row shows the DB-sourced value (ownHandles) while collapsed; only the
  // currently open row reads from handleDraft, a single reusable control rather
  // than four named ones, since only one row is ever editable at once.

  protected readonly editingHandle = signal<HandleProvider | null>(null);
  protected readonly handleDraft = this.fb.nonNullable.control('');
  protected readonly handleSaving = signal(false);
  protected readonly handleSaveError = signal<string | null>(null);

  protected handleValue(provider: HandleProvider): string | null {
    return this.ownHandles()?.[HANDLE_COLUMN[provider]] ?? null;
  }

  protected openHandleEditor(provider: HandleProvider): void {
    // The validator is swapped per open rather than kept static, since this
    // one control stands in for whichever of the four rows is currently
    // being edited — Zelle's rules are not the other three's.
    this.handleDraft.setValidators(provider === 'zelle' ? zelleValidator() : handleValidator(provider));
    this.handleDraft.setValue(this.handleValue(provider) ?? '');
    this.handleDraft.markAsPristine();
    this.handleDraft.markAsUntouched();
    this.handleSaveError.set(null);
    this.editingHandle.set(provider);
  }

  protected closeHandleEditor(): void {
    this.editingHandle.set(null);
    this.handleSaveError.set(null);
  }

  /** The message for a malformed draft, or null. Read by the template. */
  protected handleDraftError(): string | null {
    return this.handleDraft.touched ? ((this.handleDraft.errors?.['handle'] as string | undefined) ?? null) : null;
  }

  /**
   * The provider's profile page for what is currently typed, or null.
   *
   * The only verification available: the user opens it and sees their own
   * account, or does not. A profile URL rather than a payment URL, so tapping
   * it can never start a transfer to a handle that turns out to be wrong.
   * Zelle has no such page — see payment-links.ts.
   */
  protected handleDraftTestLink(): string | null {
    const provider = this.editingHandle();
    if (!provider || provider === 'zelle' || this.handleDraft.invalid) {
      return null;
    }
    return profileUrl(provider, this.handleDraft.value);
  }

  protected async saveHandleDraft(): Promise<void> {
    const provider = this.editingHandle();
    if (!provider) {
      return;
    }
    this.handleDraft.markAsTouched();
    if (this.handleDraft.invalid) {
      // Stays open with the typed value and the error visible — no save.
      return;
    }

    this.handleSaving.set(true);
    this.handleSaveError.set(null);

    const value = this.handleDraft.value.trim() || null;
    try {
      await this.authService.updateProfile({ [HANDLE_COLUMN[provider]]: value });
      // updateProfile only republishes Profile, which doesn't carry this
      // column — reflect the save locally so the collapsed row shows it now.
      this.ownHandles.update((handles) => (handles ? { ...handles, [HANDLE_COLUMN[provider]]: value } : handles));
      this.editingHandle.set(null);
    } catch (err) {
      // Left open deliberately: a rejected save should not look like a
      // successful one, and the typed value is exactly what to retry with.
      this.handleSaveError.set(describeWriteError(err, "Couldn't save that. Try again."));
    } finally {
      this.handleSaving.set(false);
    }
  }

  // ---- name editor sheet ---------------------------------------------------
  //
  // first_name has a DB not-blank check; last_name does not (a pre-migration
  // single-token name had no surname to give, and the column tolerates that
  // history). The form mirrors exactly that asymmetry rather than requiring
  // both, which is what the flat form did before this redesign.

  protected readonly nameSheetOpen = signal(false);
  protected readonly nameForm = this.fb.nonNullable.group({
    firstName: ['', [Validators.required, nonBlankValidator, Validators.maxLength(50)]],
    lastName: ['', [Validators.maxLength(50)]],
    displayName: ['', [Validators.required, nonBlankValidator, Validators.maxLength(50)]],
  });
  protected readonly savingName = signal(false);
  protected readonly nameSheetError = signal<string | null>(null);

  /**
   * True once the user has directly changed the display name, at which point
   * the auto-suggest effect below stops following first/last. Driven by
   * `displayName.valueChanges` rather than a template (input) handler: every
   * programmatic write to this control (the sheet's own seed, the
   * auto-suggest patch, the "Use First Last" chip) passes `{emitEvent:
   * false}`, so only genuine typing ever reaches this signal — one
   * mechanism, not a parallel DOM listener that could drift from it.
   * `toSignal` with no initialValue starts `undefined`, which is what lets
   * the effect below tell "never emitted" apart from "emitted an empty
   * string" on its first run.
   */
  private readonly displayNameTyped = toSignal(this.nameForm.controls.displayName.valueChanges);
  protected readonly displayNameDirty = signal(false);

  private readonly firstNameLive = toSignal(this.nameForm.controls.firstName.valueChanges, { initialValue: '' });
  private readonly lastNameLive = toSignal(this.nameForm.controls.lastName.valueChanges, { initialValue: '' });

  protected openNameSheet(): void {
    const names = this.ownNames();
    const currentFirst = names?.first_name ?? '';
    const currentLast = names?.last_name ?? '';
    const currentDisplay = this.authService.profile()?.display_name ?? '';

    this.nameForm.setValue(
      { firstName: currentFirst, lastName: currentLast, displayName: currentDisplay },
      { emitEvent: false },
    );
    this.nameForm.markAsPristine();
    this.nameForm.markAsUntouched();

    // Recomputed fresh on every open, not carried over from the last time the
    // sheet was closed — this component stays alive across @if toggles, so
    // nothing resets this signal for free (compare openDelete() below).
this.displayNameDirty.set(currentDisplay !== suggestedName(currentFirst, currentLast));
    this.nameSheetError.set(null);
    this.nameSheetOpen.set(true);
  }

  protected closeNameSheet(): void {
    this.nameSheetOpen.set(false);
  }

  protected useFullNameSuggestion(): void {
    const suggestion = suggestedName(this.nameForm.controls.firstName.value, this.nameForm.controls.lastName.value);
    this.nameForm.controls.displayName.setValue(suggestion, { emitEvent: false });
    // An explicit user action, not typing — but it still opts out of further
    // auto-following, the same as if they had typed it themselves.
    this.displayNameDirty.set(true);
  }

  /** Shown only once first+last are both filled and differ from the current display value. */
  protected showFullNameChip(): boolean {
    const first = this.nameForm.controls.firstName.value.trim();
    const last = this.nameForm.controls.lastName.value.trim();
    if (!first || !last) {
      return false;
    }
    return suggestedName(first, last) !== this.nameForm.controls.displayName.value;
  }

  /** The live preview row's initials, from whatever is currently typed. */
  protected initialsForPreview(): string {
    return initialsForName(this.nameForm.controls.displayName.value);
  }

  protected async saveNameSheet(): Promise<void> {
    if (this.nameForm.invalid) {
      this.nameForm.markAllAsTouched();
      return;
    }
    // The sheet can be opened before own_profile_names() resolves — the
    // fields would then be seeded blank, and sending that would overwrite a
    // real first/last name with nothing. Re-checked here rather than only
    // gating the button, the same as deleteAccount()'s own re-checked gates.
    if (!this.namesLoaded()) {
      this.nameSheetError.set('Still loading your name — try again in a moment.');
      return;
    }

    const { firstName, lastName, displayName } = this.nameForm.getRawValue();

    this.savingName.set(true);
    this.nameSheetError.set(null);

    try {
      await this.authService.updateProfile({
        display_name: displayName.trim(),
        first_name: firstName.trim(),
        last_name: lastName.trim(),
      });
      // Reflect locally: own_profile_names() isn't re-fetched on every save,
      // and the payment-handle rows' "matches First Last" line reads this.
      this.ownNames.set({ first_name: firstName.trim(), last_name: lastName.trim() });
      this.nameSheetOpen.set(false);
    } catch (err) {
      // Left open: the sheet's fields already hold exactly what was typed,
      // nothing to preserve beyond not closing over a failure.
      this.nameSheetError.set(describeWriteError(err, "Couldn't save your name. Try again."));
    } finally {
      this.savingName.set(false);
    }
  }

  // ---- theme picker sheet --------------------------------------------------

  protected readonly themeSheetOpen = signal(false);

  protected openThemeSheet(): void {
    this.themeSheetOpen.set(true);
  }

  protected closeThemeSheet(): void {
    this.themeSheetOpen.set(false);
  }

  // ---- password sheet ------------------------------------------------------
  //
  // Its own surface, like the theme picker: a full-height sheet reached from a
  // row rather than a form sitting open at the bottom of the profile. Two
  // steps, because the current password is a gate rather than just another
  // field — prove it first, then the new-password fields appear.
  //
  // The gate is verified against the server rather than merely being non-empty,
  // so a wrong password is reported before the user fills in two more fields
  // they cannot read back. It costs one extra auth request per password change,
  // which is a rare action.

  protected readonly passwordSheetOpen = signal(false);

  /**
   * `currentPassword` carries the same minimum as the new one, and that is
   * load-bearing rather than decorative.
   *
   * The two new fields are **disabled** until the current password is at least
   * that long, and Angular excludes a disabled control from its group's
   * validity — so without this validator the form would be *valid* while the
   * new-password fields sat disabled and empty, and submitting would call
   * `changePassword` with nothing to change it to. The gate and this validator
   * are one mechanism; removing either alone breaks the other.
   *
   * It cannot lock anyone out: signup and password reset both enforce
   * `MIN_PASSWORD_LENGTH` too, so no account can hold a password shorter than
   * the gate. If that constant is ever *raised* above what the dashboard
   * enforces, this is where it starts refusing people who did nothing wrong.
   */
  protected readonly passwordForm = this.fb.nonNullable.group(
    {
      currentPassword: ['', [Validators.required, Validators.minLength(MIN_PASSWORD_LENGTH)]],
      password: ['', [Validators.required, Validators.minLength(MIN_PASSWORD_LENGTH)]],
      confirmPassword: ['', [Validators.required]],
    },
    { validators: passwordsMatchValidator },
  );

  private readonly currentPasswordLive = toSignal(this.passwordForm.controls.currentPassword.valueChanges, {
    initialValue: '',
  });

  /**
   * Whether the new-password fields accept input yet. Length only — this is a
   * *shape* check, not a claim that the password is right; that is settled by
   * the server on submit, and saying "confirmed" here would be a lie the app
   * cannot back up.
   */
  protected readonly newPasswordUnlocked = computed(() => this.currentPasswordLive().length >= MIN_PASSWORD_LENGTH);

  protected readonly changingPassword = signal(false);
  protected readonly passwordChanged = signal(false);
  protected readonly passwordError = signal<string | null>(null);

  protected openPasswordSheet(): void {
    this.resetPasswordSheet();
    this.passwordSheetOpen.set(true);
  }

  protected closePasswordSheet(): void {
    this.passwordSheetOpen.set(false);
    // Cleared on the way out, not only the way in: the form holds plaintext
    // passwords for as long as the sheet is open, and leaving them in a control
    // of a still-mounted profile page after the user walks away is the one
    // hazard this surface actually carries. openPasswordSheet() resets too, so
    // a reopen is clean either way — the two resets answer different questions.
    this.resetPasswordSheet();
  }

  private resetPasswordSheet(): void {
    this.passwordForm.reset();
    this.passwordError.set(null);
    this.passwordChanged.set(false);
  }

  async changePassword(): Promise<void> {
    if (this.passwordForm.invalid) {
      this.passwordForm.markAllAsTouched();
      return;
    }

    this.changingPassword.set(true);
    this.passwordChanged.set(false);
    this.passwordError.set(null);

    // Raw, because the two new controls are disabled whenever the gate is shut
    // and `value` would omit them. The `invalid` check above is what guarantees
    // they are open and filled by the time we read them.
    const { currentPassword, password } = this.passwordForm.getRawValue();

    try {
      await this.authService.changePassword(currentPassword, password);
      // Only on success: a refusal must leave every field exactly as typed,
      // and none of the three is readable on screen (F-239).
      this.passwordForm.reset();
      this.passwordChanged.set(true);
    } catch (err) {
      // Including a wrong current password, which the server is the first thing
      // to notice — the gate above only ever checked how long it was.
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

  protected readonly signingOut = signal(false);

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
    // Demo mode: delete_my_account() refuses the shared account by name, and
    // the interceptor never sends the call; this is the sentence in place.
    if (this.demo.isDemo()) {
      this.deleteError.set(DEMO_REFUSAL);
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
