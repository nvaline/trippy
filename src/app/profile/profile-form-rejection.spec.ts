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
 * The change-password form, submitted in states it refuses.
 *
 * It is the only form in the app whose fields a user **cannot see** while
 * typing, so losing them to a reset is uniquely expensive — there is nothing
 * on screen to retype from — and it is the only one where a refusal has two
 * very different causes that must not be confused: the *form* refusing (too
 * short, blank) and the *server* refusing (wrong current password). The
 * second must not clear the first.
 *
 * The old profile-save and payment-handle rejection cases that used to live
 * here moved to `profile-name-sheet.spec.ts` and `profile-handle-rows.spec.ts`
 * with this redesign — there is no longer one shared submit to test against,
 * and each surface's own rejected-save contract is stronger for being scoped
 * to just that field.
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
    fixture.nativeElement.querySelector('form').dispatchEvent(new Event('submit'));
    await fixture.whenStable();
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
  });

  it('refuses an empty form with a message on each field', async () => {
    await submit();

    expect(passwordChanges).toEqual([]);
    expect(messages()).toContain('Enter your current password.');
    expect(messages()).toContain('At least 8 characters.');
  });

  it('refuses a short new password without discarding the current one', async () => {
    // Nothing is readable on this screen — both inputs are type="password" —
    // so a cleared field cannot be recovered by looking at it.
    type('currentPassword', 'my-real-password');
    type('newPassword', 'short');
    await submit();

    expect(passwordChanges).toEqual([]);
    expect(field('currentPassword').value).toBe('my-real-password');
    expect(field('newPassword').value).toBe('short');
  });

  it('keeps both entries when the *server* rejects the current password', async () => {
    // A different kind of refusal, and the one where a reset is worst: the
    // form was valid, so the user has no reason to expect to retype anything.
    changePasswordError = new Error('Invalid login credentials');
    type('currentPassword', 'wrong-password');
    type('newPassword', 'long-enough-password');
    await submit();

    expect(passwordChanges).toEqual([['wrong-password', 'long-enough-password']]);
    expect(messages().length).toBeGreaterThan(0);
    expect(field('currentPassword').value).toBe('wrong-password');
    expect(field('newPassword').value).toBe('long-enough-password');
  });

  it('clears both fields only on success', async () => {
    type('currentPassword', 'my-real-password');
    type('newPassword', 'long-enough-password');
    await submit();

    expect(passwordChanges).toEqual([['my-real-password', 'long-enough-password']]);
    // Here a reset is correct: leaving a password on screen after a
    // successful change is the actual hazard.
    expect(field('currentPassword').value).toBe('');
    expect(field('newPassword').value).toBe('');
  });
});
