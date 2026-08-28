/**
 * The "Getting there" board's derivations (design 12a) — pure, TestBed-free,
 * the expense-math discipline: every ordering, wording and threshold argued
 * here, where a spec is three lines.
 *
 * Times are AIRPORT-LOCAL wall clock, the itinerary's floating philosophy.
 * That makes arrival ordering sound (everyone lands where the group is) and
 * departure ordering approximate across origin timezones — accepted, and the
 * board never claims otherwise.
 */

/** A travel plan as the app uses it — mapped from the database row. */
export interface TravelPlan {
  id: string;
  userId: string;
  kind: 'flight' | 'driving';
  direction: 'arrival' | 'departure';
  /** YYYY-MM-DD */
  date: string;
  flightNumber: string | null;
  airline: string | null;
  originCode: string | null;
  /** "HH:MM" */
  originTime: string | null;
  destCode: string | null;
  destTime: string | null;
  arrivePlace: string | null;
  seatsOffered: number | null;
  shared: boolean;
}

/** One pill in the board's direction+day chip row. */
export interface TravelDayChip {
  direction: 'arrival' | 'departure';
  date: string;
}

/** A rider on a driving plan (PR C), as the app uses it. */
export interface TravelSeatClaim {
  id: string;
  planId: string;
  userId: string;
}

/**
 * Seats still open on a plan, or null when the plan offers none — a flight,
 * an unshared drive, or a drive with nothing offered. Null is "the seat UI
 * does not apply", never "zero left": a full car answers 0 and still renders
 * its riders.
 */
export function seatsLeft(plan: TravelPlan, claims: readonly TravelSeatClaim[]): number | null {
  if (plan.kind !== 'driving' || !plan.shared || !plan.seatsOffered) {
    return null;
  }
  const taken = claims.filter((claim) => claim.planId === plan.id).length;
  return Math.max(0, plan.seatsOffered - taken);
}

/** Within this many minutes, two flights "land with you". */
export const LANDS_WITH_YOU_MINUTES = 10;

export function timeToMinutes(time: string): number {
  const [hh = '0', mm = '0'] = time.split(':');
  return Number(hh) * 60 + Number(mm);
}

/**
 * The moment a plan matters on a given board: landing time for arrivals,
 * takeoff time for departures; a drive has only its arrival estimate
 * (dest_time) either way. Null when the plan cannot be placed on a rail.
 */
export function boardTime(plan: TravelPlan, direction: 'arrival' | 'departure'): string | null {
  if (plan.kind === 'driving') {
    return plan.destTime;
  }
  return direction === 'arrival' ? plan.destTime : plan.originTime;
}

/**
 * The chip row. Always one Arriving chip on the trip's first day and one
 * Leaving chip on its last (the boundaries exist whether or not anyone has
 * shared), plus a chip for any other (direction, date) that actually carries
 * plans — the handoff's "multi-leg trips get one chip per travel day",
 * derived from data rather than guessed from the calendar.
 */
export function travelDayChips(
  tripStart: string,
  tripEnd: string,
  plans: readonly TravelPlan[],
): TravelDayChip[] {
  const seen = new Set<string>();
  const chips: TravelDayChip[] = [];
  const add = (direction: 'arrival' | 'departure', date: string) => {
    const key = `${direction}:${date}`;
    if (date && !seen.has(key)) {
      seen.add(key);
      chips.push({ direction, date });
    }
  };

  add('arrival', tripStart);
  for (const plan of plans) {
    add(plan.direction, plan.date);
  }
  add('departure', tripEnd);

  // Arrivals first (soonest date first), then departures — the order a trip
  // happens in.
  return chips.sort((a, b) =>
    a.direction === b.direction ? a.date.localeCompare(b.date) : a.direction === 'arrival' ? -1 : 1,
  );
}

/**
 * Everyone with a plan for this chip, in the order they land (arrivals) or
 * take off (departures). Drives sort by their arrival estimate among the
 * flights; a plan with no placeable time sinks to the end rather than
 * disappearing — a shared plan must never be invisible for being vague.
 */
export function boardOrder(
  plans: readonly TravelPlan[],
  chip: TravelDayChip,
): TravelPlan[] {
  return plans
    .filter((plan) => plan.direction === chip.direction && plan.date === chip.date)
    .slice()
    .sort((a, b) => {
      const ta = boardTime(a, chip.direction);
      const tb = boardTime(b, chip.direction);
      if (ta === null && tb === null) return 0;
      if (ta === null) return 1;
      if (tb === null) return -1;
      return timeToMinutes(ta) - timeToMinutes(tb);
    });
}

/**
 * The coordination note: "34 min before you" / "lands with you" / "2h 05m
 * after you". Null when either side cannot be placed — the board omits the
 * note rather than inventing a relation. Wording is direction-aware only in
 * the verb's absence: the note reads the same on both boards, because
 * "before you" is what coordination needs either way.
 */
export function relativeToYou(
  mine: TravelPlan,
  theirs: TravelPlan,
  direction: 'arrival' | 'departure',
): string | null {
  const myTime = boardTime(mine, direction);
  const theirTime = boardTime(theirs, direction);
  if (myTime === null || theirTime === null) {
    return null;
  }

  const delta = timeToMinutes(theirTime) - timeToMinutes(myTime);
  if (Math.abs(delta) <= LANDS_WITH_YOU_MINUTES) {
    return direction === 'arrival' ? 'lands with you' : 'leaves with you';
  }

  const magnitude = Math.abs(delta);
  const hours = Math.floor(magnitude / 60);
  const minutes = magnitude % 60;
  const span = hours > 0 ? `${hours}h${minutes > 0 ? ` ${String(minutes).padStart(2, '0')}m` : ''}` : `${minutes} min`;
  return delta < 0 ? `${span} before you` : `${span} after you`;
}

/**
 * Members who have shared nothing for this chip's day+direction — the nudge
 * row. Takes ids, not member objects: resolution happens at render (F-294).
 */
export function unsharedMemberIds(
  memberIds: readonly string[],
  plans: readonly TravelPlan[],
  chip: TravelDayChip,
): string[] {
  const covered = new Set(
    plans
      .filter((plan) => plan.direction === chip.direction && plan.date === chip.date)
      .map((plan) => plan.userId),
  );
  return memberIds.filter((id) => !covered.has(id));
}

/**
 * A travel plan surfaced OUTSIDE the board (PR B): on the itinerary's agenda
 * and calendar, anchored at the plan's own moment — landing for an arrival,
 * takeoff for a departure, the arrival estimate for a drive. `time` is null
 * when the plan cannot be placed on a rail; the agenda still lists it (a
 * shared plan must never be invisible for being vague), the calendar skips
 * it (a grid position needs a time).
 */
export interface TravelDayEvent {
  plan: TravelPlan;
  /** "HH:MM", or null when the plan carries no placeable time. */
  time: string | null;
}

/** Every plan on this date as a derived event, timed first, timeless last. */
export function travelEventsOn(plans: readonly TravelPlan[], date: string): TravelDayEvent[] {
  return plans
    .filter((plan) => plan.date === date)
    .map((plan) => ({ plan, time: boardTime(plan, plan.direction) }))
    .sort((a, b) => {
      if (a.time === null && b.time === null) return 0;
      if (a.time === null) return 1;
      if (b.time === null) return -1;
      return timeToMinutes(a.time) - timeToMinutes(b.time);
    });
}

/**
 * "«name» lands" / "«name» takes off" / "«name» arrives by car" — the derived
 * event's verb phrase. Direction-first wording: on a mixed day the reader is
 * separating arrivals from departures, not flights from drives.
 */
export function travelEventTitle(plan: TravelPlan, name: string): string {
  if (plan.kind === 'driving') {
    return plan.direction === 'arrival' ? `${name} arrives by car` : `${name} leaves by car`;
  }
  return plan.direction === 'arrival' ? `${name} lands` : `${name} takes off`;
}

/**
 * The second line: "UA 1482 from SFO" / "AS 3391 · Alaska" / "from Reno
 * airport". Null when the plan carries nothing beyond its verb — the row
 * renders one line rather than an empty second one.
 */
export function travelEventDetail(plan: TravelPlan): string | null {
  if (plan.kind === 'driving') {
    return plan.arrivePlace ? `from ${plan.arrivePlace}` : null;
  }
  const parts: string[] = [];
  if (plan.flightNumber) {
    parts.push(plan.flightNumber);
  }
  const airport = plan.direction === 'arrival' ? plan.originCode : plan.destCode;
  if (airport) {
    parts.push(plan.direction === 'arrival' ? `from ${airport}` : `to ${airport}`);
  }
  if (parts.length === 0 && plan.airline) {
    parts.push(plan.airline);
  }
  return parts.join(' ') || null;
}

/** "9:05 AM" from "09:05" — the itinerary's rendering, kept identical. */
export function formatBoardTime(time: string): string {
  const minutes = timeToMinutes(time);
  const hours24 = Math.floor(minutes / 60) % 24;
  const mins = minutes % 60;
  const meridiem = hours24 >= 12 ? 'PM' : 'AM';
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  return `${hours12}:${String(mins).padStart(2, '0')} ${meridiem}`;
}
