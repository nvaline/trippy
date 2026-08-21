import { BlocksService } from '../friends/blocks.service';
import { blocksServiceStub, pushServiceStub } from '../../testing/store-stubs';
import { PushService } from '../core/push.service';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ProfileComponent } from './profile.component';
import { AuthService } from '../core/auth.service';
import { ThemeService } from '../core/theme.service';

/**
 * The change-password form, submitted in states it refuses. Registered against
 * this file in `scripts/form-contract.test.mjs`.
 *
 * It is the only form in the app whose fields a user **cannot see** while
 * typing, so losing them to a reset is uniquely expensive — there is nothing on
 * screen to retype from — and it is the only one where a refusal has two very
 * different causes that must not be confused: the *form* refusing (too short,
 * blank, mismatched) and the *server* refusing (wrong current password). The
 * second must not clear the first.
 *
 * The old profile-save and payment-handle rejection cases that used to live
 * here moved to `profile-name-sheet.spec.ts` and `profile-handle-rows.spec.ts`
 * with the profile redesign — there is no longer one shared submit to test
 * against, and each surface's own rejected-save contract is stronger for being
 * scoped to just that field.
 */
describe('profile — the password form, refused', () => {
  let fixture: ComponentFixture<ProfileComponent>;
  let passwordChanges: string[][];
  let changePasswordError: Error | null;

  function field(id: string): HTMLInputElement {
    return fixture.nativeElement.querySelector(`#${id}`);
  }

  function type(id: string, value: string): void {
    const input = field(id);
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  function messages(): string[] {
    return Array.from(fixture.nativeElement.querySelectorAll('[role="alert"]')).map((p) =>
      (p as HTMLElement).textContent!.trim(),
    );
  }

  async function submit(): Promise<void> {
    fixture.nativeElement.querySelector('#currentPassword').closest('form').dispatchEvent(new Event('submit'));
    await fixture.whenStable();
    fixture.detectChanges();
  }

  function openSheet(): void {
    (Array.from(fixture.nativeElement.querySelectorAll('button')) as HTMLButtonElement[])
      .find((b) => b.textContent?.includes('Change your password'))!
      .click();
    fixture.detectChanges();
  }

  beforeEach(async () => {
    passwordChanges = [];
    changePasswordError = null;

    await TestBed.configureTestingModule({
      imports: [ProfileComponent],
      providers: [
        { provide: PushService, useValue: pushServiceStub() },
        { provide: BlocksService, useValue: blocksServiceStub() },
        provideRouter([]),
        {
          provide: AuthService,
          useValue: {
            session: signal({ user: { email: 'me@example.com' } }),
            profile: signal({ display_name: 'Dana', avatar_url: null }),
            loadOwnPaymentHandles: () =>
              Promise.resolve({ id: 'me', venmo_handle: null, cashapp_handle: null, paypal_handle: null, zelle_handle: null }),
            loadOwnNames: () => Promise.resolve({ first_name: 'Real', last_name: 'Name' }),
            updateProfile: () => Promise.resolve(),
            uploadAvatar: () => Promise.resolve(),
            signOut: () => Promise.resolve(),
            changePassword: (current: string, next: string) => {
              passwordChanges.push([current, next]);
              return changePasswordError ? Promise.reject(changePasswordError) : Promise.resolve();
            },
          },
        },
        {
          provide: ThemeService,
          useValue: { preference: signal('system'), setPreference: jasmine.createSpy('setPreference') },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ProfileComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    openSheet();
  });

  it('refuses an empty form with a message on the field that can be filled', async () => {
    await submit();

    expect(passwordChanges).toEqual([]);
    expect(messages()).toContain('Enter your current password.');
  });

  it('refuses a too-short current password without calling the server', async () => {
    // The one that would slip through if the gate were the only guard: with
    // the new fields disabled, Angular drops them from the group's validity,
    // so `currentPassword`'s own minLength is what keeps the form invalid.
    type('currentPassword', 'short');
    await submit();

    expect(passwordChanges).toEqual([]);
    expect(messages()).toContain('Enter your current password.');
    expect(field('currentPassword').value).toBe('short');
  });

  it('refuses a short new password without discarding any entry', async () => {
    type('currentPassword', 'my-real-password');
    type('newPassword', 'short');
    type('confirmPassword', 'short');
    await submit();

    expect(passwordChanges).toEqual([]);
    expect(messages()).toContain('At least 8 characters.');
    expect(field('currentPassword').value).toBe('my-real-password');
    expect(field('newPassword').value).toBe('short');
  });

  it('refuses two new passwords that do not match, and says which rule broke', async () => {
    type('currentPassword', 'my-real-password');
    type('newPassword', 'long-enough-password');
    type('confirmPassword', 'long-enough-passward');
    await submit();

    expect(passwordChanges).toEqual([]);
    expect(messages()).toContain("These don't match.");
    // Both survive: the typo could be in either box, and neither is readable.
    expect(field('newPassword').value).toBe('long-enough-password');
    expect(field('confirmPassword').value).toBe('long-enough-passward');
  });

  it('refuses an empty confirmation with its own message, not a mismatch', async () => {
    type('currentPassword', 'my-real-password');
    type('newPassword', 'long-enough-password');
    await submit();

    expect(passwordChanges).toEqual([]);
    expect(messages()).toContain('Type the new password again.');
    expect(messages()).not.toContain("These don't match.");
  });

  it('keeps all three entries when the *server* rejects the current password', async () => {
    // A different kind of refusal, and the one where a reset is worst: the form
    // was valid, so the user has no reason to expect to retype anything — and
    // this is the only place a wrong current password can be discovered.
    changePasswordError = new Error('Invalid login credentials');
    type('currentPassword', 'wrong-but-long');
    type('newPassword', 'long-enough-password');
    type('confirmPassword', 'long-enough-password');
    await submit();

    expect(passwordChanges).toEqual([['wrong-but-long', 'long-enough-password']]);
    expect(messages().length).toBeGreaterThan(0);
    expect(field('currentPassword').value).toBe('wrong-but-long');
    expect(field('newPassword').value).toBe('long-enough-password');
    expect(field('confirmPassword').value).toBe('long-enough-password');
  });

  it('clears every field only on success', async () => {
    type('currentPassword', 'my-real-password');
    type('newPassword', 'long-enough-password');
    type('confirmPassword', 'long-enough-password');
    await submit();

    expect(passwordChanges).toEqual([['my-real-password', 'long-enough-password']]);
    // Here a reset is correct: leaving a password on screen after a successful
    // change is the actual hazard.
    expect(field('currentPassword').value).toBe('');
    expect(field('newPassword').value).toBe('');
    expect(field('confirmPassword').value).toBe('');
  });
});
