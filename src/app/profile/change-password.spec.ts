import { BlocksService } from '../friends/blocks.service';
import { blocksServiceStub, pushServiceStub } from '../../testing/store-stubs';
import { PushService } from '../core/push.service';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { ProfileComponent } from './profile.component';
import { AuthService, type Profile } from '../core/auth.service';
import { ThemeService } from '../core/theme.service';

/**
 * Changing a password must prove account ownership, not merely possession of a
 * session (F-131): a stolen localStorage token or an unlocked laptop is a
 * session, and without this the holder converts temporary access into
 * permanent ownership.
 *
 * The proof is `changePassword` being handed the current password as well as
 * the new one — `AuthService` checks it against the server before it writes
 * anything. Nothing on this screen checks it: the length gate below is about
 * when the new-password fields accept input, and a gate that measured only
 * length could never be that proof.
 */
describe('profile change password', () => {
  let fixture: ComponentFixture<ProfileComponent>;
  let changePassword: jasmine.Spy;

  function row(): Profile {
    return {
      id: 'u1',
      display_name: 'Real Name',
      avatar_url: null,
      theme_preference: 'system',
    };
  }

  beforeEach(async () => {
    changePassword = jasmine.createSpy('changePassword').and.resolveTo(undefined);

    await TestBed.configureTestingModule({
      imports: [ProfileComponent],
      providers: [
        { provide: PushService, useValue: pushServiceStub() },
        { provide: BlocksService, useValue: blocksServiceStub() },
        provideRouter([]),
        {
          provide: AuthService,
          useValue: {
            profile: signal<Profile | null>(row()),
            session: signal({ user: { email: 'user@example.com' } }),
            updateProfile: () => Promise.resolve(),
            signOut: () => Promise.resolve(),
            changePassword,
          },
        },
        {
          provide: ThemeService,
          useValue: { preference: signal('system'), setPreference: () => undefined },
        },
      ],
    }).compileComponents();

    spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    fixture = TestBed.createComponent(ProfileComponent);
    fixture.detectChanges();
    openSheet();
  });

  /** The profile row that replaced the form that used to sit on this page. */
  function openSheet(): void {
    (Array.from(fixture.nativeElement.querySelectorAll('button')) as HTMLButtonElement[])
      .find((b) => b.textContent?.includes('Change your password'))!
      .click();
    fixture.detectChanges();
  }

  function type(id: string, value: string): void {
    const input: HTMLInputElement = fixture.nativeElement.querySelector(`#${id}`);
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  async function submit(): Promise<void> {
    fixture.nativeElement.querySelector('#currentPassword').closest('form').dispatchEvent(new Event('submit'));
    await fixture.whenStable();
    fixture.detectChanges();
  }

  /** Fills all three in the order a user would, with the gate opening en route. */
  async function fillAndSubmit(current: string, next: string, confirm = next): Promise<void> {
    type('currentPassword', current);
    type('newPassword', next);
    type('confirmPassword', confirm);
    await submit();
  }

  it('sends both passwords, so the change is gated on proving ownership', async () => {
    await fillAndSubmit('old-password-1', 'correct-horse-8');

    expect(changePassword).toHaveBeenCalledWith('old-password-1', 'correct-horse-8');
    expect(fixture.nativeElement.textContent).toContain('Password changed.');
  });

  it('will not submit without the current password', async () => {
    await submit();

    expect(changePassword).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain('Enter your current password.');
  });

  it('reports a wrong current password as wrong, not as a generic failure', async () => {
    // The gate only ever measured length, so this is the first moment anything
    // could know the password was wrong — and it comes back from the server.
    changePassword.and.rejectWith({ code: 'invalid_credentials', status: 400 });
    await fillAndSubmit('not-my-password', 'correct-horse-8');

    expect(fixture.nativeElement.textContent).toContain('Email or password is incorrect.');
    expect(fixture.nativeElement.textContent).not.toContain('Password changed.');
  });

  it('maps the server-side reauthentication refusal', async () => {
    // Supabase's "Secure password change" can refuse even when the field was
    // filled correctly, if the session is not recent enough.
    changePassword.and.rejectWith({ code: 'reauthentication_needed' });
    await fillAndSubmit('old-password-1', 'correct-horse-8');

    expect(fixture.nativeElement.textContent).toContain('sign in again');
  });

  it('warns that other devices will be signed out', () => {
    expect(fixture.nativeElement.textContent).toContain('signs you out on your other devices');
  });
});
