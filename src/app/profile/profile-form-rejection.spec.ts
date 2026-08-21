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
 * The password sheet's two forms, submitted in states they refuse. Both are
 * registered in `scripts/form-contract.test.mjs` against this file.
 *
 * They are the only forms in the app whose fields a user **cannot see** while
 * typing, so losing them to a reset is uniquely expensive — there is nothing on
 * screen to retype from — and they are the only ones where a refusal has two
 * very different causes that must not be confused: the *form* refusing (too
 * short, blank, mismatched) and the *server* refusing (wrong current password).
 * The second must not clear the first.
 *
 * The old profile-save and payment-handle rejection cases that used to live
 * here moved to `profile-name-sheet.spec.ts` and `profile-handle-rows.spec.ts`
 * with the profile redesign — there is no longer one shared submit to test
 * against, and each surface's own rejected-save contract is stronger for being
 * scoped to just that field.
 */
describe('profile — the password forms, refused', () => {
  let fixture: ComponentFixture<ProfileComponent>;
  let passwordChanges: string[][];
  let verifiedWith: string[];
  let changePasswordError: Error | null;
  let verifyError: Error | null;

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

  async function submitFrom(id: string): Promise<void> {
    fixture.nativeElement.querySelector(`#${id}`).closest('form').dispatchEvent(new Event('submit'));
    await fixture.whenStable();
    fixture.detectChanges();
  }

  function openSheet(): void {
    (Array.from(fixture.nativeElement.querySelectorAll('button')) as HTMLButtonElement[])
      .find((b) => b.textContent?.includes('Change your password'))!
      .click();
    fixture.detectChanges();
  }

  async function unlock(): Promise<void> {
    type('currentPassword', 'my-real-password');
    await submitFrom('currentPassword');
  }

  beforeEach(async () => {
    passwordChanges = [];
    verifiedWith = [];
    changePasswordError = null;
    verifyError = null;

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
            verifyCurrentPassword: (current: string) => {
              verifiedWith.push(current);
              return verifyError ? Promise.reject(verifyError) : Promise.resolve();
            },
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

  it('refuses an empty current password rather than calling the server', async () => {
    await submitFrom('currentPassword');

    expect(verifiedWith).toEqual([]);
    expect(messages()).toContain('Enter your current password.');
  });

  it('keeps the typed current password when the server rejects it', async () => {
    // The one place a reset is worst: the form was valid, so the user has no
    // reason to expect to retype anything — and cannot read what they typed.
    verifyError = new Error('Invalid login credentials');
    await unlock();

    expect(verifiedWith).toEqual(['my-real-password']);
    expect(messages().length).toBeGreaterThan(0);
    expect(field('currentPassword').value).toBe('my-real-password');
  });

  it('refuses a short new password without discarding either entry', async () => {
    await unlock();
    type('newPassword', 'short');
    type('confirmPassword', 'short');
    await submitFrom('newPassword');

    expect(passwordChanges).toEqual([]);
    expect(messages()).toContain('At least 8 characters.');
    expect(field('newPassword').value).toBe('short');
    expect(field('confirmPassword').value).toBe('short');
  });

  it('refuses two new passwords that do not match, and says which rule broke', async () => {
    await unlock();
    type('newPassword', 'long-enough-password');
    type('confirmPassword', 'long-enough-passward');
    await submitFrom('newPassword');

    expect(passwordChanges).toEqual([]);
    expect(messages()).toContain("These don't match.");
    // Both survive: the typo could be in either box, and neither is readable.
    expect(field('newPassword').value).toBe('long-enough-password');
    expect(field('confirmPassword').value).toBe('long-enough-passward');
  });

  it('refuses an empty confirmation with its own message, not a mismatch', async () => {
    await unlock();
    type('newPassword', 'long-enough-password');
    await submitFrom('newPassword');

    expect(passwordChanges).toEqual([]);
    expect(messages()).toContain('Type the new password again.');
    expect(messages()).not.toContain("These don't match.");
  });

  it('keeps both new entries when the server rejects the change', async () => {
    changePasswordError = new Error('Invalid login credentials');
    await unlock();
    type('newPassword', 'long-enough-password');
    type('confirmPassword', 'long-enough-password');
    await submitFrom('newPassword');

    expect(passwordChanges).toEqual([['my-real-password', 'long-enough-password']]);
    expect(messages().length).toBeGreaterThan(0);
    expect(field('newPassword').value).toBe('long-enough-password');
    expect(field('confirmPassword').value).toBe('long-enough-password');
  });

  it('clears everything only on success', async () => {
    await unlock();
    type('newPassword', 'long-enough-password');
    type('confirmPassword', 'long-enough-password');
    await submitFrom('newPassword');

    expect(passwordChanges).toEqual([['my-real-password', 'long-enough-password']]);
    // Here a reset is correct: leaving a password on screen — or in a control
    // — after a successful change is the actual hazard.
    expect(field('newPassword')).toBeNull();
    expect(field('currentPassword').value).toBe('');
  });
});
