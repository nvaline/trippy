import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { CalendarComponent } from './calendar.component';
import { ExperienceService } from '../dashboard/experience.service';
import { toLocalIsoDate } from '../dashboard/experience';
import type { Experience } from '../dashboard/experience';

/**
 * The calendar page as rendered (F-107).
 *
 * The grid logic has its own spec (calendar-months.spec.ts) against a fixed
 * date. These run against the REAL today — the component calls
 * todayLocalIsoDate() itself — so every fixture is built relative to now, and
 * the assertions hold on any date and under CI's TZ=Asia/Tokyo.
 */

/** A local date `n` days from today, immune to UTC-midnight parsing. */
function isoDaysFromToday(n: number): string {
  const now = new Date();
  return toLocalIsoDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + n));
}

function experience(id: string, startDate: string, endDate: string, name: string): Experience {
  return {
    id,
    name,
    location: 'Kyoto, Japan',
    dateRange: `${startDate} – ${endDate}`,
    startDate,
    endDate,
    coverUrl: null,
    coverPath: null,
    photoCount: 0,
    members: [],
    createdBy: 'u1',
    latitude: null,
    longitude: null,
  };
}

describe('calendar page', () => {
  let experiences: ReturnType<typeof signal<Experience[]>>;

  async function render(): Promise<HTMLElement> {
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
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(CalendarComponent);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('renders a real seven-column month grid — the literal half of F-107', async () => {
    experiences = signal([experience('up', isoDaysFromToday(5), isoDaysFromToday(11), 'Tahoe Trip')]);
    const page = await render();

    expect(page.querySelectorAll('.grid-cols-7').length).toBeGreaterThan(0);
    // A grid, not a re-labeled list: day numbers exist as cells.
    expect(page.querySelector('[aria-label="Today"]')).not.toBeNull();
  });

  it('marks today with the actual day of month', async () => {
    experiences = signal([experience('up', isoDaysFromToday(5), isoDaysFromToday(11), 'Tahoe Trip')]);
    const page = await render();

    const today = page.querySelector('[aria-label="Today"]');
    expect(today?.textContent?.trim()).toBe(String(new Date().getDate()));
  });

  it('shows PAST trips — the old page filtered them out, which was the silent half of F-107', async () => {
    experiences = signal([
      experience('old', isoDaysFromToday(-90), isoDaysFromToday(-85), 'Sarahs Wedding'),
      experience('up', isoDaysFromToday(5), isoDaysFromToday(11), 'Tahoe Trip'),
    ]);
    const page = await render();

    // Both halves of the former partition, on one page.
    expect(page.textContent).toContain('Sarahs Wedding');
    expect(page.textContent).toContain('Tahoe Trip');
  });

  it('counts down to an upcoming trip', async () => {
    experiences = signal([experience('up', isoDaysFromToday(5), isoDaysFromToday(11), 'Tahoe Trip')]);
    const page = await render();

    expect(page.textContent).toContain('In 5 days');
  });

  it('links each trip card to its experience', async () => {
    experiences = signal([experience('up', isoDaysFromToday(5), isoDaysFromToday(11), 'Tahoe Trip')]);
    const page = await render();

    const links = [...page.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(links).toContain('/experiences/up');
  });

  it('says "No trips yet" when there are none — not the old filter-shaped copy', async () => {
    experiences = signal([]);
    const page = await render();

    expect(page.textContent).toContain('No trips yet');
    // The old empty state named a filter this page no longer applies; its
    // return would mean the isUpcoming partition is back.
    expect(page.textContent).not.toContain('No upcoming experiences');
  });
});
