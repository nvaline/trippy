import { Experience } from '../dashboard/experience';
import { MAX_LANES, buildCalendar, daysBetween, describeCountdown } from './calendar-months';
import type { CalendarMonthSection } from './calendar-months';

/**
 * The month-grid model (F-107).
 *
 * Everything here runs against a FIXED today ('2026-08-12'), because "today"
 * is an input to the module — that is what keeps these assertions from rotting
 * as the real date moves, and what keeps them identical under CI's
 * TZ=Asia/Tokyo.
 *
 * The calendar facts hard-coded below were computed once and are stable
 * forever: August 2026 starts on a Saturday and has 31 days; September 2026
 * starts on a Tuesday.
 */

const TODAY = '2026-08-12';

function trip(id: string, startDate: string, endDate: string): Experience {
  return {
    id,
    name: `Trip ${id}`,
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

function months(sections: ReturnType<typeof buildCalendar>): CalendarMonthSection[] {
  return sections.filter((s): s is CalendarMonthSection => s.kind === 'month');
}

describe('buildCalendar', () => {
  it('returns nothing for no trips, so the page shows its empty state instead of a blank grid', () => {
    expect(buildCalendar([], TODAY)).toEqual([]);
  });

  it('lays August 2026 out Monday-first: five pad cells, 31 days, six full weeks', () => {
    const [august] = months(buildCalendar([trip('a', '2026-08-17', '2026-08-23')], TODAY));

    expect(august.label).toBe('August 2026');
    expect(august.weeks.length).toBe(6);
    for (const week of august.weeks) {
      expect(week.length).toBe(7);
    }
    // August 1st 2026 is a Saturday — column 5 when Monday is column 0.
    expect(august.weeks[0].slice(0, 5).every((cell) => cell.day === null)).toBeTrue();
    expect(august.weeks[0][5].day).toBe(1);
    // 5 pad + 31 days = 36 cells, squared to 42 with 6 trailing pads.
    expect(august.weeks[5].filter((cell) => cell.day !== null).length).toBe(1);
    expect(august.weeks[5][0].day).toBe(31);
  });

  it('marks exactly today', () => {
    const [august] = months(buildCalendar([trip('a', '2026-08-17', '2026-08-23')], TODAY));
    const days = august.weeks.flat();

    expect(days.filter((cell) => cell.isToday).map((cell) => cell.iso)).toEqual([TODAY]);
  });

  it('draws a trip as a continuous span with rounded ends on its real first and last day', () => {
    // Aug 17 2026 is a Monday, so 17–23 is one full Monday-first week.
    const [august] = months(buildCalendar([trip('a', '2026-08-17', '2026-08-23')], TODAY));
    const week = august.weeks[3];

    expect(week.every((cell) => cell.lanes[0] !== null)).toBeTrue();
    expect(week.map((cell) => cell.lanes[0]!.isStart)).toEqual([true, false, false, false, false, false, false]);
    expect(week.map((cell) => cell.lanes[0]!.isEnd)).toEqual([false, false, false, false, false, false, true]);

    // And nowhere else: the day before and after carry no segment.
    const byDay = new Map(august.weeks.flat().map((cell) => [cell.day, cell]));
    expect(byDay.get(16)!.lanes[0]).toBeNull();
    expect(byDay.get(24)!.lanes[0]).toBeNull();
  });

  it('keeps each overlapping trip in one stable lane for the whole month', () => {
    const sections = buildCalendar(
      [trip('a', '2026-08-10', '2026-08-20'), trip('b', '2026-08-15', '2026-08-25')],
      TODAY,
    );
    const [august] = months(sections);
    const byDay = new Map(august.weeks.flat().map((cell) => [cell.day, cell]));

    // On the 16th both are present; earlier starter in lane 0.
    expect(byDay.get(16)!.lanes[0]!.experienceId).toBe('a');
    expect(byDay.get(16)!.lanes[1]!.experienceId).toBe('b');
    // On the 22nd only b remains — and it is STILL in lane 1, not promoted.
    // A per-day assignment would move its bar up a slot mid-span and read as
    // two different trips.
    expect(byDay.get(22)!.lanes[0]).toBeNull();
    expect(byDay.get(22)!.lanes[1]!.experienceId).toBe('b');
  });

  it('reuses a lane once its trip has ended — the cap is a concurrency budget, not a monthly quota', () => {
    // Found on a real account, not invented: four trips in one August, never
    // more than two on the same day — and the fourth had no bar, because the
    // first draft assigned lane = index-within-month. Kyoto 8–13, Lisbon 9–14,
    // Tahoe 17–23, Festival 21–25: two lanes suffice, so all four must draw.
    const [august] = months(
      buildCalendar(
        [
          trip('kyoto', '2026-08-08', '2026-08-13'),
          trip('lisbon', '2026-08-09', '2026-08-14'),
          trip('tahoe', '2026-08-17', '2026-08-23'),
          trip('festival', '2026-08-21', '2026-08-25'),
        ],
        TODAY,
      ),
    );
    const byDay = new Map(august.weeks.flat().map((cell) => [cell.day, cell]));

    // Tahoe reuses lane 0 (free after the 13th); Festival reuses lane 1.
    expect(byDay.get(18)!.lanes[0]!.experienceId).toBe('tahoe');
    expect(byDay.get(22)!.lanes[1]!.experienceId).toBe('festival');
    // The failure this pins against: every trip has a bar somewhere.
    const barred = new Set(
      august.weeks.flat().flatMap((cell) => cell.lanes.filter((l) => l !== null).map((l) => l!.experienceId)),
    );
    expect([...barred].sort()).toEqual(['festival', 'kyoto', 'lisbon', 'tahoe']);
    // And only two lanes exist, so the grid stays quiet.
    expect(byDay.get(18)!.lanes.length).toBe(2);
  });

  it('does not share a lane between a trip ending and one starting the same day', () => {
    // busyUntil < startDate must be strict: sharing would fuse two bars into
    // one continuous span on the handover day, which reads as one long trip.
    const [august] = months(
      buildCalendar([trip('a', '2026-08-10', '2026-08-15'), trip('b', '2026-08-15', '2026-08-20')], TODAY),
    );
    const byDay = new Map(august.weeks.flat().map((cell) => [cell.day, cell]));

    expect(byDay.get(15)!.lanes[0]!.experienceId).toBe('a');
    expect(byDay.get(15)!.lanes[1]!.experienceId).toBe('b');
  });

  it('caps the bars at MAX_LANES but never drops a trip from the cards', () => {
    const overlapping = ['a', 'b', 'c', 'd'].map((id) => trip(id, '2026-08-10', '2026-08-20'));
    const [august] = months(buildCalendar(overlapping, TODAY));
    const byDay = new Map(august.weeks.flat().map((cell) => [cell.day, cell]));

    expect(byDay.get(15)!.lanes.length).toBe(MAX_LANES);
    expect(august.trips.length).toBe(4);
  });

  it('renders every month a long trip touches, including ones it merely crosses', () => {
    // Aug 30 → Oct 2 crosses all of September; losing the bar for a month in
    // the middle is the failure this pins against.
    const keys = months(buildCalendar([trip('a', '2026-08-30', '2026-10-02')], TODAY)).map((m) => m.key);
    expect(keys).toEqual(['2026-08', '2026-09', '2026-10']);

    const september = months(buildCalendar([trip('a', '2026-08-30', '2026-10-02')], TODAY))[1];
    const byDay = new Map(september.weeks.flat().map((cell) => [cell.day, cell]));
    expect(byDay.get(15)!.lanes[0]!.experienceId).toBe('a');
    // Mid-span: neither end is rounded in September.
    expect(byDay.get(15)!.lanes[0]!.isStart).toBeFalse();
    expect(byDay.get(15)!.lanes[0]!.isEnd).toBeFalse();
    expect(september.trips.map((t) => t.id)).toEqual(['a']);
  });

  it('always includes the current month, and collapses the skipped stretch to one labeled gap', () => {
    // Only trip is in December; today is August. The current month must still
    // render (today needs a home), with one gap section covering Sep–Nov.
    const sections = buildCalendar([trip('a', '2026-12-05', '2026-12-09')], TODAY);

    expect(sections.map((s) => s.kind)).toEqual(['month', 'gap', 'month']);
    expect((sections[0] as CalendarMonthSection).key).toBe('2026-08');
    expect((sections[0] as CalendarMonthSection).isCurrent).toBeTrue();
    expect(sections[1].kind === 'gap' && sections[1].label).toBe('No trips Sep 2026 – Nov 2026');
    expect((sections[2] as CalendarMonthSection).key).toBe('2026-12');
  });

  it('labels a single skipped month without pretending it is a range', () => {
    const sections = buildCalendar([trip('a', '2026-10-05', '2026-10-09')], TODAY);
    expect(sections[1].kind === 'gap' && sections[1].label).toBe('No trips in September 2026');
  });

  it('flags past months as past and nothing else — the fade must not touch the present', () => {
    const sections = buildCalendar(
      [trip('old', '2026-05-01', '2026-05-04'), trip('next', '2026-08-17', '2026-08-23')],
      TODAY,
    );
    const flags = months(sections).map((m) => ({ key: m.key, isPast: m.isPast, isCurrent: m.isCurrent }));

    expect(flags).toEqual([
      { key: '2026-05', isPast: true, isCurrent: false },
      { key: '2026-08', isPast: false, isCurrent: true },
    ]);
  });

  it('includes past trips at all — the old page filtered them out, which was half of F-107', () => {
    const sections = buildCalendar([trip('old', '2026-05-01', '2026-05-04')], TODAY);
    const may = months(sections)[0];

    expect(may.key).toBe('2026-05');
    expect(may.trips.map((t) => t.id)).toEqual(['old']);
  });
});

describe('describeCountdown', () => {
  const cases: [string, string, string | null][] = [
    ['2026-08-17', '2026-08-23', 'In 5 days'],
    ['2026-08-13', '2026-08-14', 'Starts tomorrow'],
    ['2026-08-12', '2026-08-15', 'Starts today'],
    ['2026-08-10', '2026-08-15', 'Happening now'],
    ['2026-08-12', '2026-08-12', 'Starts today'],
    ['2026-05-01', '2026-05-04', null],
  ];

  for (const [start, end, expected] of cases) {
    it(`says ${JSON.stringify(expected)} for ${start} → ${end}`, () => {
      expect(describeCountdown(trip('x', start, end), TODAY)).toBe(expected);
    });
  }
});

describe('daysBetween', () => {
  it('is whole days regardless of the runner timezone — CI runs this under Asia/Tokyo', () => {
    expect(daysBetween('2026-08-12', '2026-08-17')).toBe(5);
    expect(daysBetween('2026-08-31', '2026-09-01')).toBe(1);
    // Across a DST boundary in most western timezones; still exactly whole.
    expect(daysBetween('2026-03-07', '2026-03-09')).toBe(2);
  });
});
