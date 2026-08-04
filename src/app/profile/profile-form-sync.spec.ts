import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { ProfileComponent } from './profile.component';
import { AuthService, type Profile } from '../core/auth.service';
import { ThemeService } from '../core/theme.service';

/**
 * The second half of F-132. Even with `ready` fixed, the form is seeded from a
 * one-time read, so a profile that arrives after construction — a periodic
 * TOKEN_REFRESHED re-read, or any load the guard didn't cover — leaves the
 * form showing blanks over real data. Saving then writes those blanks.
 *
 * These are rendering tests: the defect is entirely about what the inputs hold
 * at the moment the user presses Save.
 */
describe('profile form sync', () => {
  let fixture: ComponentFixture<ProfileComponent>;
  let profile: ReturnType<typeof signal<Profile | null>>;
  let updateProfile: jasmine.Spy;

  function row(overrides: Partial<Profile> = {}): Profile {
    return {
      id: 'u1',
      display_name: 'Real Name',
      avatar_url: null,
      venmo_handle: 'my-venmo',
      cashapp_handle: '$my-cashapp',
      paypal_handle: 'my-paypal',
      theme_preference: 'system',
      ...overrides,
    };
  }

  function value(id: string): string {
    return (fixture.nativeElement.querySelector(`#${id}`) as HTMLInputElement).value;
  }

  function type(id: string, text: string): void {
    const input: HTMLInputElement = fixture.nativeElement.querySelector(`#${id}`);
    input.value = text;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  beforeEach(async () => {
    profile = signal<Profile | null>(null);
    updateProfile = jasmine.createSpy('updateProfile').and.resolveTo(undefined);

    await TestBed.configureTestingModule({
      imports: [ProfileComponent],
      providers: [
        provideRouter([]),
        {
          provide: AuthService,
          useValue: {
            profile,
            session: signal({ user: { email: 'user@example.com' } }),
            updateProfile,
            signOut: () => Promise.resolve(),
            updatePassword: () => Promise.resolve(),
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
  });

  it('fills the form when the profile arrives after construction', () => {
    expect(value('displayName')).withContext('starts empty — the bug is real').toBe('');

    profile.set(row());
    fixture.detectChanges();

    expect(value('displayName')).toBe('Real Name');
    expect(value('venmoHandle')).toBe('my-venmo');
    expect(value('cashappHandle')).toBe('$my-cashapp');
    expect(value('paypalHandle')).toBe('my-paypal');
  });

  it('does not send empty handles when saving after a late-arriving profile', async () => {
    // The exact failure: profile arrives late, user saves, handles are wiped.
    profile.set(row());
    fixture.detectChanges();

    fixture.nativeElement.querySelector('form').dispatchEvent(new Event('submit'));
    await fixture.whenStable();

    expect(updateProfile).toHaveBeenCalledWith({
      display_name: 'Real Name',
      venmo_handle: 'my-venmo',
      cashapp_handle: '$my-cashapp',
      paypal_handle: 'my-paypal',
    });
  });

  it('never overwrites what the user has typed', () => {
    profile.set(row());
    fixture.detectChanges();

    type('displayName', 'Half-typed edit');
    // A background refresh lands mid-edit.
    profile.set(row({ display_name: 'Server Name' }));
    fixture.detectChanges();

    expect(value('displayName')).toBe('Half-typed edit');
  });
});
