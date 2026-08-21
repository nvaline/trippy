import {
  LANDS_WITH_YOU_MINUTES,
  TravelPlan,
  TravelSeatClaim,
  boardOrder,
  boardTime,
  formatBoardTime,
  relativeToYou,
  seatsLeft,
  travelDayChips,
  unsharedMemberIds,
} from './travel-board';

/**
 * The board's derivations — pure functions, no TestBed. Ordering, the
 * relative-to-you wording and its threshold, the chip row, and the nudge set
 * are all pinned here; the component specs only prove the template renders
 * what these return.
 */
describe('travel board derivations', () => {
  function plan(overrides: Partial<TravelPlan> = {}): TravelPlan {
    return {
      id: 'p1',
      userId: 'me',
      kind: 'flight',
      direction: 'arrival',
      date: '2026-08-14',
      flightNumber: 'UA 1482',
      airline: 'United',
      originCode: 'SFO',
      originTime: '09:05',
      destCode: 'RNO',
      destTime: '10:22',
      arrivePlace: null,
      seatsOffered: null,
      shared: true,
      ...overrides,
    };
  }

  describe('boardTime', () => {
    it('is the landing time on the arriving board and the takeoff time on the leaving one', () => {
      const p = plan();
      expect(boardTime(p, 'arrival')).toBe('10:22');
      expect(boardTime(p, 'departure')).toBe('09:05');
    });

    it('a drive has only its arrival estimate, on either board', () => {
      const drive = plan({ kind: 'driving', originTime: null, destTime: '14:00' });
      expect(boardTime(drive, 'arrival')).toBe('14:00');
      expect(boardTime(drive, 'departure')).toBe('14:00');
    });
  });

  describe('the chip row', () => {
    it('always offers the trip boundaries, even with no plans at all', () => {
      expect(travelDayChips('2026-08-14', '2026-08-17', [])).toEqual([
        { direction: 'arrival', date: '2026-08-14' },
        { direction: 'departure', date: '2026-08-17' },
      ]);
    });

    it('adds a chip for any other travel day plans actually use, arrivals first', () => {
      const chips = travelDayChips('2026-08-14', '2026-08-17', [
        plan({ date: '2026-08-15' }),
        plan({ direction: 'departure', date: '2026-08-16' }),
      ]);
      expect(chips).toEqual([
        { direction: 'arrival', date: '2026-08-14' },
        { direction: 'arrival', date: '2026-08-15' },
        { direction: 'departure', date: '2026-08-16' },
        { direction: 'departure', date: '2026-08-17' },
      ]);
    });

    it('never duplicates a boundary day a plan also lands on', () => {
      const chips = travelDayChips('2026-08-14', '2026-08-17', [plan()]);
      expect(chips.filter((chip) => chip.date === '2026-08-14').length).toBe(1);
    });
  });

  describe('boardOrder', () => {
    const chip = { direction: 'arrival' as const, date: '2026-08-14' };

    it('sorts by landing time, with drives placed among the flights', () => {
      const order = boardOrder(
        [
          plan({ id: 'late', destTime: '14:00', kind: 'driving', originTime: null }),
          plan({ id: 'first', destTime: '09:48' }),
          plan({ id: 'second', destTime: '10:22' }),
        ],
        chip,
      );
      expect(order.map((p) => p.id)).toEqual(['first', 'second', 'late']);
    });

    it('keeps other days and the other direction off this board', () => {
      const order = boardOrder(
        [plan(), plan({ id: 'other-day', date: '2026-08-15' }), plan({ id: 'leaving', direction: 'departure' })],
        chip,
      );
      expect(order.map((p) => p.id)).toEqual(['p1']);
    });

    it('sinks a plan with no placeable time to the end instead of dropping it', () => {
      // A shared plan must never be invisible for being vague.
      const order = boardOrder(
        [plan({ id: 'vague', kind: 'driving', destTime: null, originTime: null }), plan({ id: 'timed' })],
        chip,
      );
      expect(order.map((p) => p.id)).toEqual(['timed', 'vague']);
    });
  });

  describe('relativeToYou', () => {
    const mine = plan({ destTime: '10:22' });

    it('says who lands first, in minutes under an hour and h/m above', () => {
      expect(relativeToYou(mine, plan({ id: 'a', destTime: '09:48' }), 'arrival')).toBe('34 min before you');
      expect(relativeToYou(mine, plan({ id: 'b', destTime: '12:27' }), 'arrival')).toBe('2h 05m after you');
      expect(relativeToYou(mine, plan({ id: 'c', destTime: '11:22' }), 'arrival')).toBe('1h after you');
    });

    it(`treats anything within ${LANDS_WITH_YOU_MINUTES} minutes as landing together`, () => {
      expect(relativeToYou(mine, plan({ id: 'a', destTime: '10:15' }), 'arrival')).toBe('lands with you');
      expect(relativeToYou(mine, plan({ id: 'b', destTime: '10:32' }), 'arrival')).toBe('lands with you');
      expect(relativeToYou(mine, plan({ id: 'c', destTime: '10:33' }), 'arrival')).toBe('11 min after you');
    });

    it('says "leaves with you" on the departure board', () => {
      const a = plan({ originTime: '09:00' });
      const b = plan({ id: 'b', originTime: '09:05' });
      expect(relativeToYou(a, b, 'departure')).toBe('leaves with you');
    });

    it('offers no relation when either side cannot be placed', () => {
      const vague = plan({ id: 'v', kind: 'driving', destTime: null, originTime: null });
      expect(relativeToYou(mine, vague, 'arrival')).toBeNull();
      expect(relativeToYou(vague, mine, 'arrival')).toBeNull();
    });
  });

  describe('unsharedMemberIds', () => {
    const chip = { direction: 'arrival' as const, date: '2026-08-14' };

    it('lists members with nothing shared for this day and direction', () => {
      const ids = unsharedMemberIds(
        ['me', 'sarah', 'priya'],
        [plan({ userId: 'me' }), plan({ id: 'p2', userId: 'sarah', direction: 'departure', date: '2026-08-17' })],
        chip,
      );
      expect(ids).toEqual(['sarah', 'priya']);
    });
  });

  describe('formatBoardTime', () => {
    it('renders the itinerary wording: 12-hour, no leading zero, noon and midnight right', () => {
      expect(formatBoardTime('09:05')).toBe('9:05 AM');
      expect(formatBoardTime('14:00')).toBe('2:00 PM');
      expect(formatBoardTime('00:10')).toBe('12:10 AM');
      expect(formatBoardTime('12:00')).toBe('12:00 PM');
    });
  });

  describe('seatsLeft (PR C)', () => {
    const drive = (over: Partial<TravelPlan> = {}) =>
      plan({ id: 'd1', kind: 'driving', seatsOffered: 2, shared: true, ...over });
    const claim = (userId: string, planId = 'd1'): TravelSeatClaim => ({ id: 'c-' + userId, planId, userId });

    it('is null when the seat UI does not apply — flight, unshared, or nothing offered', () => {
      expect(seatsLeft(plan({ kind: 'flight', seatsOffered: null }), [])).toBeNull();
      expect(seatsLeft(drive({ shared: false }), [])).toBeNull();
      expect(seatsLeft(drive({ seatsOffered: null }), [])).toBeNull();
      expect(seatsLeft(drive({ seatsOffered: 0 }), [])).toBeNull();
    });

    it("counts only THIS plan's claims", () => {
      expect(seatsLeft(drive(), [claim('sarah'), claim('priya', 'other-plan')])).toBe(1);
    });

    it('answers 0 for a full car, never negative', () => {
      expect(seatsLeft(drive(), [claim('sarah'), claim('priya')])).toBe(0);
      // Seats narrowed after claims landed: still 0, not −1.
      expect(seatsLeft(drive({ seatsOffered: 1 }), [claim('sarah'), claim('priya')])).toBe(0);
    });
  });
});
