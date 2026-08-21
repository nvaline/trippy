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
 * The second half of F-132. Even with `ready` fixed, the form is seeded from a
 * one-time read, so a profile that arrives after construction — a periodic
 * TOKEN_REFRESHED re-read, or any load the guard didn't cover — leaves the
 * form showing blanks over real data. Saving then writes those blanks.
 *
 * These are rendering tests: the defect is entirely about what the inputs hold
 * at the moment the user presses Save.
 *
 * Since F-186 the handles no longer ride on the profile — they come from
 * payment_handles_for() — so the same late-arrival hazard now exists on two
 * independent sources, and the last test covers the new one: a failed handle
 * read must not turn Save into a wipe.
 */
describe('profile form sync', () => {
  let fixture: ComponentFixture<ProfileComponent>;
  let profile: ReturnType<typeof signal<Profile | null>>;
  let updateProfile: jasmine.Spy;
  let loadOwnPaymentHandles: jasmine.Spy;
  let loadOwnNames: jasmine.Spy;

  function row(overrides: Partial<Profile> = {}): Profile {
    return {
      id: 'u1',
      display_name: 'Real Name',
      avatar_url: null,
      theme_preference: 'system',
      ...overrides,
    };
  }

  const HANDLES = {
    id: 'u1',
    venmo_handle: 'my-venmo',
    cashapp_handle: '$my-cashapp',
    paypal_handle: 'my-paypal',
    zelle_handle: 'me@example.com',
  };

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
    loadOwnPaymentHandles = jasmine
      .createSpy('loadOwnPaymentHandles')
      .and.resolveTo(HANDLES);

    loadOwnNames = jasmine
      .createSpy('loadOwnNames')
      .and.resolveTo({ first_name: 'Real', last_name: 'Name' });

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
            updateProfile,
            loadOwnPaymentHandles,
            loadOwnNames,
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

  it('fills the form when the profile arrives after construction', async () => {
    expect(value('displayName')).withContext('starts empty — the bug is real').toBe('');

    profile.set(row());
    await fixture.whenStable();
    fixture.detectChanges();

    expect(value('displayName')).toBe('Real Name');
    expect(value('venmoHandle')).toBe('my-venmo');
    expect(value('cashappHandle')).toBe('$my-cashapp');
    expect(value('paypalHandle')).toBe('my-paypal');
  });

  it('does not send empty handles when saving after a late-arriving profile', async () => {
    // The exact failure: profile arrives late, user saves, handles are wiped.
    profile.set(row());
    await fixture.whenStable();
    fixture.detectChanges();

    fixture.nativeElement.querySelector('form').dispatchEvent(new Event('submit'));
    await fixture.whenStable();

    expect(updateProfile).toHaveBeenCalledWith({
      display_name: 'Real Name',
      first_name: 'Real',
      last_name: 'Name',
      venmo_handle: 'my-venmo',
      cashapp_handle: '$my-cashapp',
      paypal_handle: 'my-paypal',
      zelle_handle: 'me@example.com',
    });
  });

  it('never overwrites what the user has typed', async () => {
    profile.set(row());
    await fixture.whenStable();
    fixture.detectChanges();

    type('displayName', 'Half-typed edit');
    // A background refresh lands mid-edit.
    profile.set(row({ display_name: 'Server Name' }));
    fixture.detectChanges();

    expect(value('displayName')).toBe('Half-typed edit');
  });

  it('omits the handles from the save when reading them failed', async () => {
    // F-186 moved the handles behind an RPC, so reading them can now fail on
    // its own. The three inputs then sit empty for a reason that has nothing
    // to do with the user, and sending them would wipe real handles.
    // Re-created after arming the failure: the component reads its handles in
    // the constructor, so the one built in beforeEach already succeeded.
    loadOwnPaymentHandles.and.resolveTo(null);
    fixture = TestBed.createComponent(ProfileComponent);
    fixture.detectChanges();

    profile.set(row());
    await fixture.whenStable();
    fixture.detectChanges();

    fixture.nativeElement.querySelector('form').dispatchEvent(new Event('submit'));
    await fixture.whenStable();

    // The handles are omitted because their read failed; the display name and
    // the real names are not, because those reads succeeded and the values
    // come from the form the user is looking at.
    expect(updateProfile).toHaveBeenCalledWith({
      display_name: 'Real Name',
      first_name: 'Real',
      last_name: 'Name',
    });
  });

  it('omits the real names from the save when reading them failed', async () => {
    // The same failure the handles have, for the same structural reason: these
    // columns carry no select grant either, so they come back through an RPC
    // that can fail on its own. Two empty inputs then look exactly like "the
    // user cleared them", and saving that would overwrite a real name with a
    // blank — which the column's own non-blank check would reject for
    // first_name, turning a failed read into a failed save with a confusing
    // message.
    loadOwnNames.and.resolveTo(null);
    fixture = TestBed.createComponent(ProfileComponent);
    fixture.detectChanges();

    profile.set(row());
    await fixture.whenStable();
    fixture.detectChanges();

    // Fill them so the form is valid — the point is that they are not SENT,
    // not that the form refuses to submit.
    type('firstName', 'Typed');
    type('lastName', 'Anyway');
    fixture.nativeElement.querySelector('form').dispatchEvent(new Event('submit'));
    await fixture.whenStable();

    expect(updateProfile).toHaveBeenCalled();
    const patch = updateProfile.calls.mostRecent().args[0] as Record<string, unknown>;
    expect(Object.keys(patch)).not.toContain('first_name');
    expect(Object.keys(patch)).not.toContain('last_name');
  });
});
