import { BlocksService } from '../friends/blocks.service';
import { blocksServiceStub, pushServiceStub } from '../../testing/store-stubs';
import { PushService } from '../core/push.service';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ProfileComponent } from './profile.component';
import { AuthService, type Profile } from '../core/auth.service';
import { ThemeService } from '../core/theme.service';

/**
 * The identity header's late-arrival case — what remains of F-132's second
 * half once the flat form is gone.
 *
 * The header reads `authService.profile()` directly rather than through a
 * form control, so there is no "pristine" to guard here the way the old flat
 * form needed: a late-arriving profile simply renders, the same as any other
 * signal read. What still needs pinning is that it renders at all once it
 * arrives, and that the avatar upload flow — which this redesign left
 * completely alone — still works.
 *
 * The old "never overwrites what the user has typed" / "omits a field when
 * its read failed" contracts moved to the surfaces that now actually hold
 * editable state: `profile-name-sheet.spec.ts` (the sheet must not repatch
 * itself while open, and must refuse to save before names have loaded) and
 * `profile-handle-rows.spec.ts` (a row must not repatch itself while it is
 * the one being edited).
 */
describe('profile — identity header sync and avatar upload', () => {
  let fixture: ComponentFixture<ProfileComponent>;
  let profile: ReturnType<typeof signal<Profile | null>>;
  let uploadAvatar: jasmine.Spy;

  function row(overrides: Partial<Profile> = {}): Profile {
    return {
      id: 'u1',
      display_name: 'Real Name',
      avatar_url: null,
      theme_preference: 'system',
      ...overrides,
    };
  }

  function text(): string {
    return fixture.nativeElement.textContent as string;
  }

  beforeEach(async () => {
    profile = signal<Profile | null>(null);
    uploadAvatar = jasmine.createSpy('uploadAvatar').and.resolveTo(undefined);

    await TestBed.configureTestingModule({
      imports: [ProfileComponent],
      providers: [
        { provide: PushService, useValue: pushServiceStub() },
        { provide: BlocksService, useValue: blocksServiceStub() },
        provideRouter([]),
        {
          provide: AuthService,
          useValue: {
            profile,
            session: signal({ user: { email: 'user@example.com' } }),
            updateProfile: () => Promise.resolve(),
            loadOwnPaymentHandles: () =>
              Promise.resolve({ id: 'u1', venmo_handle: null, cashapp_handle: null, paypal_handle: null, zelle_handle: null }),
            loadOwnNames: () => Promise.resolve({ first_name: 'Real', last_name: 'Name' }),
            uploadAvatar,
            signOut: () => Promise.resolve(),
            changePassword: () => Promise.resolve(),
          },
        },
        {
          provide: ThemeService,
          useValue: { preference: signal('system'), setPreference: () => undefined },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ProfileComponent);
    fixture.detectChanges();
  });

  it('shows the email until a profile arrives, then the display name', async () => {
    expect(text()).withContext('starts on the email — no profile yet').toContain('user@example.com');
    expect(text()).not.toContain('Real Name');

    profile.set(row());
    fixture.detectChanges();

    expect(text()).toContain('Real Name');
  });

  it('uploads a selected avatar', async () => {
    profile.set(row());
    fixture.detectChanges();

    const input: HTMLInputElement = fixture.nativeElement.querySelector('input[type="file"]');
    const file = new File(['x'], 'avatar.png', { type: 'image/png' });
    Object.defineProperty(input, 'files', { value: [file] });
    input.dispatchEvent(new Event('change'));
    await fixture.whenStable();

    expect(uploadAvatar).toHaveBeenCalledWith(file);
  });

  it('reports an upload failure without losing the rest of the screen', async () => {
    uploadAvatar.and.rejectWith(new Error('Too large'));
    profile.set(row());
    fixture.detectChanges();

    const input: HTMLInputElement = fixture.nativeElement.querySelector('input[type="file"]');
    const file = new File(['x'], 'avatar.png', { type: 'image/png' });
    Object.defineProperty(input, 'files', { value: [file] });
    input.dispatchEvent(new Event('change'));
    await fixture.whenStable();
    fixture.detectChanges();

    expect(text()).toContain('Too large');
    // The rest of the screen is still there — a failed upload isn't a failed page.
    expect(text()).toContain('Real Name');
  });
});
