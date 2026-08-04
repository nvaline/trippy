import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ForgotPasswordComponent } from './forgot-password.component';
import { AuthService } from '../core/auth.service';

describe('ForgotPasswordComponent', () => {
  let fixture: ComponentFixture<ForgotPasswordComponent>;
  let requestPasswordReset: jasmine.Spy;

  beforeEach(async () => {
    requestPasswordReset = jasmine.createSpy('requestPasswordReset').and.resolveTo(undefined);

    await TestBed.configureTestingModule({
      imports: [ForgotPasswordComponent],
      providers: [provideRouter([]), { provide: AuthService, useValue: { requestPasswordReset } }],
    }).compileComponents();

    fixture = TestBed.createComponent(ForgotPasswordComponent);
    fixture.detectChanges();
  });

  function type(value: string): void {
    const input: HTMLInputElement = fixture.nativeElement.querySelector('#email');
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  async function submit(): Promise<void> {
    fixture.nativeElement.querySelector('form').dispatchEvent(new Event('submit'));
    await fixture.whenStable();
    fixture.detectChanges();
  }

  it('renders enumeration-neutral success copy — never confirms the account exists', async () => {
    type('anyone@example.com');
    await submit();

    const text = fixture.nativeElement.textContent;
    expect(text).toContain('If an account exists');
    expect(fixture.nativeElement.querySelector('form')).toBeNull();
  });

  it('renders the identical screen when the send fails, because failure only happens for real accounts', async () => {
    // The oracle this closes (F-133): GoTrue short-circuits an address it does
    // not recognise and only attempts delivery for one it does, so a delivery
    // error was reachable *only* for accounts that exist. An attacker
    // enumerates by looking for the error, not the success.
    spyOn(console, 'error');
    requestPasswordReset.and.rejectWith({
      code: 'email_address_invalid',
      status: 400,
      message: 'Email address "someone@trippy.local" is invalid',
    });
    type('someone@trippy.local');
    await submit();

    const text = fixture.nativeElement.textContent;
    expect(text).toContain('If an account exists');
    expect(text).not.toContain("Couldn't send");
    expect(text).not.toContain('invalid');
    expect(fixture.nativeElement.querySelector('form')).toBeNull();
  });

  it('still logs the swallowed failure, so it is invisible to users and not to us', async () => {
    const logged = spyOn(console, 'error');
    requestPasswordReset.and.rejectWith({ code: 'email_address_invalid' });
    type('someone@trippy.local');
    await submit();

    expect(logged).toHaveBeenCalled();
  });

  it('surfaces the rate limit, which describes the requester rather than the account', async () => {
    requestPasswordReset.and.rejectWith({ status: 429 });
    type('anyone@example.com');
    await submit();

    expect(fixture.nativeElement.textContent).toContain('Too many attempts');
    // Still on the form: this is the one failure here a user can act on.
    expect(fixture.nativeElement.querySelector('form')).not.toBeNull();
  });

  it('surfaces the send-rate limit by code as well as by status', async () => {
    requestPasswordReset.and.rejectWith({ code: 'over_email_send_rate_limit' });
    type('anyone@example.com');
    await submit();

    expect(fixture.nativeElement.textContent).toContain('Too many attempts');
  });
});
