import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { DashboardComponent } from './dashboard.component';
import { ExperienceService } from './experience.service';
import { AuthService } from '../core/auth.service';
import { FriendsService } from '../friends/friends.service';
import { FriendRequestSummary } from '../friends/friends';
import { MemberInvitesService } from '../experiences/shell/member-invites.service';
import { NotificationsService } from '../core/notifications.service';
import { experienceServiceStub, friendsServiceStub, memberInvitesServiceStub, pushServiceStub } from '../../testing/store-stubs';
import { PushService } from '../core/push.service';

/**
 * The bottom nav and the FAB (design 6a) — the two fixed elements that
 * replaced the launcher circles and the header's create button.
 *
 * The 44px floor needs asserting here specifically because
 * dashboard-tap-targets.spec.ts measures only `<button>` elements: nav
 * destinations are `<a routerLink>` and would otherwise be the one class of
 * control the floor never reaches.
 */
describe('DashboardComponent — bottom nav and FAB', () => {
  let fixture: ComponentFixture<DashboardComponent>;
  let friends: ReturnType<typeof friendsServiceStub>;

  function makeRequest(id: string): FriendRequestSummary {
    return {
      friendshipId: `friendship-${id}`,
      user: { id, displayName: `User ${id}`, initials: 'UU', color: 'bg-indigo-700' },
      createdAt: new Date('2026-08-01T00:00:00Z'),
    };
  }

  async function setup(incoming: FriendRequestSummary[] = []): Promise<void> {
    friends = friendsServiceStub({ incomingRequests: signal(incoming) });

    await TestBed.configureTestingModule({
      imports: [DashboardComponent],
      providers: [
        { provide: PushService, useValue: pushServiceStub() },
        provideRouter([]),
        { provide: ExperienceService, useValue: experienceServiceStub() },
        { provide: AuthService, useValue: { profile: signal({ display_name: 'Me', avatar_url: null }) } },
        { provide: FriendsService, useValue: friends },
        { provide: MemberInvitesService, useValue: memberInvitesServiceStub() },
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

    fixture = TestBed.createComponent(DashboardComponent);
    fixture.detectChanges();
  }

  function nav(): HTMLElement {
    return fixture.nativeElement.querySelector('nav[aria-label="Primary"]') as HTMLElement;
  }

  function navLinks(): HTMLAnchorElement[] {
    return Array.from(nav().querySelectorAll('a')) as HTMLAnchorElement[];
  }

  function fab(): HTMLButtonElement {
    return fixture.nativeElement.querySelector('button[aria-label="New experience"]') as HTMLButtonElement;
  }

  it('offers exactly Calendar, Map, Friends and Activity — no Home, because this screen is home', async () => {
    await setup();

    // Activity joined when notifications moved off this page. The list is
    // asserted EXACTLY rather than by containment, so a fifth item cannot be
    // added without someone deciding a four-item bar should become five.
    const links = navLinks();
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      '/calendar',
      '/map',
      '/friends',
      '/notifications',
    ]);
    expect(nav().textContent).toContain('Calendar');
    expect(nav().textContent).toContain('Map');
    expect(nav().textContent).toContain('Friends');
    expect(nav().textContent).toContain('Activity');
    expect(nav().textContent).not.toContain('Home');
  });

  it('badges Friends with the pending request count, and hides the badge at zero', async () => {
    await setup([makeRequest('r1'), makeRequest('r2')]);
    const friendsLink = navLinks()[2];
    expect(friendsLink.textContent).toContain('2');

    // A fresh harness with nothing pending: the label alone, no stray digits.
    fixture.destroy();
    TestBed.resetTestingModule();
    await setup([]);
    expect(navLinks()[2].textContent?.trim()).toBe('Friends');
  });

  it('keeps every destination and the FAB on the 44px floor', async () => {
    await setup();

    // Harness guard, tap-targets style: karma loads src/styles.css, so a
    // zero-height nav means the stylesheet did not apply and every measurement
    // below is meaningless.
    expect(nav().getBoundingClientRect().height).toBeGreaterThan(0);

    for (const link of navLinks()) {
      expect(link.getBoundingClientRect().height)
        .withContext(`"${link.textContent?.trim()}" is below the 44px tap floor`)
        .toBeGreaterThanOrEqual(44);
    }

    const fabRect = fab().getBoundingClientRect();
    expect(fabRect.height).toBeGreaterThanOrEqual(44);
    expect(fabRect.width).toBeGreaterThanOrEqual(44);
  });

  it('starts the create flow from the FAB', async () => {
    await setup();
    const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);

    fab().click();

    expect(navigate).toHaveBeenCalledWith(['/experiences/new']);
  });

  it('pads the nav for the device safe area', async () => {
    await setup();

    // env(safe-area-inset-bottom) is 0 in Karma, so class presence is the
    // assertable form. The other half of the contract is viewport-fit=cover in
    // src/index.html — without it the env() reads 0 on the device too.
    expect(nav().classList).toContain('pb-[env(safe-area-inset-bottom)]');
  });

  it('refreshes the friend data on arrival, so the badge is not stale', async () => {
    await setup();

    expect(friends.refresh).toHaveBeenCalled();
  });
});
