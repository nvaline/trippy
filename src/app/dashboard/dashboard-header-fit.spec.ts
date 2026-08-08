import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { DashboardComponent } from './dashboard.component';
import { ExperienceService } from './experience.service';
import { AuthService } from '../core/auth.service';
import { FriendsService } from '../friends/friends.service';
import { MemberInvitesService } from '../experiences/member-invites.service';
import { NotificationsService } from '../core/notifications.service';

/**
 * The dashboard header has to fit on a phone.
 *
 * Reported by the user: the profile avatar was **cut off on the right** at small
 * widths. It was a regression from F-103 — the search input had been
 * `hidden sm:block`, and making it visible on phones (correctly: that is the
 * device that needs it) put four items in a row that had comfortably held
 * three, with no instruction about which one gives way.
 *
 * Two separate causes, and fixing either alone leaves it broken:
 *
 * 1. **A flex item will not shrink below its `min-content` width**, and an
 *    `<input>`'s is its default ~20-character size — roughly 170px regardless of
 *    the `w-full` on it. The search box therefore refused to give up space it
 *    was never using. `min-w-0` is what lets a flex child shrink past that.
 * 2. The right-hand group is `shrink-0` and contained a full-width text button.
 *    Even with a fully collapsible search, brand + "+ New experience" + avatar
 *    exceeded 390px on their own.
 *
 * These specs measure boxes rather than reading classes, like
 * `dashboard-tap-targets.spec.ts` — Karma loads `src/styles.css`, so Tailwind
 * actually applies and `getBoundingClientRect` means something.
 */
describe('DashboardComponent — the header fits on a phone', () => {
  let fixture: ComponentFixture<DashboardComponent>;

  /** Narrower than any phone the app targets; 390 is the iPhone reference. */
  const PHONE_WIDTH = 390;

  function header(): HTMLElement {
    return fixture.nativeElement.querySelector('header');
  }

  /** The flex row inside the header, which is what actually overflows. */
  function headerRow(): HTMLElement {
    return header().firstElementChild as HTMLElement;
  }

  function avatarLink(): HTMLElement {
    return fixture.nativeElement.querySelector('a[href="/profile"]');
  }

  beforeEach(async () => {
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
        {
          provide: AuthService,
          useValue: { profile: signal({ display_name: 'Dana Longname', avatar_url: null }) },
        },
        { provide: FriendsService, useValue: { incomingRequests: signal([]) } },
        {
          provide: MemberInvitesService,
          useValue: {
            myInvites: signal([]),
            loadFailed: signal(false),
            loadMyInvites: () => Promise.resolve(),
            accept: () => Promise.resolve(''),
            decline: () => Promise.resolve(),
          },
        },
        {
          provide: NotificationsService,
          useValue: {
            notifications: signal([]),
            unreadCount: signal(0),
            loadFailed: signal(false),
            load: () => Promise.resolve(),
            markRead: () => Promise.resolve(),
            markAllRead: () => Promise.resolve(),
            dismiss: () => Promise.resolve(),
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(DashboardComponent);
    // Constrain the host, so the header lays out as it would on a phone
    // regardless of how wide the Karma browser window happens to be.
    fixture.nativeElement.style.width = `${PHONE_WIDTH}px`;
    fixture.detectChanges();
  });

  it('lays the header out at the width under test, so the measurements mean something', () => {
    // Guards the spec: if the host constraint stops applying, everything below
    // passes on a 1200px-wide header and measures nothing.
    expect(headerRow().clientWidth).toBeLessThanOrEqual(PHONE_WIDTH);
    expect(avatarLink()).not.toBeNull();
  });

  it('does not overflow its own row', () => {
    const row = headerRow();

    expect(row.scrollWidth)
      .withContext(`header content ${row.scrollWidth}px in a ${row.clientWidth}px row`)
      .toBeLessThanOrEqual(row.clientWidth);
  });

  it('keeps the whole profile avatar inside the header', () => {
    // The reported symptom, stated as a measurement: the avatar's right edge
    // must not sit past the header's.
    const avatar = avatarLink().getBoundingClientRect();
    const bounds = header().getBoundingClientRect();

    expect(avatar.right)
      .withContext(`avatar right edge ${avatar.right}px vs header right edge ${bounds.right}px`)
      .toBeLessThanOrEqual(bounds.right);
    // And it is not merely clipped to nothing.
    expect(avatar.width).toBeGreaterThanOrEqual(32);
  });

  it('still shows the search box it exists to make room for', () => {
    // The lazy fix would be to hide the search again, which un-fixes F-103.
    const search: HTMLInputElement = fixture.nativeElement.querySelector('input[name="searchQuery"], input[type="search"]');

    expect(search).not.toBeNull();
    expect(search.getBoundingClientRect().width).toBeGreaterThan(0);
  });
});
