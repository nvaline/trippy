import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { ActivatedRoute, Router, provideRouter } from '@angular/router';
import { SignupComponent } from './signup.component';
import { AuthService } from '../core/auth.service';

/**
 * The way out of "check your inbox" (F-135).
 *
 * This is production's **only** terminal signup state — dev has confirmations
 * off and signs straight in, which is why it went unexamined — and both of its
 * failure modes are invisible from inside it. A typo'd address produces no
 * mail. An address GoTrue *obfuscates* because the account already exists also
 * produces no mail, and looks identical. The screen was one sentence with
 * nowhere to go, compounded by F-168 having the mails that were sent land in
 * spam.
 *
 * So the three ways out are the fix, and each is a different diagnosis of the
 * same symptom: send it again (it was slow or filtered), use a different
 * address (you typed it wrong), sign in (you already had an account).
 */
describe('signup — the "check your inbox" state (F-135)', () => {
  let fixture: ComponentFixture<SignupComponent>;
  let resends: string[];
  let resendRejects: Error | null;

  function build(): void {
    resends = [];
    resendRejects = null;

    TestBed.configureTestingModule({
      imports: [SignupComponent],
      providers: [
        provideRouter([]),
        {
          provide: AuthService,
          useValue: {
            // false = account created, confirmation pending: the production path.
            signUpWithPassword: () => Promise.resolve(false),
            resendSignupConfirmation: (email: string) => {
              resends.push(email);
              return resendRejects ? Promise.reject(resendRejects) : Promise.resolve();
            },
          },
        },
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { queryParamMap: new Map() as never } },
        },
      ],
    });
    spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
    fixture = TestBed.createComponent(SignupComponent);
    fixture.detectChanges();
  }

  function type(id: string, value: string): void {
    const input: HTMLInputElement = fixture.nativeElement.querySelector(`#${id}`);
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  function button(label: string): HTMLButtonElement | undefined {
    return Array.from(fixture.nativeElement.querySelectorAll('button')).find((b) =>
      (b as HTMLButtonElement).textContent!.trim().startsWith(label),
    ) as HTMLButtonElement | undefined;
  }

  function text(): string {
    return fixture.nativeElement.textContent as string;
  }

  /** Fill the form and submit, landing on the confirmation screen. */
  function signUp(email = 'dana@example.com'): void {
    // First and last are required now; the display name follows them until it
    // is edited, and typing it here is what takes it over.
    type('firstName', 'Dana');
    type('lastName', 'Scully');
    type('displayName', 'Dana');
    type('email', email);
    type('password', 'long-enough-password');
    fixture.nativeElement.querySelector('form').dispatchEvent(new Event('submit'));
    tick();
    fixture.detectChanges();
  }

  beforeEach(() => build());

  it('reaches the confirmation state and names the address', fakeAsync(() => {
    signUp();

    expect(text()).toContain('dana@example.com');
    expect(text()).toContain('Check');
  }));

  it('offers all three ways out', fakeAsync(() => {
    signUp();

    expect(button('Send it again')).toBeTruthy();
    expect(button('Use a different address')).toBeTruthy();
    // The one that matters when GoTrue obfuscated an existing account: no mail
    // will ever arrive, and signing in is the only thing that works.
    expect(text()).toContain('Already had an account?');
  }));

  it('warns that it may be in spam, because it measurably was', fakeAsync(() => {
    // F-168: production confirmation mail was landing in spam. Saying so is
    // the cheap half of that, and it stops the resend button being pressed
    // repeatedly against a delivery that already succeeded.
    signUp();

    expect(text()).toContain('spam');
  }));

  it('resends to the address it was sent to', fakeAsync(() => {
    signUp('dana@example.com');
    button('Send it again')!.click();
    tick();
    fixture.detectChanges();

    expect(resends).toEqual(['dana@example.com']);
    expect(text()).toContain('Sent again');
  }));

  it('holds a cooldown so the next press is not a 429', fakeAsync(() => {
    signUp();
    button('Send it again')!.click();
    tick();
    fixture.detectChanges();

    // GoTrue rate-limits this endpoint; a disabled button with a countdown
    // beats an error for pressing a button the app offered.
    const cooling = button('Send again in');
    expect(cooling).toBeTruthy();
    expect(cooling!.disabled).toBeTrue();

    tick(46_000);
    fixture.detectChanges();
    expect(button('Send it again')!.disabled).toBeFalse();

    // Leaves no interval running behind the fixture.
    fixture.destroy();
  }));

  it('reports a failed resend without losing the screen', fakeAsync(() => {
    resendRejects = new Error('over_email_send_rate_limit');
    signUp();
    button('Send it again')!.click();
    tick();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[role="alert"]')).toBeTruthy();
    // Still on the confirmation screen with the other exits available.
    expect(button('Use a different address')).toBeTruthy();
  }));

  it('goes back to the form with the name and password still filled in', fakeAsync(() => {
    // Correcting one character of an address must not cost a retyped name and
    // password — that is the difference between a fix and starting over.
    signUp('dana@exmaple.com');
    button('Use a different address')!.click();
    fixture.detectChanges();

    expect((fixture.nativeElement.querySelector('#displayName') as HTMLInputElement).value).toBe('Dana');
    expect((fixture.nativeElement.querySelector('#password') as HTMLInputElement).value).toBe('long-enough-password');
    // Only the address is cleared, since that is the thing being corrected.
    expect((fixture.nativeElement.querySelector('#email') as HTMLInputElement).value).toBe('');
  }));

  it('can submit again after correcting the address', fakeAsync(() => {
    signUp('dana@exmaple.com');
    button('Use a different address')!.click();
    fixture.detectChanges();

    type('email', 'dana@example.com');
    fixture.nativeElement.querySelector('form').dispatchEvent(new Event('submit'));
    tick();
    fixture.detectChanges();

    // The submitting flag has to have been released, or the button stays
    // disabled and the corrected address can never be sent.
    expect(text()).toContain('dana@example.com');
    expect(button('Send it again')).toBeTruthy();
  }));
});
