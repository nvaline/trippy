import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { DashboardComponent } from './dashboard.component';
import { ExperienceService } from './experience.service';
import { AuthService } from '../core/auth.service';
import { FriendsService } from '../friends/friends.service';
import { MemberInvitesService, MyExperienceInvite } from '../experiences/shell/member-invites.service';
import { NotificationsService } from '../core/notifications.service';
import { experienceServiceStub, friendsServiceStub, memberInvitesServiceStub, pushServiceStub } from '../../testing/store-stubs';
import { PushService } from '../core/push.service';

/**
 * The invitee's half of F-150 — the one surface the three-account e2e suite
 * cannot reach, because rendering it needs a browser signed in as the
 * invitee. `invite-flow-e2e.mjs` proves the RPCs beneath these buttons; this
 * proves the card exists, shows who is asking, and wires the two buttons to
 * the right calls.
 *
 * Accept is the interesting one: joining changes what the experiences cache
 * should contain, so it must reload before navigating, or the detail route's
 * resolver looks up an experience the cache has never heard of and the user
 * lands on a blank page having just accepted.
 */
describe('DashboardComponent — invitations', () => {
  let fixture: ComponentFixture<DashboardComponent>;
  let invites: ReturnType<typeof signal<MyExperienceInvite[]>>;
  let accept: jasmine.Spy;
  let decline: jasmine.Spy;
  let load: jasmine.Spy;
  let navigate: jasmine.Spy;

  const invite: MyExperienceInvite = {
    inviteId: 'invite-1',
    experienceId: 'exp-9',
    experienceName: 'Tahoe Trip 2026',
    invitedBy: 'dana-id',
    invitedByName: 'Dana',
    createdAt: new Date('2026-08-05T12:00:00Z'),
  };

  async function setup(initial: MyExperienceInvite[]): Promise<void> {
    invites = signal<MyExperienceInvite[]>(initial);
    accept = jasmine.createSpy('accept').and.resolveTo('exp-9');
    decline = jasmine.createSpy('decline').and.resolveTo(undefined);
    load = jasmine.createSpy('load').and.resolveTo(undefined);

    await TestBed.configureTestingModule({
      imports: [DashboardComponent],
      providers: [
        { provide: PushService, useValue: pushServiceStub() },
        provideRouter([]),
        {
          provide: ExperienceService,
          useValue: experienceServiceStub({ load }),
        },
        { provide: AuthService, useValue: { profile: signal({ display_name: 'Me', avatar_url: null }) } },
        { provide: FriendsService, useValue: friendsServiceStub() },
        {
          provide: MemberInvitesService,
          useValue: memberInvitesServiceStub({
            myInvites: invites.asReadonly(),
            accept,
            decline,
          }),
        },
        // Not exercised here, but the component injects it (F-143), and
        // without a stub the real service is constructed and reaches for
        // SupabaseService.
        {
          provide: NotificationsService,
          useValue: {
            refresh: () => undefined,
            notifications: signal([]),
            unreadCount: signal(0),
            loadFailed: signal(false),
            load: () => Promise.resolve(),
            markRead: () => Promise.resolve(),
            markAllRead: () => Promise.resolve(),
            dismiss: () => Promise.resolve(true),
          },
        },
      ],
    }).compileComponents();

    navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    fixture = TestBed.createComponent(DashboardComponent);
    fixture.detectChanges();
  }

  function button(label: string): HTMLButtonElement | undefined {
    return Array.from(fixture.nativeElement.querySelectorAll('button')).find(
      (b) => (b as HTMLButtonElement).textContent?.trim() === label,
    ) as HTMLButtonElement | undefined;
  }

  it('shows nothing at all when there are no invitations', async () => {
    await setup([]);
    expect(fixture.nativeElement.textContent).not.toContain('Invitations');
  });

  it('names the experience and who invited you', async () => {
    await setup([invite]);
    const text = fixture.nativeElement.textContent;
    expect(text).toContain('Invitations');
    expect(text).toContain('Tahoe Trip 2026');
    expect(text).toContain('Dana invited you');
  });

  it('accepts, refreshes the cache, then navigates into the experience', async () => {
    await setup([invite]);
    button('Accept')!.click();
    await fixture.whenStable();

    expect(accept).toHaveBeenCalledWith('invite-1');
    // Order matters: navigating before the reload lands on a resolver that
    // cannot find the just-joined experience.
    expect(load).toHaveBeenCalledBefore(navigate);
    expect(navigate).toHaveBeenCalledWith(['/experiences', 'exp-9']);
  });

  it('declines without navigating anywhere', async () => {
    await setup([invite]);
    button('Decline')!.click();
    await fixture.whenStable();

    expect(decline).toHaveBeenCalledWith('invite-1');
    expect(navigate).not.toHaveBeenCalled();
  });

  it('surfaces a failure instead of silently doing nothing', async () => {
    await setup([invite]);
    accept.and.rejectWith(new Error('nope'));

    button('Accept')!.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain("Couldn't accept the invitation");
    expect(navigate).not.toHaveBeenCalled();
  });

  it('re-enables the buttons after a failure, so a retry is possible', async () => {
    await setup([invite]);
    accept.and.rejectWith(new Error('nope'));

    button('Accept')!.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(button('Accept')!.disabled).toBe(false);
  });

  it('renders one card per invitation', async () => {
    await setup([invite, { ...invite, inviteId: 'invite-2', experienceName: 'Sarah’s Wedding' }]);
    const text = fixture.nativeElement.textContent;
    expect(text).toContain('Tahoe Trip 2026');
    expect(text).toContain('Sarah’s Wedding');
  });
});
