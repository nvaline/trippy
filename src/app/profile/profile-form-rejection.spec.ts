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
 * The profile screen's two forms, submitted in states they refuse.
 *
 * The change-password form is the one worth the most here. It is the only form
 * in the app whose fields a user **cannot see** while typing, so losing them to
 * a reset is uniquely expensive — there is nothing on screen to retype from —
 * and it is the only one where a refusal has two very different causes that must
 * not be confused: the *form* refusing (too short, blank) and the *server*
 * refusing (wrong current password). The second must not clear the first.
 */
describe('profile forms — what happens when the entry is refused', () => {
  let fixture: ComponentFixture<ProfileComponent>;
  let saved: unknown[];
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

  /** `which`: 0 is the profile form, 1 the password form — document order. */
  async function submit(which: 0 | 1): Promise<void> {
    const forms = fixture.nativeElement.querySelectorAll('form');
    forms[which].dispatchEvent(new Event('submit'));
    await fixture.whenStable();
    fixture.detectChanges();
  }

  beforeEach(async () => {
    saved = [];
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
            profile: signal({ display_name: 'Dana', username: 'dana', avatar_url: null }),
            loadOwnPaymentHandles: () =>
              Promise.resolve({ id: 'me', venmo_handle: null, cashapp_handle: null, paypal_handle: null }),
            loadOwnNames: () => Promise.resolve({ first_name: 'Real', last_name: 'Name' }),
            updateProfile: (input: unknown) => {
              saved.push(input);
              return Promise.resolve();
            },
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

  describe('save the profile', () => {
    it('refuses a blank display name rather than saving one', async () => {
      type('displayName', '');
      await submit(0);

      expect(saved).toEqual([]);
      expect(messages()).toContain('Give yourself a display name.');
    });

    it('keeps the payment handles when the name is what was wrong', async () => {
      // These are the fields a reset would cost the most: three handles typed
      // from memory, discarded because a fourth field was empty.
      type('venmoHandle', 'dana-v');
      type('cashappHandle', 'danacash');
      type('displayName', '');
      await submit(0);

      expect(saved).toEqual([]);
      expect(field('venmoHandle').value).toBe('dana-v');
      expect(field('cashappHandle').value).toBe('danacash');
    });

    it('saves once the name is back', async () => {
      type('displayName', 'Dana R');
      await submit(0);

      // Snake case: this goes straight to the profiles row, not through a model.
      expect(saved).toEqual([jasmine.objectContaining({ display_name: 'Dana R' })]);
    });
  });

  describe('change the password', () => {
    it('refuses an empty form with a message on each field', async () => {
      await submit(1);

      expect(passwordChanges).toEqual([]);
      expect(messages()).toContain('Enter your current password.');
      expect(messages()).toContain('At least 8 characters.');
    });

    it('refuses a short new password without discarding the current one', async () => {
      // Nothing is readable on this screen — both inputs are type="password" —
      // so a cleared field cannot be recovered by looking at it.
      type('currentPassword', 'my-real-password');
      type('newPassword', 'short');
      await submit(1);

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
      await submit(1);

      expect(passwordChanges).toEqual([['wrong-password', 'long-enough-password']]);
      expect(messages().length).toBeGreaterThan(0);
      expect(field('currentPassword').value).toBe('wrong-password');
      expect(field('newPassword').value).toBe('long-enough-password');
    });

    it('clears both fields only on success', async () => {
      type('currentPassword', 'my-real-password');
      type('newPassword', 'long-enough-password');
      await submit(1);

      expect(passwordChanges).toEqual([['my-real-password', 'long-enough-password']]);
      // Here a reset is correct: leaving a password on screen after a
      // successful change is the actual hazard.
      expect(field('currentPassword').value).toBe('');
      expect(field('newPassword').value).toBe('');
    });
  });

  describe('payment handles', () => {
    it('refuses a handle the provider could not accept, naming the rule', async () => {
      // Not verifiable — there is no API to ask, and a profile fetch is
      // CORS-blocked and unreliable besides — so catching what is provably
      // malformed is the whole of what this field can honestly do.
      type('venmoHandle', 'nick valine');
      await submit(0);

      expect(saved).toEqual([]);
      expect(messages().some((m) => m.includes('5–30'))).toBeTrue();
    });

    it('accepts a pasted profile URL, because that is what people copy', async () => {
      type('venmoHandle', 'https://venmo.com/nick-valine');
      await submit(0);

      expect(saved.length).toBe(1);
    });
  });
});
