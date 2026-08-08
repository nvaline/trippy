import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Type, signal } from '@angular/core';
import { ActivatedRoute, Router, provideRouter } from '@angular/router';
import { LoginComponent } from './login.component';
import { SignupComponent } from './signup.component';
import { ForgotPasswordComponent } from './forgot-password.component';
import { ResetPasswordComponent } from './reset-password.component';
import { returnUrlParams } from './return-url';
import { nonBlankValidator } from './non-blank.validator';
import { AuthService } from '../core/auth.service';
import { FormControl } from '@angular/forms';

/**
 * `returnUrl` through the detours off the invite path (F-137).
 *
 * The straight path works and was executed: `/join/:token` → login → signup →
 * back to the join. What was never carried is every *sideways* step — signup's
 * "Sign in" link, login's "Forgot password?", and the whole reset flow — so an
 * invitee who mistyped a password on the way in finished at the dashboard with
 * no idea what they had been invited to, and the invite link was in an email
 * they had already left.
 *
 * The reset flow is the interesting one, because the parameter has to survive a
 * round trip through an email without the *email's own destination* becoming
 * movable. It rides as a query parameter on a fixed path, and is sanitised at
 * every hop rather than trusted because an earlier hop checked it.
 */
describe('returnUrl survives the detours (F-137)', () => {
  const INVITE = '/join/abc123';

  function hrefs(fixture: ComponentFixture<unknown>): string[] {
    return Array.from(fixture.nativeElement.querySelectorAll('a'))
      .map((a) => (a as HTMLAnchorElement).getAttribute('href'))
      .filter((h): h is string => h !== null);
  }

  async function build<T>(component: Type<T>, params: Record<string, string>, auth: object = {}) {
    await TestBed.configureTestingModule({
      imports: [component],
      providers: [
        provideRouter([]),
        {
          provide: AuthService,
          useValue: {
            session: signal({ user: { email: 'dana@example.com' } }),
            signInWithPassword: () => Promise.resolve(),
            signUpWithPassword: () => Promise.resolve(true),
            requestPasswordReset: () => Promise.resolve(),
            setPasswordFromRecovery: () => Promise.resolve(),
            ...auth,
          },
        },
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { queryParamMap: new Map(Object.entries(params)) as never } },
        },
      ],
    }).compileComponents();

    spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
    const fixture = TestBed.createComponent(component);
    fixture.detectChanges();
    return fixture;
  }

  it('carries the invite from login to both of its exits', async () => {
    const fixture = await build(LoginComponent, { returnUrl: INVITE });
    const encoded = encodeURIComponent(INVITE);

    // Signup already worked. "Forgot password?" is the one that dropped it.
    expect(hrefs(fixture)).toContain(`/signup?returnUrl=${encoded}`);
    expect(hrefs(fixture)).toContain(`/forgot-password?returnUrl=${encoded}`);
  });

  it('does not decorate ordinary links with a returnUrl that means nothing', async () => {
    // Without an invite in play, every auth link growing `?returnUrl=/dashboard`
    // would be noise in the address bar and in anything that logs URLs.
    const fixture = await build(LoginComponent, {});

    expect(hrefs(fixture).filter((h) => h.includes('returnUrl'))).toEqual([]);
  });

  it('carries the invite back from signup to sign in', async () => {
    const fixture = await build(SignupComponent, { returnUrl: INVITE });

    expect(hrefs(fixture)).toContain(`/login?returnUrl=${encodeURIComponent(INVITE)}`);
  });

  it('puts the invite inside the emailed reset link, on the fixed reset path', async () => {
    const sent: (string | null | undefined)[] = [];
    const fixture = await build(
      ForgotPasswordComponent,
      { returnUrl: INVITE },
      { requestPasswordReset: (_email: string, returnUrl?: string | null) => {
          sent.push(returnUrl);
          return Promise.resolve();
        } },
    );

    const input: HTMLInputElement = fixture.nativeElement.querySelector('#email');
    input.value = 'dana@example.com';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    fixture.nativeElement.querySelector('form').dispatchEvent(new Event('submit'));
    await fixture.whenStable();

    expect(sent).toEqual([INVITE]);
  });

  it('lands on the invite after the new password is set, not the dashboard', async () => {
    const fixture = await build(ResetPasswordComponent, { returnUrl: INVITE });

    const input: HTMLInputElement = fixture.nativeElement.querySelector('#password');
    input.value = 'long-enough-password';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    fixture.nativeElement.querySelector('form').dispatchEvent(new Event('submit'));
    await fixture.whenStable();

    expect(TestBed.inject(Router).navigateByUrl).toHaveBeenCalledWith(INVITE);
  });

  it('still defaults to the dashboard with no invite in play', async () => {
    const fixture = await build(ResetPasswordComponent, {});

    const input: HTMLInputElement = fixture.nativeElement.querySelector('#password');
    input.value = 'long-enough-password';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    fixture.nativeElement.querySelector('form').dispatchEvent(new Event('submit'));
    await fixture.whenStable();

    expect(TestBed.inject(Router).navigateByUrl).toHaveBeenCalledWith('/dashboard');
  });

  describe('the forwarded value is still untrusted', () => {
    it('sanitises on the way out, not just on the way in', () => {
      // A hop that forwards whatever it was given would undo safeReturnUrl for
      // every hop after it — the value ends up in emailRedirectTo, which is
      // where an auth token gets delivered.
      expect(returnUrlParams('https://attacker.example/x')).toEqual({ returnUrl: '/dashboard' });
      expect(returnUrlParams('//attacker.example')).toEqual({ returnUrl: '/dashboard' });
      expect(returnUrlParams(INVITE)).toEqual({ returnUrl: INVITE });
    });

    it('forwards nothing when there is nothing', () => {
      expect(returnUrlParams(null)).toEqual({});
      expect(returnUrlParams('')).toEqual({});
    });
  });
});

/**
 * A display name of spaces (F-138).
 *
 * `Validators.required` passes `'   '`, the component then trims it to `''` on
 * the way to the database, and `profiles` only bounded the length — so the user
 * became a blank row and a blank avatar on every surface that shows people,
 * which since F-228 is most of them. Verified by the auditor writing `''` and
 * reverting.
 *
 * The client validator is convenience; the migration in the same commit is the
 * enforcement, because a rule enforced only in TypeScript is not enforced.
 */
describe('nonBlankValidator (F-138)', () => {
  const check = (value: unknown) => nonBlankValidator(new FormControl(value));

  it('rejects the values required lets through', () => {
    expect(check('   ')).toEqual({ required: true });
    expect(check('\t')).toEqual({ required: true });
    expect(check('\n \t ')).toEqual({ required: true });
  });

  it('accepts a real name, including one with inner or edge spacing', () => {
    expect(check('Ada')).toBeNull();
    expect(check('Ada Lovelace')).toBeNull();
    expect(check('  Ada  ')).toBeNull();
  });

  it('reports `required` rather than a new key', () => {
    // The templates already render one message for a missing name and the two
    // cases want the same sentence; a separate key means a second @if per field
    // saying the same thing.
    expect(check('   ')).toEqual({ required: true });
  });

  it('leaves non-strings to the validators that understand them', () => {
    expect(check(null)).toBeNull();
    expect(check(42)).toBeNull();
  });
});
