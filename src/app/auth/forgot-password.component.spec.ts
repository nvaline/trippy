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

  it('surfaces the rate limit, which the shared sender makes likely', async () => {
    requestPasswordReset.and.rejectWith({ status: 429 });
    type('anyone@example.com');
    await submit();

    expect(fixture.nativeElement.textContent).toContain('Too many attempts');
  });
});
