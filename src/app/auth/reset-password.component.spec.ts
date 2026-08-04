import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { ResetPasswordComponent } from './reset-password.component';
import { AuthService } from '../core/auth.service';

/**
 * The three states this page must distinguish (F-130). It used to have one:
 * "you have a session, here is a form", which meant a signed-in user clicking
 * someone else's *expired* recovery link was invited to change their own
 * password, with nothing on screen naming an account.
 */
describe('ResetPasswordComponent', () => {
  let fixture: ComponentFixture<ResetPasswordComponent>;
  let setPasswordFromRecovery: jasmine.Spy;
  let navigateByUrl: jasmine.Spy;

  async function setup(options: { hash?: string; email?: string | null } = {}): Promise<void> {
    // Read at construction, so it must be in place before the component exists.
    window.location.hash = options.hash ?? '';
    setPasswordFromRecovery = jasmine.createSpy('setPasswordFromRecovery').and.resolveTo(undefined);

    const email = options.email === undefined ? 'user@example.com' : options.email;

    await TestBed.configureTestingModule({
      imports: [ResetPasswordComponent],
      providers: [
        provideRouter([]),
        {
          provide: AuthService,
          useValue: {
            setPasswordFromRecovery,
            session: signal(email ? { user: { email } } : null),
          },
        },
      ],
    }).compileComponents();

    navigateByUrl = spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
    fixture = TestBed.createComponent(ResetPasswordComponent);
    fixture.detectChanges();
  }

  afterEach(() => {
    window.location.hash = '';
  });

  function text(): string {
    return fixture.nativeElement.textContent;
  }

  function form(): HTMLFormElement | null {
    return fixture.nativeElement.querySelector('form');
  }

  it('shows the error and no form when the link failed — even with a live session', async () => {
    // The dangerous case: B's expired link, A's session. Previously this
    // rendered "You're signed in — set a new password to finish".
    await setup({
      hash: '#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired',
      email: 'someone-else@example.com',
    });

    expect(text()).toContain('Email link is invalid or has expired');
    expect(form()).withContext('offered the form after a failed link').toBeNull();
    expect(text()).toContain('Send a new link');
  });

  it('names the account it is about to re-password', async () => {
    await setup({ email: 'target@example.com' });

    expect(form()).not.toBeNull();
    expect(text())
      .withContext('a password change that does not say whose it is')
      .toContain('target@example.com');
  });

  it('tells a signed-out visitor to open their emailed link, with no form', async () => {
    await setup({ email: null });

    expect(form()).toBeNull();
    expect(text()).toContain('Open your reset link');
  });

  it('sets the password and lands on the dashboard', async () => {
    await setup();
    const input: HTMLInputElement = fixture.nativeElement.querySelector('#password');
    input.value = 'correct-horse-8';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    form()!.dispatchEvent(new Event('submit'));
    await fixture.whenStable();
    fixture.detectChanges();

    expect(setPasswordFromRecovery).toHaveBeenCalledWith('correct-horse-8');
    expect(navigateByUrl).toHaveBeenCalledWith('/dashboard');
  });
});
