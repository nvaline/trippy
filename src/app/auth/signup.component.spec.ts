import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { SignupComponent } from './signup.component';
import { AuthService } from '../core/auth.service';

/**
 * The two signup outcomes are environment-dependent — dev signs straight in
 * (confirmations off), production waits on an inbox — so both branches get a
 * rendering test. returnUrl must survive signup, not just sign-in: the invite
 * flow's /join/:token bounce is the growth path.
 */
describe('SignupComponent', () => {
  let fixture: ComponentFixture<SignupComponent>;
  let signUpWithPassword: jasmine.Spy;
  let navigateByUrl: jasmine.Spy;

  async function setup(queryParams: Record<string, string> = {}): Promise<void> {
    signUpWithPassword = jasmine.createSpy('signUpWithPassword').and.resolveTo(true);

    await TestBed.configureTestingModule({
      imports: [SignupComponent],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: { signUpWithPassword } },
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { queryParamMap: convertToParamMap(queryParams) } },
        },
      ],
    }).compileComponents();

    navigateByUrl = spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
    fixture = TestBed.createComponent(SignupComponent);
    fixture.detectChanges();
  }

  function type(id: string, value: string): void {
    const input: HTMLInputElement = fixture.nativeElement.querySelector(`#${id}`);
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  function fill(): void {
    // First and last are required now. Typing the display name last is what
    // takes it over from the prefill, which is the behaviour being asserted
    // below: the trimmed value the user actually typed is what gets sent.
    type('firstName', 'Sam');
    type('lastName', 'Rivera');
    type('displayName', '  Sam Rivera  ');
    type('email', 'sam@example.com');
    type('password', 'correct-horse-8');
  }

  async function submit(): Promise<void> {
    fixture.nativeElement.querySelector('form').dispatchEvent(new Event('submit'));
    await fixture.whenStable();
    fixture.detectChanges();
  }

  it('passes the trimmed display name and the returnUrl, and navigates when a session comes back', async () => {
    await setup({ returnUrl: '/join/abc123token' });
    fill();
    await submit();

    expect(signUpWithPassword).toHaveBeenCalledWith(
      'sam@example.com',
      'correct-horse-8',
      'Sam Rivera',
      { firstName: 'Sam', lastName: 'Rivera' },
      '/join/abc123token',
    );
    expect(navigateByUrl).toHaveBeenCalledWith('/join/abc123token');
  });

  it('renders the check-your-inbox state when no session comes back (confirmations on)', async () => {
    await setup();
    signUpWithPassword.and.resolveTo(false);
    fill();
    await submit();

    expect(navigateByUrl).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain('sam@example.com');
    expect(fixture.nativeElement.textContent).toContain('confirmation link');
    expect(fixture.nativeElement.querySelector('form')).toBeNull();
  });

  it('narrows a hostile returnUrl to /dashboard before it reaches the service', async () => {
    await setup({ returnUrl: 'https://attacker.example/steal' });
    fill();
    await submit();

    expect(signUpWithPassword).toHaveBeenCalledWith(
      'sam@example.com',
      'correct-horse-8',
      'Sam Rivera',
      { firstName: 'Sam', lastName: 'Rivera' },
      '/dashboard',
    );
  });

  it('maps the existing-account collision and re-enables the button', async () => {
    await setup();
    signUpWithPassword.and.rejectWith({ code: 'user_already_exists' });
    fill();
    await submit();

    expect(fixture.nativeElement.textContent).toContain('already exists');
    const button: HTMLButtonElement = fixture.nativeElement.querySelector('button[type="submit"]');
    expect(button.disabled).toBeFalse();
  });

  it('enforces the 8-character minimum client-side', async () => {
    await setup();
    type('firstName', 'Sam');
    type('displayName', 'Sam');
    type('email', 'sam@example.com');
    type('password', 'short7c');
    await submit();

    expect(signUpWithPassword).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain('At least 8 characters.');
  });
});
