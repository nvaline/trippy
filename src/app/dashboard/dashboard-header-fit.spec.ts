import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { DashboardComponent } from './dashboard.component';
import { ExperienceService } from './experience.service';
import { AuthService } from '../core/auth.service';
import { FriendsService } from '../friends/friends.service';
import { MemberInvitesService } from '../experiences/shell/member-invites.service';
import { NotificationsService } from '../core/notifications.service';
import { experienceServiceStub, friendsServiceStub, memberInvitesServiceStub, pushServiceStub } from '../../testing/store-stubs';
import { PushService } from '../core/push.service';
import { createViewport, Viewport } from '../../testing/viewport';

/**
 * The dashboard header has to fit on a phone.
 *
 * Reported by the user (pre-6a layout): the profile avatar was **cut off on
 * the right** at small widths, because four flex items shared a row that had
 * comfortably held three. The 6a redesign slimmed the header to brand + avatar
 * and moved the search box to its own row in `<main>`, so the historical
 * overflow is structurally unlikely now — but "unlikely" was also true the day
 * it happened, so the measurements stay.
 *
 * These specs measure boxes rather than reading classes, like
 * `dashboard-tap-targets.spec.ts` — Karma loads `src/styles.css`, so Tailwind
 * actually applies and `getBoundingClientRect` means something.
 *
 * **It measures in a 390px iframe, not a 390px `<div>`, and that distinction
 * is the whole spec** (see `src/testing/viewport.ts`). An earlier version
 * narrowed the fixture's host element, which does nothing to media queries or
 * to `position: fixed` — it measured a desktop layout crammed into a phone box,
 * a layout no device renders, and passed on Windows while failing in CI where
 * Chrome has no Segoe UI. The 6a layout has no breakpoint variants, so the
 * harness tell is fixed positioning instead: `viewport is real` below anchors
 * the bottom nav and the FAB to the iframe's 390px, which only holds when the
 * mount is genuinely a viewport.
 */
describe('DashboardComponent — the header fits on a phone', () => {
  let fixture: ComponentFixture<DashboardComponent>;
  let viewport: Viewport;

  /** Narrower than any phone the app targets; 390 is the iPhone reference. */
  const PHONE_WIDTH = 390;

  function header(): HTMLElement {
    return fixture.nativeElement.querySelector('header');
  }

  /** The flex row inside the header, which is what would overflow. */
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
    // fixed positioning and viewport units resolve the way they do on the device.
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

  it('measures a real viewport, not a narrow box', () => {
    // The failure this file was once rewritten for: constraining an *element*
    // leaves the layout a desktop one. The 6a layout has no breakpoints, so
    // the tell is `position: fixed`, which resolves against the viewport —
    // in the Karma window the nav would span the full window width and the
    // FAB's right edge would sit far past 390.
    const nav = fixture.nativeElement.querySelector('nav');
    const fab = fixture.nativeElement.querySelector('button[aria-label="New experience"]');

    expect(nav.getBoundingClientRect().width)
      .withContext('the fixed bottom nav does not span the iframe, so this is not a real viewport')
      .toBe(PHONE_WIDTH);
    expect(fab.getBoundingClientRect().right).toBeLessThanOrEqual(PHONE_WIDTH);
  });

  it('does not overflow its own row', () => {
    const row = headerRow();

    expect(row.scrollWidth)
      .withContext(`header content ${row.scrollWidth}px in a ${row.clientWidth}px row`)
      .toBeLessThanOrEqual(row.clientWidth);
  });

  it('keeps the whole profile avatar inside the header', () => {
    // The originally reported symptom, stated as a measurement: the avatar's
    // right edge must not sit past the header's.
    const avatar = avatarLink().getBoundingClientRect();
    const bounds = header().getBoundingClientRect();

    expect(avatar.right)
      .withContext(`avatar right edge ${avatar.right}px vs header right edge ${bounds.right}px`)
      .toBeLessThanOrEqual(bounds.right);
    // And it is not merely clipped to nothing.
    expect(avatar.width).toBeGreaterThanOrEqual(32);
  });

  it('still shows the search box, now on its own row under the header', () => {
    // The lazy fix would be to hide the search on phones, which un-fixes F-103.
    const search: HTMLInputElement = fixture.nativeElement.querySelector('input[type="search"]');

    expect(search).not.toBeNull();
    expect(search.getBoundingClientRect().width).toBeGreaterThan(0);
  });
});
