import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { DashboardComponent } from './dashboard.component';
import { ExperienceService } from './experience.service';
import { AuthService } from '../core/auth.service';
import { FriendsService } from '../friends/friends.service';
import { MemberInvitesService } from '../experiences/member-invites.service';
import { AppNotification, NotificationsService } from '../core/notifications.service';
import { experienceServiceStub, friendsServiceStub, memberInvitesServiceStub, pushServiceStub } from '../../testing/store-stubs';
import { PushService } from '../core/push.service';

/**
 * The notifications section on the dashboard (F-143) — the surface that
 * finally reads rows the database had been writing since the table existed.
 *
 * `notifications-e2e.mjs` proves the rows and the policies; this proves the
 * section renders them, distinguishes read from unread, and does not appear
 * at all when there is nothing to say.
 */
describe('DashboardComponent — notifications', () => {
  let fixture: ComponentFixture<DashboardComponent>;
  let notifications: ReturnType<typeof signal<AppNotification[]>>;
  let markRead: jasmine.Spy;
  let markAllRead: jasmine.Spy;
  let dismiss: jasmine.Spy;

  const unread: AppNotification = {
    id: 'n1',
    body: 'The experience "Tahoe Trip 2026" was deleted and is no longer available.',
    experienceId: null,
    actorId: null,
    readAt: null,
    createdAt: new Date('2026-08-05T10:00:00Z'),
  };
  const read: AppNotification = {
    id: 'n2',
    body: '"Sushi dinner" on Tue, Aug 11 was removed from Kyoto Autumn 2026.',
    experienceId: 'e1',
    actorId: 'u2',
    readAt: new Date('2026-08-05T11:00:00Z'),
    createdAt: new Date('2026-08-05T09:00:00Z'),
  };

  async function setup(initial: AppNotification[]): Promise<void> {
    notifications = signal<AppNotification[]>(initial);
    markRead = jasmine.createSpy('markRead').and.resolveTo(undefined);
    markAllRead = jasmine.createSpy('markAllRead').and.resolveTo(undefined);
    dismiss = jasmine.createSpy('dismiss').and.resolveTo(true);

    await TestBed.configureTestingModule({
      imports: [DashboardComponent],
      providers: [
        { provide: PushService, useValue: pushServiceStub() },
        provideRouter([]),
        {
          provide: ExperienceService,
          useValue: experienceServiceStub(),
        },
        { provide: AuthService, useValue: { profile: signal({ display_name: 'Me', avatar_url: null }) } },
        { provide: FriendsService, useValue: friendsServiceStub() },
        {
          provide: MemberInvitesService,
          useValue: memberInvitesServiceStub(),
        },
        {
          provide: NotificationsService,
          useValue: {
            refresh: () => undefined,
            notifications: notifications.asReadonly(),
            unreadCount: signal(initial.filter((n) => n.readAt === null).length),
            loadFailed: signal(false),
            load: () => Promise.resolve(),
            markRead,
            markAllRead,
            dismiss,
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

  it('shows no section at all when there is nothing to say', async () => {
    await setup([]);
    expect(text()).not.toContain('Notifications');
  });

  it('renders the notification body verbatim', async () => {
    // The body is self-contained by design — experience_id is nulled when the
    // experience goes — so the text on screen is the whole message.
    await setup([unread]);
    expect(text()).toContain('Notifications');
    expect(text()).toContain('was deleted and is no longer available');
  });

  it('counts the unread ones in a badge', async () => {
    await setup([unread, read]);
    expect(text()).toContain('Notifications');
    expect(text()).toContain('1');
  });

  it('offers "Mark read" only on the unread one', async () => {
    await setup([unread, read]);
    const markButtons = Array.from(fixture.nativeElement.querySelectorAll('button')).filter(
      (b) => (b as HTMLButtonElement).textContent?.trim() === 'Mark read',
    );
    expect(markButtons.length).toBe(1);
  });

  it('marks one read through the service', async () => {
    await setup([unread]);
    button('Mark read')!.click();
    await fixture.whenStable();
    expect(markRead).toHaveBeenCalledWith('n1');
  });

  it('marks everything read from the header action', async () => {
    await setup([unread, read]);
    button('Mark all read')!.click();
    await fixture.whenStable();
    expect(markAllRead).toHaveBeenCalled();
  });

  it('hides "Mark all read" once nothing is unread', async () => {
    await setup([read]);
    expect(button('Mark all read')).toBeUndefined();
  });

  it('dismisses through the service', async () => {
    await setup([unread]);
    const dismissButton = fixture.nativeElement.querySelector('[aria-label^="Dismiss notification"]') as HTMLButtonElement;
    dismissButton.click();
    await fixture.whenStable();
    expect(dismiss).toHaveBeenCalledWith('n1');
  });

  it('says so when a dismiss fails rather than leaving it looking ignored', async () => {
    await setup([unread]);
    dismiss.and.resolveTo(false);

    (fixture.nativeElement.querySelector('[aria-label^="Dismiss notification"]') as HTMLButtonElement).click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(text()).toContain("Couldn't dismiss that notification");
  });
});
