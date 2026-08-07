import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { DashboardComponent } from './dashboard.component';
import { ExperienceService } from './experience.service';
import { AuthService } from '../core/auth.service';
import { FriendsService } from '../friends/friends.service';
import { MemberInvitesService } from '../experiences/member-invites.service';
import { NotificationsService } from '../core/notifications.service';

/**
 * F-219: the dashboard rendered a failed notifications *or* invitations fetch
 * as "you have none".
 *
 * `NotificationsService` had built `loadFailed` for exactly this and no
 * template read it, so both sections lived behind a `length > 0` guard and a
 * failed load removed them entirely — taking `notificationError` with them, the
 * one error line that existed. `MemberInvitesService` had no failure signal at
 * all. The two things this screen exists to tell you are "an experience you
 * were in was deleted" and "someone invited you into a trip"; both failed
 * closed and silent.
 *
 * These specs assert the distinction the signals exist to make: empty renders
 * nothing, failed renders a reason and a way to retry.
 */
describe('DashboardComponent — failed loads are not empty states', () => {
  let fixture: ComponentFixture<DashboardComponent>;
  let notificationsFailed: ReturnType<typeof signal<boolean>>;
  let invitesFailed: ReturnType<typeof signal<boolean>>;
  let loadNotifications: jasmine.Spy;
  let loadMyInvites: jasmine.Spy;

  async function setup(options: { notifications: boolean; invites: boolean }): Promise<void> {
    notificationsFailed = signal(options.notifications);
    invitesFailed = signal(options.invites);
    loadNotifications = jasmine.createSpy('load').and.resolveTo(undefined);
    loadMyInvites = jasmine.createSpy('loadMyInvites').and.resolveTo(undefined);

    await TestBed.configureTestingModule({
      imports: [DashboardComponent],
      providers: [
        provideRouter([]),
        {
          provide: ExperienceService,
          useValue: {
            experiences: signal([]),
            loading: signal(false),
            loadFailed: signal(false),
            load: () => Promise.resolve(),
          },
        },
        { provide: AuthService, useValue: { profile: signal({ display_name: 'Me', avatar_url: null }) } },
        { provide: FriendsService, useValue: { incomingRequests: signal([]) } },
        {
          provide: MemberInvitesService,
          useValue: {
            // Empty in both cases — the point is that empty-because-failed and
            // empty-because-empty must not render the same.
            myInvites: signal([]),
            loadFailed: invitesFailed.asReadonly(),
            loadMyInvites,
            accept: () => Promise.resolve(),
            decline: () => Promise.resolve(),
          },
        },
        {
          provide: NotificationsService,
          useValue: {
            notifications: signal([]),
            unreadCount: signal(0),
            loadFailed: notificationsFailed.asReadonly(),
            load: loadNotifications,
            markRead: () => Promise.resolve(),
            markAllRead: () => Promise.resolve(),
            dismiss: () => Promise.resolve(true),
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(DashboardComponent);
    fixture.detectChanges();
  }

  const text = () => fixture.nativeElement.textContent as string;
  const button = (label: string): HTMLButtonElement | undefined =>
    Array.from(fixture.nativeElement.querySelectorAll('button')).find(
      (b) => (b as HTMLButtonElement).textContent?.trim() === label,
    ) as HTMLButtonElement | undefined;

  it('shows neither section when both loads succeeded and there is genuinely nothing', async () => {
    await setup({ notifications: false, invites: false });
    expect(text()).not.toContain('Notifications');
    expect(text()).not.toContain('Invitations');
  });

  it('says so when the notifications fetch failed, instead of hiding the section', async () => {
    await setup({ notifications: true, invites: false });
    expect(text()).toContain('Notifications');
    expect(text()).toContain("Couldn't load your notifications");
    // The invitations half is independent and succeeded.
    expect(text()).not.toContain('Invitations');
  });

  it('says so when the invitations fetch failed, instead of hiding the section', async () => {
    await setup({ notifications: false, invites: true });
    expect(text()).toContain('Invitations');
    expect(text()).toContain("Couldn't check your invitations");
    expect(text()).not.toContain('Notifications');
  });

  it('reports both failures at once', async () => {
    await setup({ notifications: true, invites: true });
    expect(text()).toContain("Couldn't load your notifications");
    expect(text()).toContain("Couldn't check your invitations");
  });

  it('retries the notifications fetch through the service', async () => {
    await setup({ notifications: true, invites: false });
    button('Try again')!.click();
    await fixture.whenStable();
    expect(loadNotifications).toHaveBeenCalled();
  });

  it('retries the invitations fetch through the service', async () => {
    await setup({ notifications: false, invites: true });
    button('Try again')!.click();
    await fixture.whenStable();
    expect(loadMyInvites).toHaveBeenCalled();
  });

  it('drops the failure notice once a retry succeeds', async () => {
    await setup({ notifications: true, invites: true });
    notificationsFailed.set(false);
    invitesFailed.set(false);
    fixture.detectChanges();

    expect(text()).not.toContain("Couldn't load your notifications");
    expect(text()).not.toContain("Couldn't check your invitations");
    expect(text()).not.toContain('Notifications');
    expect(text()).not.toContain('Invitations');
  });
});
