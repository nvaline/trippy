import { Experience, colorForId, formatMonthYear } from '../dashboard/experience';

/**
 * The month-grid model behind the calendar page (F-107).
 *
 * ## Why this page was rebuilt
 *
 * The old calendar was a month-GROUPED list of upcoming trips — a strict
 * subset of the dashboard plus month headers, with two quiet problems F-107
 * named: it was not a calendar (no grid, nothing day-shaped), and together
 * with the map it partitioned trips into two halves that never mention each
 * other (calendar = `isUpcoming`, map = literally `!isUpcoming`), each
 * disclosing its filter only in the empty state — precisely when it doesn't
 * matter.
 *
 * This model renders every trip, past and future, as day-spans on real month
 * grids. The dashboard remains the list; this page is the one that answers
 * "when am I traveling, and does anything collide".
 *
 * ## Shape
 *
 * Sections are months interleaved with "gap" dividers. Only months a trip
 * touches are rendered — a trip app's calendar is sparse by nature, and pages
 * of empty grids would bury the trips the page exists to show — plus the
 * current month always, so "today" has a home even between trips. Consecutive
 * skipped months collapse into one labeled gap.
 *
 * ## Dates are ISO strings end to end
 *
 * Every comparison and every piece of arithmetic here works on `YYYY-MM-DD`
 * strings parsed manually into `Date.UTC` — never `new Date('YYYY-MM-DD')`,
 * which parses as UTC midnight and shifts a day in any timezone west of
 * Greenwich. CI runs the suite under `TZ: Asia/Tokyo` for exactly this class
 * of bug. "Today" is an input, not a lookup, so the module stays pure and the
 * specs stay date-independent.
 */

/** One trip's presence on one day cell, in one of the month's lanes. */
export interface TripSegment {
  experienceId: string;
  /** A `bg-*` class from the shared palette, stable per trip (colorForId). */
  color: string;
  /** First day of the trip — the bar gets a rounded left end here. */
  isStart: boolean;
  /** Last day of the trip — rounded right end. */
  isEnd: boolean;
}

export interface CalendarDay {
  /** Null for the leading/trailing pad cells that square off the grid. */
  iso: string | null;
  day: number | null;
  isToday: boolean;
  /**
   * One entry per lane the month uses, null where this trip's lane is empty
   * on this day. Fixed-length across the whole month so a trip's bar stays at
   * the same vertical slot from cell to cell — lanes assigned per-day would
   * make a bar jump rows mid-week and read as several trips.
   */
  lanes: (TripSegment | null)[];
}

export interface CalendarMonthSection {
  kind: 'month';
  /** `YYYY-MM`, unique — the template's track key and the scroll anchor. */
  key: string;
  label: string;
  /** The month ended before today — rendered faded. */
  isPast: boolean;
  /** The month containing today — the auto-scroll target. */
  isCurrent: boolean;
  weeks: CalendarDay[][];
  /**
   * Trips intersecting this month, for the cards under the grid. A trip
   * spanning months is listed under each one it touches, deliberately: every
   * month reads as self-contained, and most trips touch one or two.
   */
  trips: Experience[];
}

export interface CalendarGapSection {
  kind: 'gap';
  key: string;
  label: string;
}

export type CalendarSection = CalendarMonthSection | CalendarGapSection;

/**
 * Monday-first, matching the approved design. A single constant so flipping
 * to Sunday-first is one edit plus the spec.
 */
export const WEEKDAY_LABELS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'] as const;

/**
 * Bars drawn per day cell. More simultaneous trips than this keeps its cards
 * but gets no bar — with cells ~44px wide a fourth 4px lane turns the grid
 * into noise, and three overlapping trips is already rare for one person.
 */
export const MAX_LANES = 3;

/** `YYYY-MM-DD` → [year, month(1-12), day]. */
function parts(iso: string): [number, number, number] {
  const [y, m, d] = iso.split('-').map(Number);
  return [y, m, d];
}

/** Millisecond-free whole-day index, immune to the runner's timezone. */
function dayNumber(iso: string): number {
  const [y, m, d] = parts(iso);
  return Date.UTC(y, m - 1, d) / 86_400_000;
}

/** Whole days from `fromIso` to `toIso` (positive when `toIso` is later). */
export function daysBetween(fromIso: string, toIso: string): number {
  return dayNumber(toIso) - dayNumber(fromIso);
}

const monthKey = (iso: string): string => iso.slice(0, 7);

/** `YYYY-MM` advanced by n months. */
function addMonths(key: string, n: number): string {
  const [y, m] = key.split('-').map(Number);
  const total = y * 12 + (m - 1) + n;
  const year = Math.floor(total / 12);
  const month = (total % 12) + 1;
  return `${year}-${String(month).padStart(2, '0')}`;
}

function monthsApart(fromKey: string, toKey: string): number {
  const [fy, fm] = fromKey.split('-').map(Number);
  const [ty, tm] = toKey.split('-').map(Number);
  return (ty - fy) * 12 + (tm - fm);
}

const iso = (y: number, m: number, d: number): string =>
  `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

/** "Sep 2026" — for gap labels, where the full month name would crowd. */
function shortMonthLabel(key: string): string {
  return new Date(key + '-01T00:00:00').toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
}

function gapLabel(firstSkipped: string, lastSkipped: string): string {
  if (firstSkipped === lastSkipped) {
    // Full month name when there is room for it; the range form abbreviates
    // because two full names plus a dash crowds a divider on a phone.
    return `No trips in ${formatMonthYear(firstSkipped + '-01')}`;
  }
  return `No trips ${shortMonthLabel(firstSkipped)} – ${shortMonthLabel(lastSkipped)}`;
}

/**
 * "In 5 days" for an upcoming trip, "Happening now" mid-trip, null once it
 * has ended — the card simply shows its dates. An input `today` for the same
 * reason as buildCalendar's.
 */
export function describeCountdown(experience: Experience, today: string): string | null {
  if (experience.endDate < today) {
    return null;
  }
  if (experience.startDate === today) {
    return 'Starts today';
  }
  if (experience.startDate < today) {
    return 'Happening now';
  }
  const days = daysBetween(today, experience.startDate);
  return days === 1 ? 'Starts tomorrow' : `In ${days} days`;
}

function buildMonth(key: string, all: Experience[], today: string): CalendarMonthSection {
  const [year, month] = key.split('-').map(Number);
  const first = iso(year, month, 1);
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const last = iso(year, month, daysInMonth);

  // Trips touching this month, in start order.
  const trips = all.filter((e) => e.startDate <= last && e.endDate >= first);

  // GREEDY lane assignment: each trip takes the lowest lane that is free by
  // the time it starts, and keeps it for the whole month (see CalendarDay).
  // The first draft used index-within-month as the lane, and a real account
  // showed why that is wrong: four trips in one August, never more than two
  // on the same day — and the fourth lost its bar to a cap that should only
  // ever bite on days that are genuinely three trips deep. Lanes are a
  // concurrency budget, not a monthly quota.
  const laneOf = new Map<string, number>();
  const laneFreeAfter: string[] = [];
  for (const trip of trips) {
    let lane = laneFreeAfter.findIndex((busyUntil) => busyUntil < trip.startDate);
    if (lane === -1) {
      lane = laneFreeAfter.length;
    }
    if (lane >= MAX_LANES) {
      continue; // card still renders below; only the bar is dropped
    }
    laneOf.set(trip.id, lane);
    laneFreeAfter[lane] = trip.endDate;
  }
  const laneCount = laneFreeAfter.length;

  // Column of the 1st, Monday-first: getUTCDay is 0=Sunday, so shift by 6.
  const leadingPad = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7;

  const cells: CalendarDay[] = [];
  for (let i = 0; i < leadingPad; i++) {
    cells.push({ iso: null, day: null, isToday: false, lanes: [] });
  }
  for (let day = 1; day <= daysInMonth; day++) {
    const date = iso(year, month, day);
    const lanes: (TripSegment | null)[] = new Array(laneCount).fill(null);
    for (const trip of trips) {
      const lane = laneOf.get(trip.id);
      if (lane !== undefined && trip.startDate <= date && trip.endDate >= date) {
        lanes[lane] = {
          experienceId: trip.id,
          color: colorForId(trip.id),
          isStart: date === trip.startDate,
          isEnd: date === trip.endDate,
        };
      }
    }
    cells.push({ iso: date, day, isToday: date === today, lanes });
  }
  while (cells.length % 7 !== 0) {
    cells.push({ iso: null, day: null, isToday: false, lanes: [] });
  }

  const weeks: CalendarDay[][] = [];
  for (let i = 0; i < cells.length; i += 7) {
    weeks.push(cells.slice(i, i + 7));
  }

  return {
    kind: 'month',
    key,
    label: formatMonthYear(first),
    isPast: key < monthKey(today),
    isCurrent: key === monthKey(today),
    weeks,
    trips,
  };
}

/**
 * The whole page: months any trip touches, plus the current month, in
 * chronological order, with skipped stretches collapsed to gap sections.
 *
 * Empty input yields no sections at all — a person with no trips gets the
 * empty state, not a lone grid of blank days.
 */
export function buildCalendar(experiences: Experience[], today: string): CalendarSection[] {
  if (experiences.length === 0) {
    return [];
  }

  const wanted = new Set<string>([monthKey(today)]);
  for (const experience of experiences) {
    // Every month of the span, not just the endpoints: a trip crossing a
    // whole month (Aug 30 – Oct 2) must render September too, or its bar
    // would vanish for a month in the middle.
    let key = monthKey(experience.startDate);
    const end = monthKey(experience.endDate);
    while (key <= end) {
      wanted.add(key);
      key = addMonths(key, 1);
    }
  }

  const keys = [...wanted].sort();
  const sections: CalendarSection[] = [];
  for (let i = 0; i < keys.length; i++) {
    if (i > 0 && monthsApart(keys[i - 1], keys[i]) > 1) {
      const firstSkipped = addMonths(keys[i - 1], 1);
      const lastSkipped = addMonths(keys[i], -1);
      sections.push({ kind: 'gap', key: `gap-${firstSkipped}`, label: gapLabel(firstSkipped, lastSkipped) });
    }
    sections.push(buildMonth(keys[i], experiences, today));
  }
  return sections;
}
