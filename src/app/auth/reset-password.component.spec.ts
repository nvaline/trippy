import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { ResetPasswordComponent } from './reset-password.component';
import { AuthService } from '../core/auth.service';

describe('ResetPasswordComponent', () => {
  let fixture: ComponentFixture<ResetPasswordComponent>;
  let updatePassword: jasmine.Spy;
  let navigateByUrl: jasmine.Spy;

  beforeEach(async () => {
    updatePassword = jasmine.createSpy('updatePassword').and.resolveTo(undefined);

    await TestBed.configureTestingModule({
      imports: [ResetPasswordComponent],
      providers: [provideRouter([]), { provide: AuthService, useValue: { updatePassword } }],
    }).compileComponents();

    navigateByUrl = spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
    fixture = TestBed.createComponent(ResetPasswordComponent);
    fixture.detectChanges();
  });

  function type(value: string): void {
    const input: HTMLInputElement = fixture.nativeElement.querySelector('#password');
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  async function submit(): Promise<void> {
    fixture.nativeElement.querySelector('form').dispatchEvent(new Event('submit'));
    await fixture.whenStable();
    fixture.detectChanges();
  }

  it('sets the password and lands on the dashboard', async () => {
    type('correct-horse-8');
    await submit();

    expect(updatePassword).toHaveBeenCalledWith('correct-horse-8');
    expect(navigateByUrl).toHaveBeenCalledWith('/dashboard');
  });

  it('maps the unchanged-password refusal and re-enables the button', async () => {
    updatePassword.and.rejectWith({ code: 'same_password' });
    type('correct-horse-8');
    await submit();

    expect(fixture.nativeElement.textContent).toContain('different');
    const button: HTMLButtonElement = fixture.nativeElement.querySelector('button[type="submit"]');
    expect(button.disabled).toBeFalse();
  });
});
