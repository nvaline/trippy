import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { DashboardComponent } from './dashboard.component';
import { ExperienceService } from './experience.service';
import { AuthService } from '../core/auth.service';
import { FriendsService } from '../friends/friends.service';
import { MemberInvitesService } from '../experiences/shell/member-invites.service';
import { AppNotification, NotificationsService } from '../core/notifications.service';
import {
  experienceServiceStub,
  friendsServiceStub,
  memberInvitesServiceStub,
  pushServiceStub,
} from '../../testing/store-stubs';
import { PushService } from '../core/push.service';

/**
 * The Activity badge on the dashboard's nav.
 *
 * Notifications used to be a block on this page, so they surfaced PASSIVELY —
 * you saw them because they were in front of you. They live on their own screen
 * now, which means this badge is doing the entire job that block used to do: a
 * badge that stops updating makes notifications invisible rather than merely
 * inconvenient.
 *
 * That is the whole reason this file exists. The rows themselves are
 * `activity.spec.ts`'s subject; what is pinned here is that the way IN still
 * announces itself.
 */
describe('DashboardComponent — the Activity badge', () => {
  let fixture: ComponentFixture<DashboardComponent>;

  const unread: AppNotification = {
    id: 'n1',
    body: 'Ada assigned you charcoal.',
    experienceId: 'e1',
    actorId: 'u2',
    readAt: null,
    createdAt: new Date('2026-08-05T10:00:00Z'),
  };
  const read: AppNotification = { ...unread, id: 'n2', readAt: new Date('2026-08-05T11:00:00Z') };

  async function setup(initial: AppNotification[]): Promise<void> {
    await TestBed.configureTestingModule({
      imports: [DashboardComponent],
      providers: [
        { provide: PushService, useValue: pushServiceStub() },
        provideRouter([]),
        { provide: ExperienceService, useValue: experienceServiceStub() },
        { provide: AuthService, useValue: { profile: signal({ display_name: 'Me', avatar_url: null }) } },
        { provide: FriendsService, useValue: friendsServiceStub() },
        { provide: MemberInvitesService, useValue: memberInvitesServiceStub() },
        {
          provide: NotificationsService,
          useValue: {
            refresh: () => undefined,
            notifications: signal(initial).asReadonly(),
            unreadCount: signal(initial.filter((n) => n.readAt === null).length),
            loadFailed: signal(false),
            load: () => Promise.resolve(),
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

  const activityLink = (): HTMLAnchorElement =>
    fixture.nativeElement.querySelector('a[href="/notifications"]') as HTMLAnchorElement;

  it('offers a way into Activity from the dashboard nav', async () => {
    await setup([]);
    expect(activityLink()).withContext('the only entry point since the block was retired').toBeTruthy();
    expect(activityLink().textContent).toContain('Activity');
  });

  it('counts the unread ones on the badge', async () => {
    await setup([unread, read]);
    expect(activityLink().textContent).toContain('1');
  });

  it('shows no badge when nothing is unread', async () => {
    // A badge that is always there stops meaning anything.
    await setup([read]);
    expect(activityLink().textContent?.replace('Activity', '').trim()).toBe('');
  });

  it('no longer renders notifications on the dashboard itself', async () => {
    // The move, asserted from the side it left: the rows are on their own
    // screen, and leaving a copy here would be two places to keep true.
    await setup([unread]);
    expect(fixture.nativeElement.textContent).not.toContain('Ada assigned you charcoal.');
  });
});
