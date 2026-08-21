import { BlocksService } from '../friends/blocks.service';
import { blocksServiceStub, pushServiceStub } from '../../testing/store-stubs';
import { PushService } from '../core/push.service';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ProfileComponent } from './profile.component';
import { AuthService } from '../core/auth.service';
import { ThemeService } from '../core/theme.service';

/**
 * The password sheet as a *surface*: the row that opens it, the gate that keeps
 * the new-password fields from existing until the current one is proved, and
 * what closing it leaves behind.
 *
 * None of this is visible to the two rejection suites beside it, which both
 * assume an already-open sheet and an already-passed gate. The assertions that
 * matter most here are the negative ones — a field being *absent* is the whole
 * feature, and a gate that quietly stopped gating would leave every other
 * password spec green.
 */
describe('profile — the password sheet', () => {
  let fixture: ComponentFixture<ProfileComponent>;
  let verifyCurrentPassword: jasmine.Spy;

  function field(id: string): HTMLInputElement | null {
    return fixture.nativeElement.querySelector(`#${id}`);
  }

  function type(id: string, value: string): void {
    const input = field(id)!;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  function button(text: string): HTMLButtonElement | undefined {
    return (Array.from(fixture.nativeElement.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
      b.textContent?.includes(text),
    );
  }

  function openSheet(): void {
    button('Change your password')!.click();
    fixture.detectChanges();
  }

  async function submitFrom(id: string): Promise<void> {
    fixture.nativeElement.querySelector(`#${id}`).closest('form').dispatchEvent(new Event('submit'));
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function unlock(password = 'my-real-password'): Promise<void> {
    type('currentPassword', password);
    await submitFrom('currentPassword');
  }

  beforeEach(async () => {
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
            session: signal({ user: { email: 'me@example.com' } }),
            profile: signal({ display_name: 'Dana', avatar_url: null }),
            loadOwnPaymentHandles: () =>
              Promise.resolve({ id: 'me', venmo_handle: null, cashapp_handle: null, paypal_handle: null, zelle_handle: null }),
            loadOwnNames: () => Promise.resolve({ first_name: 'Real', last_name: 'Name' }),
            updateProfile: () => Promise.resolve(),
            signOut: () => Promise.resolve(),
            verifyCurrentPassword,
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
    await fixture.whenStable();
    fixture.detectChanges();
  });

  it('keeps no password form on the profile page itself', () => {
    // The point of the move: the profile screen no longer carries a password
    // field sitting open at the bottom of it.
    expect(field('currentPassword')).toBeNull();
    expect(field('newPassword')).toBeNull();
    expect(fixture.nativeElement.textContent).toContain('Change your password');
  });

  it('opens the sheet from the row, announcing itself as a dialog', () => {
    openSheet();

    const dialog = fixture.nativeElement.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(field('currentPassword')).not.toBeNull();
  });

  it('does not render the new-password fields until the current one is proved', async () => {
    openSheet();

    expect(field('newPassword')).withContext('locked').toBeNull();
    expect(field('confirmPassword')).withContext('locked').toBeNull();

    await unlock();

    expect(field('newPassword')).withContext('unlocked').not.toBeNull();
    expect(field('confirmPassword')).withContext('unlocked').not.toBeNull();
    expect(verifyCurrentPassword).toHaveBeenCalledWith('my-real-password');
  });

  it('keeps the gate shut when the server refuses the current password', async () => {
    verifyCurrentPassword.and.rejectWith({ code: 'invalid_credentials', status: 400 });
    openSheet();
    await unlock('wrong');

    expect(field('newPassword')).toBeNull();
    expect(field('currentPassword')!.value).withContext('nothing to retype from').toBe('wrong');
  });

  it('reopens locked rather than resuming behind a gate passed earlier', async () => {
    openSheet();
    await unlock();
    expect(field('newPassword')).not.toBeNull();

    button('Cancel')!.click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[role="dialog"]')).toBeNull();

    openSheet();

    expect(field('newPassword')).toBeNull();
    expect(field('currentPassword')!.value).toBe('');
  });

  it('forgets the typed password when the sheet closes, not when it next opens', async () => {
    // Reaching past the template on purpose. Both open and close reset, so the
    // spec above passes with the close-side reset deleted — it is the *open*
    // that makes a reopened sheet look clean. The property being asserted here
    // is that a plaintext password does not sit in a control of a still-mounted
    // profile page after the user walks away from the sheet, and there is no
    // DOM to read it from once the fields unmount.
    const controls = fixture.componentInstance as unknown as {
      verifyForm: { getRawValue(): { currentPassword: string } };
      passwordForm: { getRawValue(): { password: string; confirmPassword: string } };
    };

    openSheet();
    await unlock('my-real-password');
    type('newPassword', 'long-enough-password');
    type('confirmPassword', 'long-enough-password');
    expect(controls.verifyForm.getRawValue().currentPassword).toBe('my-real-password');

    button('Cancel')!.click();
    fixture.detectChanges();

    expect(controls.verifyForm.getRawValue().currentPassword).toBeFalsy();
    expect(controls.passwordForm.getRawValue().password).toBeFalsy();
    expect(controls.passwordForm.getRawValue().confirmPassword).toBeFalsy();
  });

  it('closes on Escape through the shared modal contract', async () => {
    openSheet();

    // appModal listens on its own host, not on the document — see the
    // directive's comment about keeping focus inside the modal.
    fixture.nativeElement
      .querySelector('[role="dialog"]')
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[role="dialog"]')).toBeNull();
  });
});
