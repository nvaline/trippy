import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { DashboardComponent } from './dashboard.component';
import { ExperienceService } from './experience.service';
import { AuthService } from '../core/auth.service';
import { FriendsService } from '../friends/friends.service';
import { MemberInvitesService } from '../experiences/member-invites.service';
import { NotificationsService } from '../core/notifications.service';
import { experienceServiceStub, friendsServiceStub, memberInvitesServiceStub, pushServiceStub } from '../../testing/store-stubs';
import { PushService } from '../core/push.service';
import { createViewport, Viewport } from '../../testing/viewport';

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
 *
 * **It measures in a 390px iframe, not a 390px `<div>`, and that distinction is
 * the whole spec** (see `src/testing/viewport.ts`). The first version narrowed
 * the fixture's host element, which does nothing to the media queries: `sm:`
 * and up still applied, so it measured the desktop header crammed into a phone
 * box — a layout no device renders, with 9.94px of slack. It passed on Windows
 * and failed in CI, where Chrome has no Segoe UI and drew the wordmark ~4.6px
 * wider. That was a broken harness reporting a product bug that did not exist,
 * so this file now opens a real viewport and `phone layout is in effect` below
 * fails loudly if it ever stops being one.
 */
describe('DashboardComponent — the header fits on a phone', () => {
  let fixture: ComponentFixture<DashboardComponent>;
  let viewport: Viewport;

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
        { provide: PushService, useValue: pushServiceStub() },
        provideRouter([]),
        {
          provide: ExperienceService,
          useValue: experienceServiceStub(),
        },
        {
          provide: AuthService,
          useValue: { profile: signal({ display_name: 'Dana Longname', avatar_url: null }) },
        },
        { provide: FriendsService, useValue: friendsServiceStub() },
        {
          provide: MemberInvitesService,
          useValue: memberInvitesServiceStub(),
        },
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
            dismiss: () => Promise.resolve(),
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(DashboardComponent);
    fixture.detectChanges();

    // Move the rendered component into a viewport that is actually a phone, so
    // the `sm:` variants resolve the way they do on the device.
    viewport = createViewport(PHONE_WIDTH);
    viewport.mount(fixture.nativeElement);
    fixture.detectChanges();
  });

  afterEach(() => viewport?.destroy());

  it('lays the header out at the width under test, so the measurements mean something', () => {
    // Guards the spec: if the viewport constraint stops applying, everything
    // below passes on a 1200px-wide header and measures nothing.
    expect(viewport.stylesheetReached())
      .withContext('Tailwind did not reach the iframe; every box below would measure ~0')
      .toBeTrue();
    expect(headerRow().clientWidth).toBeLessThanOrEqual(PHONE_WIDTH);
    expect(avatarLink()).not.toBeNull();
  });

  it('measures the phone layout, not the desktop one in a narrow box', () => {
    // The failure this file was rewritten for. Constraining an *element* leaves
    // `sm:` applying, and the header measured then is one no phone renders. The
    // button is the tell: `h-11 w-11` with an icon below `sm`, `sm:w-auto
    // sm:px-4` with the "+ New experience" label above it.
    const label = fixture.nativeElement.querySelector('button[aria-label="New experience"] span');

    expect(viewport.document.defaultView!.getComputedStyle(label).display)
      .withContext('the desktop button label is visible, so this is not a phone viewport')
      .toBe('none');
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
