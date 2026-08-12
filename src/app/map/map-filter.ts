import { Experience, filterExperiences, isCompleted, isUpcoming } from '../dashboard/experience';

/**
 * The map's filter state (F-107, map half).
 *
 * The map used to show completed trips ONLY, with nothing on screen saying so
 * — the filter was disclosed exclusively by the empty state, i.e. precisely
 * when it filtered nothing. Together with the calendar's old `isUpcoming` it
 * partitioned every trip into exactly one of two views that never mentioned
 * each other.
 *
 * The chips replace the silent default with disclosed state: 'all' is the
 * default, and choosing 'past' is a visible, reversible act. 'upcoming'
 * includes a trip currently underway, matching `isUpcoming` everywhere else
 * in the app — the boundary users already live with on the dashboard.
 *
 * The text query reuses `filterExperiences` (name + location substring),
 * which is the same matching the dashboard search performs — one behaviour to
 * learn, one function to fix.
 */
export type MapDateFilter = 'all' | 'upcoming' | 'past';

export const MAP_DATE_FILTERS: { value: MapDateFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'upcoming', label: 'Upcoming' },
  { value: 'past', label: 'Past' },
];

export function filterForMap(experiences: Experience[], dateFilter: MapDateFilter, query: string): Experience[] {
  const byDate =
    dateFilter === 'all' ? experiences : experiences.filter(dateFilter === 'upcoming' ? isUpcoming : isCompleted);
  return filterExperiences(byDate, query);
}

/** Chip labels carry counts so "Past (9)" says what choosing it will show. */
export function mapFilterCounts(experiences: Experience[]): Record<MapDateFilter, number> {
  const upcoming = experiences.filter(isUpcoming).length;
  return { all: experiences.length, upcoming, past: experiences.length - upcoming };
}
