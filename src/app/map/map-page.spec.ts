import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { MapComponent } from './map.component';
import { ExperienceService } from '../dashboard/experience.service';
import { GeocodingService } from './geocoding.service';
import { toLocalIsoDate } from '../dashboard/experience';
import type { Experience } from '../dashboard/experience';

/**
 * The map page as rendered (F-107, map half).
 *
 * The teardown spec owns the geocoding loop's lifecycle (F-157); this one
 * owns what replaced the silent completed-only filter — chips, counts,
 * search, and pins that actually exist in the DOM. The pin assertion is the
 * regression guard for the invisible-marker bug: `L.Icon.Default`'s images
 * 404 under the bundler, so only a `.trippy-pin` element in the map pane
 * proves a pin a user can see.
 */

function isoDaysFromToday(n: number): string {
  const now = new Date();
  return toLocalIsoDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + n));
}

function experience(id: string, start: number, end: number, name: string, coords: boolean): Experience {
  return {
    id,
    name,
    location: 'Kyoto, Japan',
    dateRange: 'dates',
    startDate: isoDaysFromToday(start),
    endDate: isoDaysFromToday(end),
    coverUrl: null,
    coverPath: null,
    photoCount: 0,
    members: [],
    createdBy: 'u1',
    latitude: coords ? 35.01 : null,
    longitude: coords ? 135.77 : null,
  } as Experience;
}

describe('map page', () => {
  let experiences: ReturnType<typeof signal<Experience[]>>;

  async function render(): Promise<{ page: HTMLElement; fixture: ReturnType<typeof TestBed.createComponent> }> {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        {
          provide: ExperienceService,
          useValue: {
            experiences,
            loading: signal(false),
            loadFailed: signal(false),
            load: () => undefined,
            updateExperienceCoordinates: () => undefined,
          },
        },
        // Nothing to geocode in these fixtures; stubbed so no request could
        // ever leave a spec run regardless.
        { provide: GeocodingService, useValue: { geocode: () => Promise.resolve(null), persistCoordinates: () => Promise.resolve() } },
      ],
    });
    const fixture = TestBed.createComponent(MapComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return { page: fixture.nativeElement as HTMLElement, fixture };
  }

  function chip(page: HTMLElement, label: RegExp): HTMLButtonElement {
    return [...page.querySelectorAll('button')].find((b) => label.test((b.textContent ?? '').trim())) as HTMLButtonElement;
  }

  it('shows every trip by default — past AND upcoming, which is what closed F-107', async () => {
    experiences = signal([
      experience('old', -30, -25, 'Sarahs Wedding', true),
      experience('next', 5, 11, 'Tahoe Trip', true),
    ]);
    const { page } = await render();

    expect(page.textContent).toContain('Sarahs Wedding');
    expect(page.textContent).toContain('Tahoe Trip');
    expect(page.textContent).toContain('All (2)');
    expect(page.textContent).toContain('Upcoming (1)');
    expect(page.textContent).toContain('Past (1)');
  });

  it('draws a visible brand pin per coordinated trip — the invisible-default-icon regression', async () => {
    experiences = signal([
      experience('a', 5, 11, 'Tahoe Trip', true),
      experience('b', -30, -25, 'Sarahs Wedding', true),
      experience('nocoords', 20, 25, 'Kyoto Autumn', false),
    ]);
    const { page } = await render();

    expect(page.querySelectorAll('.trippy-pin').length).toBe(2);
    expect(page.querySelector('.trippy-pin img')?.getAttribute('src')).toContain('trippy_logo_icon-80.png');
  });

  it('a chip narrows the pins and the cards through the same filter', async () => {
    experiences = signal([
      experience('old', -30, -25, 'Sarahs Wedding', true),
      experience('next', 5, 11, 'Tahoe Trip', true),
    ]);
    const { page, fixture } = await render();

    chip(page, /^Past/).click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(page.querySelectorAll('.trippy-pin').length).toBe(1);
    expect(page.textContent).toContain('Sarahs Wedding');
    expect(page.textContent).not.toContain('Tahoe Trip');
  });

  it('search narrows by name, and an empty result says so instead of vanishing', async () => {
    experiences = signal([
      experience('old', -30, -25, 'Sarahs Wedding', true),
      experience('next', 5, 11, 'Tahoe Trip', true),
    ]);
    const { page, fixture } = await render();

    const input = page.querySelector('input[type="search"]') as HTMLInputElement;
    input.value = 'nothing matches this';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(page.textContent).toContain('No trips match.');
    expect(page.querySelectorAll('.trippy-pin').length).toBe(0);
    // The map itself must survive an empty filter — clearing the search has
    // to bring the pins back without re-initializing anything.
    expect(page.querySelector('.leaflet-container')).not.toBeNull();
  });

  it('says "No trips yet" only when the account has none at all', async () => {
    experiences = signal([]);
    const { page } = await render();

    expect(page.textContent).toContain('No trips yet');
    expect(page.textContent).not.toContain('No completed trips');
  });
});
