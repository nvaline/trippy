import { Experience, todayLocalIsoDate, toLocalIsoDate } from '../dashboard/experience';
import { filterForMap, mapFilterCounts } from './map-filter';

/**
 * The map's filter model (F-107, map half).
 *
 * Date boundaries ride on `isUpcoming`/`isCompleted`, which read the REAL
 * today — so fixtures are built relative to now, the same discipline as
 * calendar.component.spec.ts, and the assertions hold on any date and under
 * CI's TZ=Asia/Tokyo.
 */

function isoDaysFromToday(n: number): string {
  const now = new Date();
  return toLocalIsoDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + n));
}

function trip(id: string, start: number, end: number, name = `Trip ${id}`, location = 'Kyoto, Japan'): Experience {
  return {
    id,
    name,
    location,
    dateRange: '',
    startDate: isoDaysFromToday(start),
    endDate: isoDaysFromToday(end),
    coverUrl: null,
    coverPath: null,
    photoCount: 0,
    members: [],
    createdBy: 'u1',
    latitude: null,
    longitude: null,
  } as Experience;
}

const past = trip('past', -30, -25, 'Sarahs Wedding', 'Portland, OR');
const ongoing = trip('ongoing', -2, 2, 'Lisbon Long Weekend', 'Lisbon, Portugal');
const future = trip('future', 10, 15, 'Tahoe Trip', 'Lake Tahoe, CA');
const all = [past, ongoing, future];

describe('filterForMap', () => {
  it('defaults to everything — the silent completed-only filter was the finding', () => {
    expect(filterForMap(all, 'all', '').map((e) => e.id)).toEqual(['past', 'ongoing', 'future']);
  });

  it('counts a trip currently underway as upcoming, matching the rest of the app', () => {
    expect(filterForMap(all, 'upcoming', '').map((e) => e.id)).toEqual(['ongoing', 'future']);
    expect(filterForMap(all, 'past', '').map((e) => e.id)).toEqual(['past']);
  });

  it('matches the query against name AND location, like the dashboard search', () => {
    expect(filterForMap(all, 'all', 'tahoe').map((e) => e.id)).toEqual(['future']);
    expect(filterForMap(all, 'all', 'portland').map((e) => e.id)).toEqual(['past']);
    expect(filterForMap(all, 'all', '  ').length).toBe(3);
  });

  it('applies both filters together', () => {
    expect(filterForMap(all, 'upcoming', 'lisbon').map((e) => e.id)).toEqual(['ongoing']);
    expect(filterForMap(all, 'past', 'lisbon')).toEqual([]);
  });
});

describe('mapFilterCounts', () => {
  it('partitions cleanly: all = upcoming + past, so the chips never disagree with each other', () => {
    const counts = mapFilterCounts(all);
    expect(counts).toEqual({ all: 3, upcoming: 2, past: 1 });
    expect(counts.upcoming + counts.past).toBe(counts.all);
  });

  it('uses the same boundary as the filter itself', () => {
    // A count that said 2 while the chip showed 3 rows would be worse than no
    // count; both must ride the same predicate. `today` sanity-checks that the
    // fixtures really do straddle now.
    expect(past.endDate < todayLocalIsoDate()).toBeTrue();
    expect(mapFilterCounts([ongoing]).upcoming).toBe(1);
  });
});
