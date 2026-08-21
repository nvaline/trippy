/**
 * iCalendar (RFC 5545) output for itinerary items, plus the Google Calendar
 * prefill URL — the whole of trippy's calendar-export surface.
 *
 * ## Pure, and consumed twice
 *
 * No Angular, no DOM, no imports: the item modal's "Add to calendar" uses it in
 * the browser, and the `itinerary-feed` Edge Function serves it from Deno. The
 * function cannot import across the repo into `src/`, so it carries a byte-for-
 * byte COPY of this file, and `scripts/ics-copy-sync.test.mjs` fails the moment
 * the two drift — the db:check-sync philosophy applied to code. Edit here,
 * copy there, and the guard tells you if you forget.
 *
 * ## Floating times, deliberately
 *
 * An itinerary item stores a date and two clock times — no timezone, anywhere.
 * So events are emitted as iCalendar "floating" date-times (`DTSTART:
 * 20260815T190000`, no `Z`, no `TZID`), which every calendar renders at that
 * wall-clock time in its own zone: "Dinner at 7pm" stays 7pm. That is the
 * honest encoding of what we store. Inventing a timezone (geocoding one from
 * the trip's coordinates, say) would MOVE events for any viewer whose calendar
 * sits in a different zone than the trip. `DTSTAMP` alone carries a `Z` — the
 * RFC requires it in UTC, and it timestamps the export, not the event.
 *
 * ## What is deliberately absent
 *
 * No `ATTENDEE` lines. iCalendar attendees are `mailto:` addresses, and
 * members' emails carry no select grant (F-186's boundary) — an export must
 * not become the oracle that leaks them. The event travels; the roster
 * doesn't.
 */

/** The slice of an itinerary item the export needs — both the app's mapped
 *  shape and the database row can produce one. Times are "HH:MM" or
 *  "HH:MM:SS" (Postgres `time` returns the latter). */
export interface IcsEvent {
  id: string;
  title: string;
  /** YYYY-MM-DD */
  date: string;
  startTime: string;
  endTime: string;
}

export interface IcsTrip {
  name: string;
  /** The trip's location, used as every event's LOCATION when present. */
  location: string | null;
}

/**
 * Escapes a TEXT value per RFC 5545 §3.3.11: backslash first (or escaping the
 * escapes of the others would double), then semicolon, comma, and newlines.
 * A title like "Dinner; drinks, maybe" breaks an unescaped file in ways some
 * parsers silently mis-split rather than reject.
 */
export function escapeIcsText(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

/**
 * Folds one content line at 75 OCTETS (not characters — RFC 5545 §3.1),
 * continuation lines led by a single space. Splitting is done on character
 * boundaries while counting UTF-8 bytes, because cutting a multi-byte
 * sequence in half produces a file that is invalid at the byte level while
 * looking fine in every editor.
 */
export function foldIcsLine(line: string): string {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= 75) {
    return line;
  }

  const parts: string[] = [];
  let current = '';
  let currentBytes = 0;
  // Continuation lines carry a leading space inside the 75-octet budget.
  let budget = 75;

  for (const char of line) {
    const size = encoder.encode(char).length;
    if (currentBytes + size > budget) {
      parts.push(current);
      current = char;
      currentBytes = size;
      budget = 74;
    } else {
      current += char;
      currentBytes += size;
    }
  }
  parts.push(current);
  return parts.join('\r\n ');
}

/** "2026-08-15" + "19:00[:00]" → "20260815T190000" (floating — no zone). */
function floatingDateTime(date: string, time: string): string {
  const [hh = '00', mm = '00', ss = '00'] = time.split(':');
  return `${date.replace(/-/g, '')}T${hh.padStart(2, '0')}${mm.padStart(2, '0')}${ss.padStart(2, '0')}`;
}

/** DTSTAMP's UTC instant: "20260821T174500Z". */
function utcStamp(now: Date): string {
  return now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

/**
 * A complete VCALENDAR for the given events — one event for the item modal's
 * download, every attended event for the feed.
 *
 * UIDs are stable (`<itemId>@itrippy.net`), which is what makes re-importing
 * or re-fetching UPDATE an event in place instead of duplicating it — the
 * property the live feed depends on entirely.
 */
export function icsCalendar(events: readonly IcsEvent[], trip: IcsTrip, now: Date): string {
  const stamp = utcStamp(now);
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//trippy//itinerary//EN',
    'CALSCALE:GREGORIAN',
    `X-WR-CALNAME:${escapeIcsText(trip.name)}`,
    // Refresh hints for subscribed copies. Apple honours them; Google polls on
    // its own schedule regardless. Harmless in a downloaded file.
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
    'X-PUBLISHED-TTL:PT1H',
  ];

  for (const event of events) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:${event.id}@itrippy.net`,
      `DTSTAMP:${stamp}`,
      `DTSTART:${floatingDateTime(event.date, event.startTime)}`,
      `DTEND:${floatingDateTime(event.date, event.endTime)}`,
      `SUMMARY:${escapeIcsText(event.title)}`,
    );
    if (trip.location) {
      lines.push(`LOCATION:${escapeIcsText(trip.location)}`);
    }
    lines.push(`DESCRIPTION:${escapeIcsText(`From ${trip.name} on trippy`)}`, 'END:VEVENT');
  }

  lines.push('END:VCALENDAR');
  // CRLF is not a nicety: RFC 5545 requires it, and some parsers hard-reject
  // bare LF files.
  return lines.map(foldIcsLine).join('\r\n') + '\r\n';
}

/**
 * Google Calendar's event-template URL for ONE item — the "add this to my
 * calendar" gesture, no file involved. The `dates` pair uses the same floating
 * format as DTSTART (no `Z`, and no `ctz` parameter), which Google renders in
 * the user's own calendar zone — identical semantics to the .ics.
 */
export function googleCalendarUrl(event: IcsEvent, trip: IcsTrip): string {
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: event.title,
    dates: `${floatingDateTime(event.date, event.startTime)}/${floatingDateTime(event.date, event.endTime)}`,
    details: `From ${trip.name} on trippy`,
  });
  if (trip.location) {
    params.set('location', trip.location);
  }
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}
