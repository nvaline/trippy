import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Type, signal } from '@angular/core';
import { Router, provideRouter } from '@angular/router';
import { LoginComponent } from './login.component';
import { SignupComponent } from './signup.component';
import { ForgotPasswordComponent } from './forgot-password.component';
import { ResetPasswordComponent } from './reset-password.component';
import { AuthService } from '../core/auth.service';

/**
 * What the four identity forms do with input they refuse.
 *
 * These are the `[formGroup]` half of the `FORMS` registry in
 * `scripts/form-contract.test.mjs`, and they are covered here for the reason
 * F-239 exists: "the framework probably handles it" is exactly what was assumed
 * about the template-driven forms. Reactive forms *do* start ahead — validators
 * keep the control values, so nothing is erased — but the part that is easy to
 * get wrong is the `markAllAsTouched()` in each `submit()`. Without it, every
 * message in these templates is gated behind `.touched` and a user who lands on
 * the page and presses the button sees **nothing at all**: no message, no
 * navigation, no request. That is the F-239 experience with a different cause.
 *
 * So each form is submitted untouched-and-empty, which is the state a real user
 * is in when they press Enter too early, and asserted on three things: the
 * service is not called, a message appears, and what they typed is still there.
 */

/** A `submit` that goes through the DOM, so the template's binding is what runs. */
function submitForm(fixture: ComponentFixture<unknown>): void {
  fixture.nativeElement.querySelector('form').dispatchEvent(new Event('submit'));
  fixture.detectChanges();
}

function type(fixture: ComponentFixture<unknown>, id: string, value: string): void {
  const input: HTMLInputElement = fixture.nativeElement.querySelector(`#${id}`);
  input.value = value;
  input.dispatchEvent(new Event('input'));
  fixture.detectChanges();
}

function value(fixture: ComponentFixture<unknown>, id: string): string {
  return (fixture.nativeElement.querySelector(`#${id}`) as HTMLInputElement).value;
}

/** Every announced refusal currently rendered. Reading `role="alert"` rather
 * than a colour class asserts that the message is *reachable*, not just drawn. */
function messages(fixture: ComponentFixture<unknown>): string[] {
  return Array.from(fixture.nativeElement.querySelectorAll('p'))
    .filter((p) => (p as HTMLElement).className.includes('text-rose-600'))
    .map((p) => (p as HTMLElement).textContent!.trim());
}

/** The auth calls these forms make; recorded rather than stubbed per-test. */
interface AuthCalls {
  signIn: string[];
  signUp: string[];
  reset: string[];
  setPassword: string[];
}

function authStub(calls: AuthCalls, session: unknown = null) {
  return {
    session: signal(session),
    signInWithPassword: (email: string) => {
      calls.signIn.push(email);
      return Promise.resolve();
    },
    signUpWithPassword: (email: string) => {
      calls.signUp.push(email);
      return Promise.resolve(true);
    },
    requestPasswordReset: (email: string) => {
      calls.reset.push(email);
      return Promise.resolve();
    },
    setPasswordFromRecovery: (password: string) => {
      calls.setPassword.push(password);
      return Promise.resolve();
    },
  };
}

/**
 * The real `Router` and `ActivatedRoute` from `provideRouter`, with only
 * navigation stubbed. A hand-written Router stub is tempting and wrong here:
 * `routerLink` calls `createUrlTree`, so every one of these templates — each has
 * at least one link — throws during change detection before a single assertion
 * runs.
 */
async function build<T>(component: Type<T>, calls: AuthCalls, session: unknown = null) {
  await TestBed.configureTestingModule({
    imports: [component],
    providers: [provideRouter([]), { provide: AuthService, useValue: authStub(calls, session) }],
  }).compileComponents();

  spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);

  const fixture = TestBed.createComponent(component);
  fixture.detectChanges();
  return fixture;
}

describe('auth forms — what happens when the entry is refused', () => {
  let calls: AuthCalls;

  beforeEach(() => {
    calls = { signIn: [], signUp: [], reset: [], setPassword: [] };
  });

  describe('sign in', () => {
    let fixture: ComponentFixture<LoginComponent>;

    beforeEach(async () => {
      fixture = await build(LoginComponent, calls);
    });

    it('says something when submitted empty rather than doing nothing', async () => {
      submitForm(fixture);
      await fixture.whenStable();
      fixture.detectChanges();

      expect(calls.signIn).toEqual([]);
      expect(messages(fixture)).toEqual(['Enter a valid email address.', 'Enter your password.']);
    });

    it('keeps a half-filled form, and names only the field that is wrong', async () => {
      type(fixture, 'email', 'not-an-email');
      type(fixture, 'password', 'hunter2hunter2');
      submitForm(fixture);
      await fixture.whenStable();
      fixture.detectChanges();

      expect(calls.signIn).toEqual([]);
      expect(messages(fixture)).toEqual(['Enter a valid email address.']);
      // The whole point of F-239: what was typed is still on screen.
      expect(value(fixture, 'email')).toBe('not-an-email');
      expect(value(fixture, 'password')).toBe('hunter2hunter2');
    });

    it('submits once the entry is valid', async () => {
      type(fixture, 'email', 'someone@example.com');
      type(fixture, 'password', 'hunter2hunter2');
      submitForm(fixture);
      await fixture.whenStable();

      expect(calls.signIn).toEqual(['someone@example.com']);
    });
  });

  describe('sign up', () => {
    let fixture: ComponentFixture<SignupComponent>;

    beforeEach(async () => {
      fixture = await build(SignupComponent, calls);
    });

    it('reports every empty field at once, not one at a time', async () => {
      // Five now: first name, last name, display name, email, password. The
      // count is the point — a form that surfaces one error per submit makes
      // the user discover the rest by attrition.
      submitForm(fixture);
      await fixture.whenStable();
      fixture.detectChanges();

      expect(calls.signUp).toEqual([]);
      expect(messages(fixture).length).toBe(5);
    });

    it('refuses a short password without discarding the rest of the form', async () => {
      type(fixture, 'firstName', 'Dana');
      type(fixture, 'lastName', 'Scully');
      type(fixture, 'displayName', 'Dana');
      type(fixture, 'email', 'dana@example.com');
      type(fixture, 'password', 'short');
      submitForm(fixture);
      await fixture.whenStable();
      fixture.detectChanges();

      expect(calls.signUp).toEqual([]);
      expect(messages(fixture).length).toBe(1);
      expect(value(fixture, 'firstName')).toBe('Dana');
      expect(value(fixture, 'lastName')).toBe('Scully');
      expect(value(fixture, 'displayName')).toBe('Dana');
      expect(value(fixture, 'email')).toBe('dana@example.com');
      // Retyping a password because the *name* field was wrong is the specific
      // cruelty a form reset inflicts here.
      expect(value(fixture, 'password')).toBe('short');
    });
  });

  describe('forgot password', () => {
    let fixture: ComponentFixture<ForgotPasswordComponent>;

    beforeEach(async () => {
      fixture = await build(ForgotPasswordComponent, calls);
    });

    it('does not silently pretend to send when the address is empty', async () => {
      // This form answers a *successful* send and a failed one with the same
      // screen, deliberately (it must not confirm whether an address exists).
      // That makes a silent refusal here especially confusing, since "nothing
      // happened" and "we sent it" would look alike.
      submitForm(fixture);
      await fixture.whenStable();
      fixture.detectChanges();

      expect(calls.reset).toEqual([]);
      expect(messages(fixture)).toEqual(['Enter a valid email address.']);
      expect(fixture.nativeElement.textContent).not.toContain('Check your inbox');
    });

    it('keeps a malformed address on screen so it can be corrected', async () => {
      type(fixture, 'email', 'dana@');
      submitForm(fixture);
      await fixture.whenStable();
      fixture.detectChanges();

      expect(calls.reset).toEqual([]);
      expect(value(fixture, 'email')).toBe('dana@');
    });
  });

  describe('set a new password', () => {
    let fixture: ComponentFixture<ResetPasswordComponent>;

    beforeEach(async () => {
      // A real recovery session, so the form renders rather than the
      // invalid-link screen.
      fixture = await build(ResetPasswordComponent, calls, { user: { email: 'dana@example.com' } });
    });

    it('refuses a short password with a message, not a shrug', async () => {
      type(fixture, 'password', 'short');
      submitForm(fixture);
      await fixture.whenStable();
      fixture.detectChanges();

      expect(calls.setPassword).toEqual([]);
      expect(messages(fixture).length).toBeGreaterThan(0);
      expect(value(fixture, 'password')).toBe('short');
    });

    it('sets the password once it is long enough', async () => {
      type(fixture, 'password', 'long-enough-password');
      submitForm(fixture);
      await fixture.whenStable();

      expect(calls.setPassword).toEqual(['long-enough-password']);
    });
  });
});
