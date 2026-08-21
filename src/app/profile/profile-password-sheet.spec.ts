import { BlocksService } from '../friends/blocks.service';
import { blocksServiceStub, pushServiceStub } from '../../testing/store-stubs';
import { PushService } from '../core/push.service';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ProfileComponent } from './profile.component';
import { AuthService } from '../core/auth.service';
import { MIN_PASSWORD_LENGTH } from '../core/password-policy';
import { ThemeService } from '../core/theme.service';

/**
 * The password sheet as a *surface*: the row that opens it, the length gate on
 * the new-password fields, and what closing it leaves behind.
 *
 * None of this is visible to the two suites beside it, which fill the form
 * straight through. The assertions that matter most here are the ones about a
 * field being **disabled** — a gate that quietly stopped gating would leave
 * every other password spec green, because they all type a long current
 * password first and never notice the fields were open the whole time.
 */
describe('profile — the password sheet', () => {
  let fixture: ComponentFixture<ProfileComponent>;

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

  beforeEach(async () => {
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

  it('locks the new-password fields until the current one is long enough', () => {
    openSheet();

    expect(field('newPassword')!.disabled).withContext('empty').toBeTrue();
    expect(field('confirmPassword')!.disabled).withContext('empty').toBeTrue();
    expect(fixture.nativeElement.textContent).toContain('Enter your current password to unlock these.');

    // One short of the minimum is still locked — the boundary, not just "some
    // text present", which is what a truthy check would have accepted.
    type('currentPassword', 'x'.repeat(MIN_PASSWORD_LENGTH - 1));
    expect(field('newPassword')!.disabled).withContext('one short').toBeTrue();

    type('currentPassword', 'x'.repeat(MIN_PASSWORD_LENGTH));
    expect(field('newPassword')!.disabled).withContext('at the minimum').toBeFalse();
    expect(field('confirmPassword')!.disabled).withContext('at the minimum').toBeFalse();
    expect(fixture.nativeElement.textContent).not.toContain('Enter your current password to unlock these.');
  });

  it('locks them again — without discarding what was typed into them', () => {
    openSheet();
    type('currentPassword', 'my-real-password');
    type('newPassword', 'long-enough-password');

    // Deleting back past the boundary must not destroy a new password already
    // typed: the user is correcting a typo in the field above, not starting over.
    type('currentPassword', 'short');

    expect(field('newPassword')!.disabled).toBeTrue();
    expect(field('newPassword')!.value).toBe('long-enough-password');

    type('currentPassword', 'my-real-password');
    expect(field('newPassword')!.disabled).toBeFalse();
    expect(field('newPassword')!.value).toBe('long-enough-password');
  });

  it('never claims the current password is right, only that it is long enough', () => {
    openSheet();
    type('currentPassword', 'definitely-not-my-password');

    // Nothing here has asked the server anything. Wording that implied
    // otherwise ("confirmed", "verified") would be a claim the app cannot back
    // up until submit — see F-100.
    const text = fixture.nativeElement.textContent as string;
    expect(text).not.toMatch(/confirmed|verified/i);
    expect(text).toContain('It is checked when you submit.');
  });

  it('reopens clean rather than showing the last visit’s state', async () => {
    openSheet();
    type('currentPassword', 'my-real-password');
    type('newPassword', 'long-enough-password');

    fixture.nativeElement.querySelector('[aria-label="Back"]').click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[role="dialog"]')).toBeNull();

    openSheet();

    expect(field('currentPassword')!.value).toBe('');
    expect(field('newPassword')!.disabled).toBeTrue();
  });

  it('forgets the typed passwords when the sheet closes, not when it next opens', () => {
    // Reaching past the template on purpose. Both open and close reset, so the
    // spec above passes with the close-side reset deleted — it is the *open*
    // that makes a reopened sheet look clean. The property being asserted here
    // is that plaintext passwords do not sit in the controls of a
    // still-mounted profile page after the user walks away from the sheet, and
    // there is no DOM to read them from once the sheet unmounts.
    const form = (fixture.componentInstance as unknown as {
      passwordForm: { getRawValue(): { currentPassword: string; password: string; confirmPassword: string } };
    }).passwordForm;

    openSheet();
    type('currentPassword', 'my-real-password');
    type('newPassword', 'long-enough-password');
    type('confirmPassword', 'long-enough-password');
    expect(form.getRawValue().currentPassword).toBe('my-real-password');

    fixture.nativeElement.querySelector('[aria-label="Back"]').click();
    fixture.detectChanges();

    expect(form.getRawValue().currentPassword).toBeFalsy();
    expect(form.getRawValue().password).toBeFalsy();
    expect(form.getRawValue().confirmPassword).toBeFalsy();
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
