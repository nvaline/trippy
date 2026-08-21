import {
  Experience,
  defaultEndTime,
  describeTripLength,
  experienceDays,
  filterExperiences,
  formatDateRange,
  isCompleted,
  isUpcoming,
  locationForCard,
  timeToMinutes,
  toLocalIsoDate,
} from './experience';

/**
 * Pure-function specs — no TestBed, nothing Angular. These cover the date and
 * time helpers, which is where the app's wall-calendar dates ('YYYY-MM-DD'
 * strings from Postgres `date` columns) meet JavaScript's timezone-aware Date.
 * Every bug this file guards against was a real one.
 */

function experience(startDate: string, endDate: string): Experience {
  return {
    id: 'e1',
    name: 'Trip',
    location: '',
    dateRange: '',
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

describe('toLocalIsoDate', () => {
  it('formats a date from its local calendar fields', () => {
    expect(toLocalIsoDate(new Date(2026, 7, 5))).toBe('2026-08-05');
  });

  it('zero-pads single-digit months and days', () => {
    expect(toLocalIsoDate(new Date(2026, 0, 9))).toBe('2026-01-09');
  });

  it('does not shift across a UTC day boundary', () => {
    // Local midnight is the previous day in UTC for any UTC+ zone, which is
    // exactly what toISOString() used to get wrong here.
    const localMidnight = new Date(2026, 7, 5, 0, 0, 0);
    expect(toLocalIsoDate(localMidnight)).toBe('2026-08-05');

    const lateEvening = new Date(2026, 7, 5, 23, 30, 0);
    expect(toLocalIsoDate(lateEvening)).toBe('2026-08-05');
  });

  it('agrees with an independent local-date formatter at every hour of the day', () => {
    // The regression this whole file exists for is timezone-dependent, and the
    // suite normally runs in one timezone. Checking against toLocaleDateString('sv')
    // — which emits ISO-shaped *local* dates — makes the guard bite in any zone
    // that isn't UTC, rather than only in the UTC+ zones where the original bug
    // was visible. A reintroduced toISOString() fails this somewhere in the sweep.
    for (let hour = 0; hour < 24; hour++) {
      const date = new Date(2026, 7, 5, hour, 30, 0);
      expect(toLocalIsoDate(date)).toBe(date.toLocaleDateString('sv'));
    }
  });
});

describe('experienceDays', () => {
  it('returns every day of the trip inclusive of both ends', () => {
    expect(experienceDays(experience('2026-08-10', '2026-08-12'))).toEqual([
      '2026-08-10',
      '2026-08-11',
      '2026-08-12',
    ]);
  });

  it('starts on the trip start date, not the day before it', () => {
    // The original bug: local-midnight parse + toISOString() serialization
    // shifted the whole grid one day earlier in every UTC+ zone, so the first
    // column was the day before the trip and the last day had no column.
    const days = experienceDays(experience('2026-08-10', '2026-08-12'));
    expect(days[0]).toBe('2026-08-10');
    expect(days[days.length - 1]).toBe('2026-08-12');
  });

  it('handles a single-day trip', () => {
    expect(experienceDays(experience('2026-08-10', '2026-08-10'))).toEqual(['2026-08-10']);
  });

  it('crosses a month boundary', () => {
    expect(experienceDays(experience('2026-07-31', '2026-08-02'))).toEqual([
      '2026-07-31',
      '2026-08-01',
      '2026-08-02',
    ]);
  });

  it('crosses a daylight-saving transition without dropping or repeating a day', () => {
    // US DST forward: 2026-03-08. A naive hour-arithmetic loop would produce
    // a duplicate or missing day here; setDate() + local fields does not.
    expect(experienceDays(experience('2026-03-07', '2026-03-09'))).toEqual([
      '2026-03-07',
      '2026-03-08',
      '2026-03-09',
    ]);
  });
});

describe('isUpcoming / isCompleted', () => {
  it('treats a trip whose last day is today as still upcoming', () => {
    // The original bug compared a local endDate against a UTC "today", so west
    // of UTC a trip in progress was classified completed from ~17:00 local.
    const today = toLocalIsoDate(new Date());
    expect(isUpcoming(experience(today, today))).toBe(true);
    expect(isCompleted(experience(today, today))).toBe(false);
  });

  it('treats a trip that ended yesterday as completed', () => {
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const iso = toLocalIsoDate(yesterday);
    expect(isUpcoming(experience(iso, iso))).toBe(false);
    expect(isCompleted(experience(iso, iso))).toBe(true);
  });

  it('treats a future trip as upcoming', () => {
    const nextWeek = new Date();
    nextWeek.setDate(nextWeek.getDate() + 7);
    const iso = toLocalIsoDate(nextWeek);
    expect(isUpcoming(experience(iso, iso))).toBe(true);
  });
});

describe('defaultEndTime', () => {
  it('adds the duration to the start time', () => {
    expect(defaultEndTime('09:00', 60)).toBe('10:00');
    expect(defaultEndTime('14:30', 90)).toBe('16:00');
  });

  it('never wraps past midnight', () => {
    // The original bug: a modulo-24h wrap turned 23:30 + 60m into 00:30, which
    // violates itinerary_items' `check (end_time > start_time)` and made every
    // late-evening event fail to save with a generic error.
    expect(defaultEndTime('23:30', 60)).toBe('23:59');
    expect(defaultEndTime('23:59', 60)).toBe('23:59');
  });

  it('always returns a time strictly after the start time', () => {
    for (const start of ['00:00', '09:00', '22:59', '23:00', '23:30', '23:58']) {
      expect(timeToMinutes(defaultEndTime(start, 60))).toBeGreaterThan(timeToMinutes(start));
    }
  });
});

describe('formatDateRange', () => {
  it('collapses a same-month range to one month name', () => {
    expect(formatDateRange('2026-08-05', '2026-08-09')).toBe('Aug 5 – 9');
  });

  it('spells out both months when the range crosses one', () => {
    expect(formatDateRange('2026-07-30', '2026-08-02')).toBe('Jul 30 – Aug 2');
  });

  it('shows a single date when start and end match', () => {
    expect(formatDateRange('2026-08-05', '2026-08-05')).toBe('Aug 5');
  });

  it('shows a single date when there is no end date', () => {
    expect(formatDateRange('2026-08-05', '')).toBe('Aug 5');
  });
});

describe('describeTripLength', () => {
  // Both forms submit `endDate || startDate`, so a blank end field silently
  // means a one-day trip. This helper is that interpretation made visible;
  // these specs pin that it says the quiet part out loud.

  it('counts the days inclusively and shows the range', () => {
    expect(describeTripLength('2026-08-02', '2026-08-08')).toBe('7 days · Aug 2 – 8');
  });

  it('counts across a month boundary', () => {
    expect(describeTripLength('2026-07-30', '2026-08-02')).toBe('4 days · Jul 30 – Aug 2');
  });

  it('says one-day trip when the end date is blank, and how to change that', () => {
    expect(describeTripLength('2026-08-05', '')).toBe(
      "One-day trip · Aug 5 — add an end date if it's longer.",
    );
  });

  it('treats end equal to start the same as blank', () => {
    expect(describeTripLength('2026-08-05', '2026-08-05')).toBe(
      "One-day trip · Aug 5 — add an end date if it's longer.",
    );
  });

  it('says nothing with no start date', () => {
    expect(describeTripLength('', '')).toBeNull();
    expect(describeTripLength('', '2026-08-05')).toBeNull();
  });

  it('says nothing for an inverted range — the validator owns that message', () => {
    // Two messages about the same two fields would compete; the rose "End date
    // can't be before the start date" is the one that should win.
    expect(describeTripLength('2026-08-05', '2026-08-01')).toBeNull();
  });
});

describe('filterExperiences', () => {
  function named(name: string, location: string): Experience {
    return { ...experience('2026-08-10', '2026-08-12'), id: name, name, location };
  }

  const all = [
    named('Family Tahoe 2026', 'Lake Tahoe, CA'),
    named('Tony Fam Trip', 'Puerto Vallarta'),
    named("Sarah's Wedding", 'Austin, TX'),
  ];

  it('returns everything for an empty or blank query', () => {
    // Clearing the box has to restore the full list, not empty it.
    expect(filterExperiences(all, '')).toEqual(all);
    expect(filterExperiences(all, '   ')).toEqual(all);
  });

  it('matches on name, case-insensitively', () => {
    expect(filterExperiences(all, 'tahoe').map((e) => e.name)).toEqual(['Family Tahoe 2026']);
    expect(filterExperiences(all, 'TAHOE').map((e) => e.name)).toEqual(['Family Tahoe 2026']);
  });

  it('matches on location as well as name', () => {
    expect(filterExperiences(all, 'austin').map((e) => e.name)).toEqual(["Sarah's Wedding"]);
  });

  it('matches a substring, not just a prefix', () => {
    expect(filterExperiences(all, 'fam').map((e) => e.name)).toEqual(['Family Tahoe 2026', 'Tony Fam Trip']);
  });

  it('ignores surrounding whitespace', () => {
    expect(filterExperiences(all, '  tahoe  ').map((e) => e.name)).toEqual(['Family Tahoe 2026']);
  });

  it('returns nothing when there is no match', () => {
    expect(filterExperiences(all, 'reykjavik')).toEqual([]);
  });

  it('does not mutate the input array', () => {
    const before = [...all];
    filterExperiences(all, 'tahoe');
    expect(all).toEqual(before);
  });
});

describe('locationForCard', () => {
  it('drops a trailing ", United States"', () => {
    expect(locationForCard('South Lake Tahoe, California, United States')).toBe('South Lake Tahoe, California');
  });

  it('returns empty when the whole location is just "United States"', () => {
    expect(locationForCard('United States')).toBe('');
  });

  it('leaves a non-US location untouched', () => {
    expect(locationForCard('Kyoto, Japan')).toBe('Kyoto, Japan');
  });

  it('leaves an empty location untouched', () => {
    expect(locationForCard('')).toBe('');
  });

  it('does not strip "United States" from the middle of a longer string', () => {
    // Only a trailing country component counts — matching how
    // location-search.service.ts builds the string as trailing parts.
    expect(locationForCard('United States Embassy, Kyoto')).toBe('United States Embassy, Kyoto');
  });
});
