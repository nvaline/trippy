import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { LoginComponent } from './login.component';
import { AuthService } from '../core/auth.service';

/**
 * The sign-in state machine: the authError query param is F-120's landing
 * surface, and returnUrl handling is the same attacker-controlled contract
 * the nine return-url specs cover — exercised here at the call site.
 */
describe('LoginComponent', () => {
  let fixture: ComponentFixture<LoginComponent>;
  let signInWithPassword: jasmine.Spy;
  let navigateByUrl: jasmine.Spy;

  async function setup(queryParams: Record<string, string> = {}): Promise<void> {
    signInWithPassword = jasmine.createSpy('signInWithPassword').and.resolveTo(undefined);

    await TestBed.configureTestingModule({
      imports: [LoginComponent],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: { signInWithPassword } },
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { queryParamMap: convertToParamMap(queryParams) } },
        },
      ],
    }).compileComponents();

    navigateByUrl = spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
    fixture = TestBed.createComponent(LoginComponent);
    fixture.detectChanges();
  }

  function type(id: string, value: string): void {
    const input: HTMLInputElement = fixture.nativeElement.querySelector(`#${id}`);
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  async function submit(): Promise<void> {
    fixture.nativeElement.querySelector('form').dispatchEvent(new Event('submit'));
    await fixture.whenStable();
    fixture.detectChanges();
  }

  it('renders the authError query param on load — a failed email link lands here', async () => {
    await setup({ authError: 'Email link is invalid or has expired' });
    expect(fixture.nativeElement.textContent).toContain('Email link is invalid or has expired');
  });

  it('signs in and navigates to a legitimate returnUrl', async () => {
    await setup({ returnUrl: '/experiences/abc/chat' });
    type('email', 'user@example.com');
    type('password', 'correct-horse-8');
    await submit();

    expect(signInWithPassword).toHaveBeenCalledWith('user@example.com', 'correct-horse-8');
    expect(navigateByUrl).toHaveBeenCalledWith('/experiences/abc/chat');
  });

  it('sends a hostile returnUrl to /dashboard instead', async () => {
    await setup({ returnUrl: '//attacker.example/steal' });
    type('email', 'user@example.com');
    type('password', 'correct-horse-8');
    await submit();

    expect(navigateByUrl).toHaveBeenCalledWith('/dashboard');
  });

  it('maps invalid credentials to its copy and re-enables the button', async () => {
    await setup();
    signInWithPassword.and.rejectWith({ code: 'invalid_credentials', status: 400 });
    type('email', 'user@example.com');
    type('password', 'wrong-password');
    await submit();

    expect(fixture.nativeElement.textContent).toContain('Email or password is incorrect.');
    const button: HTMLButtonElement = fixture.nativeElement.querySelector('button[type="submit"]');
    expect(button.disabled).toBeFalse();
  });

  it('does not call the service with an invalid form', async () => {
    await setup();
    await submit();
    expect(signInWithPassword).not.toHaveBeenCalled();
  });
});
