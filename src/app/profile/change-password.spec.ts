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
 * Since the password moved onto its own sheet the proof happens twice, and the
 * second one is the one that matters: the sheet verifies up front so a wrong
 * password is reported before two unreadable fields are filled in, and
 * `changePassword` verifies again because an unlocked UI is an affordance
 * rather than a boundary. The assertion below that it is still handed BOTH
 * passwords is what pins the second half.
 */
describe('profile change password', () => {
  let fixture: ComponentFixture<ProfileComponent>;
  let changePassword: jasmine.Spy;
  let verifyCurrentPassword: jasmine.Spy;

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
    verifyCurrentPassword = jasmine.createSpy('verifyCurrentPassword').and.resolveTo(undefined);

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
            verifyCurrentPassword,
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
    const row = (Array.from(fixture.nativeElement.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
      b.textContent?.includes('Change your password'),
    )!;
    row.click();
    fixture.detectChanges();
  }

  function type(id: string, value: string): void {
    const input: HTMLInputElement = fixture.nativeElement.querySelector(`#${id}`);
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  async function submitFrom(id: string): Promise<void> {
    const form = fixture.nativeElement.querySelector(`#${id}`).closest('form');
    form.dispatchEvent(new Event('submit'));
    await fixture.whenStable();
    fixture.detectChanges();
  }

  /** Step one, the happy way through it. */
  async function unlock(currentPassword = 'old-password-1'): Promise<void> {
    type('currentPassword', currentPassword);
    await submitFrom('currentPassword');
  }

  async function submitNewPassword(password: string, confirmPassword = password): Promise<void> {
    type('newPassword', password);
    type('confirmPassword', confirmPassword);
    await submitFrom('newPassword');
  }

  it('sends both passwords, so the change is gated on proving ownership', async () => {
    await unlock('old-password-1');
    await submitNewPassword('correct-horse-8');

    expect(changePassword).toHaveBeenCalledWith('old-password-1', 'correct-horse-8');
    expect(fixture.nativeElement.textContent).toContain('Password changed.');
  });

  it('will not reach the new password without the current one', async () => {
    await submitFrom('currentPassword');

    expect(verifyCurrentPassword).not.toHaveBeenCalled();
    expect(changePassword).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain('Enter your current password.');
    expect(fixture.nativeElement.querySelector('#newPassword')).toBeNull();
  });

  it('reports a wrong current password as wrong, at the step that asked for it', async () => {
    verifyCurrentPassword.and.rejectWith({ code: 'invalid_credentials', status: 400 });
    await unlock('not-my-password');

    expect(fixture.nativeElement.textContent).toContain('Email or password is incorrect.');
    // And the gate stayed shut — reported before anything else was typed.
    expect(fixture.nativeElement.querySelector('#newPassword')).toBeNull();
    expect(changePassword).not.toHaveBeenCalled();
  });

  it('maps the server-side reauthentication refusal', async () => {
    // Supabase's "Secure password change" can refuse even when the field was
    // filled correctly, if the session is not recent enough. It can surface at
    // either step; this is the write, which is where it actually bites.
    changePassword.and.rejectWith({ code: 'reauthentication_needed' });
    await unlock();
    await submitNewPassword('correct-horse-8');

    expect(fixture.nativeElement.textContent).toContain('sign in again');
  });

  it('returns to the locked step after a successful change', async () => {
    await unlock();
    await submitNewPassword('correct-horse-8');

    // The password just proved is no longer the current one, so leaving the
    // new-password fields open would invite a second change that cannot work.
    expect(fixture.nativeElement.querySelector('#currentPassword')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('#newPassword')).toBeNull();
    expect((fixture.nativeElement.querySelector('#currentPassword') as HTMLInputElement).value).toBe('');
  });

  it('warns that other devices will be signed out', async () => {
    await unlock();

    expect(fixture.nativeElement.textContent).toContain('signs you out on your other devices');
  });
});
