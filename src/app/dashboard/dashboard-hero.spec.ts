import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { DashboardComponent } from './dashboard.component';
import { ExperienceService } from './experience.service';
import { AuthService } from '../core/auth.service';
import { FriendsService } from '../friends/friends.service';
import { MemberInvitesService } from '../experiences/shell/member-invites.service';
import { NotificationsService } from '../core/notifications.service';
import { experienceServiceStub, friendsServiceStub, memberInvitesServiceStub, pushServiceStub } from '../../testing/store-stubs';
import { PushService } from '../core/push.service';
import { Experience, toLocalIsoDate } from './experience';

/**
 * The "Up next" hero, the upcoming rows beneath it, and "Past Experiences"
 * (design 6a, widened): every upcoming trip now lives under one "Up next"
 * section — hero plus small cards — and only completed trips get their own
 * section, renamed from the old catch-all "All experiences".
 *
 * The redesign added ordering logic the old grid never had: one trip is
 * promoted to a hero card and must not repeat below, upcoming rows stay
 * soonest-first and past rows go most-recent-first (the service's own sort
 * stays strictly ascending — calendar and map read it), and search filters
 * the hero exactly like the rows. None of that is visible to the
 * pure-function specs in experience.spec.ts, so it is pinned here at the DOM.
 *
 * Dates are computed relative to the real clock — a fixture pinned to a
 * calendar date would rot into "all past" and silently stop testing the
 * upcoming branch.
 */
describe('DashboardComponent — the "Up next" hero, upcoming rows, and past experiences', () => {
  let fixture: ComponentFixture<DashboardComponent>;

  function isoDaysFromToday(days: number): string {
    const date = new Date();
    date.setDate(date.getDate() + days);
    return toLocalIsoDate(date);
  }

  function makeExperience(
    id: string,
    name: string,
    startOffset: number,
    endOffset: number,
    location = '',
  ): Experience {
    return {
      id,
      name,
      location,
      dateRange: 'Aug 14 – 17',
      startDate: isoDaysFromToday(startOffset),
      endDate: isoDaysFromToday(endOffset),
      coverUrl: null,
      coverPath: null,
      photoCount: 0,
      members: [],
      createdBy: 'user-1',
      latitude: null,
      longitude: null,
    };
  }

  /**
   * Fixtures must be passed in ascending startDate order — that is the
   * contract the real ExperienceService upholds and the hero pick leans on.
   */
  async function setup(experiences: Experience[]): Promise<void> {
    await TestBed.configureTestingModule({
      imports: [DashboardComponent],
      providers: [
        { provide: PushService, useValue: pushServiceStub() },
        provideRouter([]),
        {
          provide: ExperienceService,
          useValue: experienceServiceStub({ experiences: signal(experiences) }),
        },
        { provide: AuthService, useValue: { profile: signal({ display_name: 'Me', avatar_url: null }) } },
        { provide: FriendsService, useValue: friendsServiceStub() },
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

  const text = () => fixture.nativeElement.textContent as string;

  function sectionByLabel(label: string): HTMLElement | null {
    const headings = Array.from(fixture.nativeElement.querySelectorAll('h2')) as HTMLElement[];
    const heading = headings.find((h) => (h.textContent ?? '').trim().startsWith(label));
    return (heading?.closest('section') as HTMLElement | null) ?? null;
  }

  function heroSection(): HTMLElement | null {
    return sectionByLabel('Up next');
  }

  function pastSection(): HTMLElement | null {
    return sectionByLabel('Past Experiences');
  }

  /**
   * Row titles in render order, from whichever section is passed. Scoped to
   * `.flex-1 > p:first-child` — the small card's name paragraph — because a
   * bare `a p:first-child` also matches the hero's own dateRange <p> (it is
   * the first child of ITS parent too, just a sibling div over from the
   * hero's <h3> name).
   */
  function rowNames(section: HTMLElement | null): string[] {
    if (!section) {
      return [];
    }
    return (Array.from(section.querySelectorAll('a .flex-1 > p:first-child')) as HTMLElement[]).map((p) =>
      (p.textContent ?? '').trim(),
    );
  }

  function setSearch(value: string): void {
    const input = fixture.nativeElement.querySelector('input[type="search"]') as HTMLInputElement;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  it('promotes the soonest upcoming trip, and a trip already in progress wins', async () => {
    await setup([
      makeExperience('old', 'Old Trip', -10, -8),
      makeExperience('beach', 'Beach Week', -2, 1),
      makeExperience('city', 'City Break', 5, 7),
    ]);

    const hero = heroSection()!;
    expect(hero.textContent).toContain('Beach Week');
    // The countdown chip reuses the calendar's wording verbatim.
    expect(hero.textContent).toContain('Happening now');
  });

  it('keeps every other upcoming trip under "Up next", soonest-first, and puts past trips under "Past Experiences", most-recent-first', async () => {
    await setup([
      makeExperience('alps', 'Alps 2024', -20, -18),
      makeExperience('lake', 'Lake Days', -6, -5),
      makeExperience('tahoe', 'Tahoe 2026', 3, 6),
      makeExperience('desert', 'Desert Camp', 10, 12),
    ]);

    expect(heroSection()!.textContent).toContain('Tahoe 2026');
    expect(rowNames(heroSection())).toEqual(['Desert Camp']);
    expect(rowNames(pastSection())).toEqual(['Lake Days', 'Alps 2024']);
  });

  it('falls back to the most recent trip when nothing is upcoming, with no countdown', async () => {
    await setup([makeExperience('alps', 'Alps 2024', -20, -18), makeExperience('lake', 'Lake Days', -6, -5)]);

    const hero = heroSection()!;
    expect(hero.textContent).toContain('Lake Days');
    // describeCountdown returns null once a trip has ended; a chip counting
    // down to a trip that happened would be worse than none.
    expect(hero.textContent).not.toMatch(/Starts|Happening now|In \d+ days/);
    // Nothing upcoming remains, so no small cards sit under the hero.
    expect(rowNames(heroSection())).toEqual([]);
    expect(rowNames(pastSection())).toEqual(['Alps 2024']);
  });

  it('words the countdown exactly as the calendar screen does', async () => {
    await setup([makeExperience('tahoe', 'Tahoe 2026', 3, 6)]);

    expect(heroSection()!.textContent).toContain('In 3 days');
  });

  it('links the whole hero card to its experience', async () => {
    await setup([makeExperience('tahoe', 'Tahoe 2026', 3, 6)]);

    const link = heroSection()!.querySelector('a') as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('/experiences/tahoe');
  });

  it('filters the hero with the search box, not just the rows', async () => {
    await setup([
      makeExperience('lake', 'Lake Days', -6, -5),
      makeExperience('tahoe', 'Tahoe 2026', 3, 6),
    ]);

    setSearch('lake');

    // The only match is a past trip, so it becomes the hero via the fallback,
    // and no other section renders beneath it.
    expect(heroSection()!.textContent).toContain('Lake Days');
    expect(heroSection()!.textContent).not.toContain('Tahoe 2026');
    expect(pastSection()).toBeNull();
  });

  it('keeps the no-match message and renders nothing beneath it', async () => {
    await setup([makeExperience('tahoe', 'Tahoe 2026', 3, 6)]);

    setSearch('zzz');

    expect(text()).toContain('No experiences match "zzz"');
    expect(heroSection()).toBeNull();
    expect(pastSection()).toBeNull();
    // The trips still exist — a fruitless search must not claim a fresh account.
    expect(text()).not.toContain('Start your first experience');
  });

  it('renders a lone trip as the hero with no other sections', async () => {
    await setup([makeExperience('tahoe', 'Tahoe 2026', 3, 6)]);

    expect(heroSection()).not.toBeNull();
    expect(rowNames(heroSection())).toEqual([]);
    expect(pastSection()).toBeNull();
  });

  it('keeps the first-run empty state for an empty account', async () => {
    await setup([]);

    expect(text()).toContain('Start your first experience');
    expect(heroSection()).toBeNull();
    expect(pastSection()).toBeNull();
  });

  it('omits a trailing "United States" from a small card\'s location, keeping the rest — but leaves the hero\'s own location line untouched', async () => {
    // Scoped deliberately: only the small cards' location line was asked for
    // — the hero keeps showing the full string it always has.
    await setup([
      makeExperience('tahoe', 'Tahoe 2026', 3, 6, 'South Lake Tahoe, California, United States'),
      makeExperience('desert', 'Desert Camp', 10, 12, 'Joshua Tree, California, United States'),
    ]);

    const smallCard = heroSection()!.querySelector('.space-y-3 a') as HTMLElement;
    expect(smallCard.textContent).toContain('Joshua Tree, California');
    expect(smallCard.textContent).not.toContain('United States');

    expect(heroSection()!.textContent).toContain('South Lake Tahoe, California, United States');
  });

  it('keeps an international location untouched', async () => {
    await setup([
      makeExperience('tahoe', 'Tahoe 2026', 3, 6),
      makeExperience('kyoto', 'Kyoto Autumn', 10, 12, 'Kyoto, Japan'),
    ]);

    expect(rowNames(heroSection())).toEqual(['Kyoto Autumn']);
    expect(heroSection()!.textContent).toContain('Kyoto, Japan');
  });
});
