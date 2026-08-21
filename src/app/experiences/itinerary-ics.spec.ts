import { escapeIcsText, foldIcsLine, googleCalendarUrl, icsCalendar, type IcsEvent, type IcsTrip } from './itinerary-ics';

/**
 * The ICS builder — pure functions, no TestBed.
 *
 * The format assertions here are the only thing standing between the export
 * and a file that *looks* right in an editor while being invalid at the byte
 * level (folding, CRLF) or silently wrong in a calendar (a timezone suffix
 * moving every event for viewers in another zone). Nothing downstream — not
 * the modal, not the Edge Function — re-checks any of this.
 */
describe('itinerary ICS export', () => {
  const trip: IcsTrip = { name: 'Kyoto Autumn 2026', location: 'Kyoto, Japan' };
  const now = new Date('2026-08-21T17:45:00.000Z');

  function event(overrides: Partial<IcsEvent> = {}): IcsEvent {
    return {
      id: 'item-1',
      title: 'Dinner at the lodge',
      date: '2026-08-15',
      startTime: '19:00',
      endTime: '20:30',
      ...overrides,
    };
  }

  function lines(ics: string): string[] {
    // Unfold before asserting on content: folding may split any line.
    return ics.replace(/\r\n /g, '').split('\r\n').filter(Boolean);
  }

  describe('the calendar', () => {
    it('emits floating event times — no Z, no TZID — so 7pm stays 7pm everywhere', () => {
      const out = lines(icsCalendar([event()], trip, now));

      expect(out).toContain('DTSTART:20260815T190000');
      expect(out).toContain('DTEND:20260815T203000');
      // The one line that MAY carry a zone is DTSTAMP (the RFC requires UTC
      // there); asserting on the start/end lines specifically is what makes
      // "someone added a Z" fail here and nowhere else.
      for (const line of out) {
        if (line.startsWith('DTSTART') || line.startsWith('DTEND')) {
          expect(line).not.toContain('Z');
          expect(line).not.toContain('TZID');
        }
      }
      expect(out).toContain(`DTSTAMP:20260821T174500Z`);
    });

    it('accepts Postgres time strings ("19:00:00") identically', () => {
      const out = lines(icsCalendar([event({ startTime: '19:00:00', endTime: '20:30:00' })], trip, now));
      expect(out).toContain('DTSTART:20260815T190000');
      expect(out).toContain('DTEND:20260815T203000');
    });

    it('gives every event a stable UID, which is what lets a re-fetch update instead of duplicate', () => {
      const out = lines(icsCalendar([event()], trip, now));
      expect(out).toContain('UID:item-1@itrippy.net');
    });

    it('wraps a valid envelope with the trip as the calendar name', () => {
      const out = lines(icsCalendar([event()], trip, now));
      expect(out[0]).toBe('BEGIN:VCALENDAR');
      expect(out[out.length - 1]).toBe('END:VCALENDAR');
      expect(out).toContain('VERSION:2.0');
      expect(out).toContain('X-WR-CALNAME:Kyoto Autumn 2026');
    });

    it('carries the trip location on each event, and omits the line when there is none', () => {
      expect(lines(icsCalendar([event()], trip, now))).toContain('LOCATION:Kyoto\\, Japan');
      const bare = lines(icsCalendar([event()], { name: 'Trip', location: null }, now));
      expect(bare.some((line) => line.startsWith('LOCATION'))).toBeFalse();
    });

    it('emits one VEVENT per item and none for an empty list — a valid, empty calendar', () => {
      const three = icsCalendar([event(), event({ id: 'b' }), event({ id: 'c' })], trip, now);
      expect(three.match(/BEGIN:VEVENT/g)!.length).toBe(3);

      const none = icsCalendar([], trip, now);
      expect(none).toContain('BEGIN:VCALENDAR');
      expect(none).not.toContain('BEGIN:VEVENT');
    });

    it('terminates every line with CRLF — the RFC requires it and some parsers hard-reject bare LF', () => {
      const ics = icsCalendar([event()], trip, now);
      expect(ics.includes('\r\n')).toBeTrue();
      expect(ics.replace(/\r\n/g, '')).not.toContain('\n');
      expect(ics.endsWith('\r\n')).toBeTrue();
    });
  });

  describe('escaping', () => {
    it('escapes the four TEXT metacharacters, backslash first', () => {
      expect(escapeIcsText('Dinner; drinks, maybe')).toBe('Dinner\\; drinks\\, maybe');
      expect(escapeIcsText('a\\b')).toBe('a\\\\b');
      expect(escapeIcsText('line one\nline two')).toBe('line one\\nline two');
      expect(escapeIcsText('crlf\r\nhere')).toBe('crlf\\nhere');
    });

    it('reaches the SUMMARY through the calendar', () => {
      const out = lines(icsCalendar([event({ title: 'Dinner; drinks, maybe' })], trip, now));
      expect(out).toContain('SUMMARY:Dinner\\; drinks\\, maybe');
    });
  });

  describe('folding', () => {
    it('leaves short lines alone and folds at 75 octets with a space-led continuation', () => {
      expect(foldIcsLine('SUMMARY:Dinner')).toBe('SUMMARY:Dinner');

      const long = 'SUMMARY:' + 'a'.repeat(200);
      const folded = foldIcsLine(long);
      for (const piece of folded.split('\r\n')) {
        expect(new TextEncoder().encode(piece).length).toBeLessThanOrEqual(75);
      }
      expect(folded.split('\r\n').slice(1).every((piece) => piece.startsWith(' '))).toBeTrue();
      // Unfolding restores the original exactly.
      expect(folded.replace(/\r\n /g, '')).toBe(long);
    });

    it('counts octets, not characters, and never splits a multi-byte sequence', () => {
      // Each 京 is 3 UTF-8 bytes, so a character count of 75 would overflow.
      const long = 'SUMMARY:' + '京'.repeat(60);
      const folded = foldIcsLine(long);
      const encoder = new TextEncoder();
      const decoder = new TextDecoder('utf-8', { fatal: true });
      for (const piece of folded.split('\r\n')) {
        const bytes = encoder.encode(piece);
        expect(bytes.length).toBeLessThanOrEqual(75);
        // fatal:true throws on a broken sequence — the invalid-at-byte-level file.
        expect(() => decoder.decode(bytes)).not.toThrow();
      }
      expect(folded.replace(/\r\n /g, '')).toBe(long);
    });
  });

  describe('the Google Calendar URL', () => {
    it('prefills title, floating dates pair, location and details', () => {
      const url = new URL(googleCalendarUrl(event(), trip));
      expect(url.origin + url.pathname).toBe('https://calendar.google.com/calendar/render');
      expect(url.searchParams.get('action')).toBe('TEMPLATE');
      expect(url.searchParams.get('text')).toBe('Dinner at the lodge');
      expect(url.searchParams.get('dates')).toBe('20260815T190000/20260815T203000');
      expect(url.searchParams.get('location')).toBe('Kyoto, Japan');
      expect(url.searchParams.get('details')).toContain('Kyoto Autumn 2026');
      // No ctz and no Z: the same floating semantics as the .ics.
      expect(url.searchParams.get('ctz')).toBeNull();
      expect(url.searchParams.get('dates')).not.toContain('Z');
    });

    it('survives titles that would break a hand-built query string', () => {
      const url = new URL(googleCalendarUrl(event({ title: 'Drinks & döner = 100%?' }), trip));
      expect(url.searchParams.get('text')).toBe('Drinks & döner = 100%?');
    });

    it('omits location when the trip has none', () => {
      const url = new URL(googleCalendarUrl(event(), { name: 'Trip', location: null }));
      expect(url.searchParams.has('location')).toBeFalse();
    });
  });
});
