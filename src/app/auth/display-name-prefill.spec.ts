import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { SignupComponent } from './signup.component';
import { AuthService } from '../core/auth.service';

/**
 * Three required name fields, without three fields of typing.
 *
 * Signup now collects a real first and last name — private, they carry no
 * select grant — *and* a display name, which is the only one other members
 * ever see. Asking for all three separately is the honest data model and a
 * tedious form, so the display name follows "First Last" until the user takes
 * it over.
 *
 * The handover is `dirty`, not a second flag: `setValue` does not mark a
 * control dirty and typing does, so "has the user edited this?" is already
 * tracked by Angular and cannot drift out of sync with a boolean beside it.
 */
describe('the display name prefills from the real name', () => {
  let fixture: ComponentFixture<SignupComponent>;
  let signUpWithPassword: jasmine.Spy;

  function type(id: string, value: string): void {
    const input: HTMLInputElement = fixture.nativeElement.querySelector(`#${id}`);
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  function value(id: string): string {
    return (fixture.nativeElement.querySelector(`#${id}`) as HTMLInputElement).value;
  }

  beforeEach(async () => {
    signUpWithPassword = jasmine.createSpy('signUpWithPassword').and.resolveTo(true);

    await TestBed.configureTestingModule({
      imports: [SignupComponent],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: { signUpWithPassword } },
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({}) } } },
      ],
    }).compileComponents();

    spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
    fixture = TestBed.createComponent(SignupComponent);
    fixture.detectChanges();
  });

  it('fills the display name as the real name is typed', () => {
    type('firstName', 'Sam');
    expect(value('displayName')).toBe('Sam');

    type('lastName', 'Rivera');
    expect(value('displayName')).toBe('Sam Rivera');
  });

  it('stops following once the user edits the display name', () => {
    type('firstName', 'Sam');
    type('displayName', 'Riv');

    type('lastName', 'Rivera');

    // The whole point: a chosen display name is never overwritten by a later
    // keystroke in a field the user has moved on from.
    expect(value('displayName')).toBe('Riv');
  });

  it('never leaves a stray space when only one half is filled', () => {
    type('firstName', 'Sam');

    expect(value('displayName')).toBe('Sam');
  });

  it('sends the real names alongside the display name', async () => {
    type('firstName', '  Sam  ');
    type('lastName', '  Rivera  ');
    type('email', 'sam@example.com');
    type('password', 'correct-horse-8');
    fixture.nativeElement.querySelector('form').dispatchEvent(new Event('submit'));
    await fixture.whenStable();

    // Trimmed, because the column is bounded and the trigger stores what it is
    // given — the same reasoning as F-138's non-blank rule for display names.
    expect(signUpWithPassword).toHaveBeenCalledWith(
      'sam@example.com',
      'correct-horse-8',
      'Sam Rivera',
      { firstName: 'Sam', lastName: 'Rivera' },
      '/dashboard',
    );
  });
});
