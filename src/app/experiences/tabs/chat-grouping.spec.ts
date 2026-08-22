import { ChatRow, chatRows, dayLabel } from './chat-grouping';
import { ChatMessage, ExperienceMember } from '../../dashboard/experience';

/**
 * The chat's day separators and author grouping (F-102).
 *
 * The interesting cases are all boundaries — midnight, the five-minute gap, a
 * system notice interrupting a run — and each has an answer that is only
 * obviously right once stated. Two messages a minute apart group; the same two
 * either side of midnight must not, or the day separator would sit inside a
 * run and the message under it would have no avatar.
 */
describe('chat grouping', () => {
  const ada: ExperienceMember = { id: 'ada', displayName: 'Ada', initials: 'AD', color: 'bg-indigo-700', role: 'member' as const };
  const bo: ExperienceMember = { id: 'bo', displayName: 'Bo', initials: 'BO', color: 'bg-teal-700', role: 'member' as const };

  let id = 0;
  function msg(author: ExperienceMember | null, iso: string): ChatMessage {
    return {
      id: `m${++id}`,
      authorId: author?.id ?? null,
      text: 'hello',
      createdAt: new Date(iso),
      itineraryItemId: null,
      itineraryItemDeletedById: null,
      itineraryItemDeletedAt: null,
      travelPlanId: null,
      deletedById: null,
      deletedAt: null,
    };
  }

  /** Local-midnight ISO for a date, so the fixtures are timezone-independent. */
  function at(day: number, time: string): string {
    return `2026-08-0${day}T${time}`;
  }

  const days = (rows: ChatRow[]) => rows.filter((r) => r.kind === 'day').map((r) => (r as { label: string }).label);
  const flags = (rows: ChatRow[]) =>
    rows
      .filter((r) => r.kind === 'message')
      .map((r) => r as Extract<ChatRow, { kind: 'message' }>)
      .map((r) => `${r.startsGroup ? 'S' : '-'}${r.endsGroup ? 'E' : '-'}`);

  it('puts one separator per day, not one per message', () => {
    const rows = chatRows(
      [msg(ada, at(3, '09:00')), msg(bo, at(3, '10:00')), msg(ada, at(4, '09:00'))],
      '2026-08-07',
    );

    expect(days(rows)).toEqual(['Mon, Aug 3', 'Tue, Aug 4']);
  });

  it('names today and yesterday rather than dating them', () => {
    expect(dayLabel('2026-08-07', '2026-08-07')).toBe('Today');
    expect(dayLabel('2026-08-06', '2026-08-07')).toBe('Yesterday');
    expect(dayLabel('2026-08-05', '2026-08-07')).toBe('Wed, Aug 5');
  });

  it('crosses a month boundary when working out yesterday', () => {
    // Date arithmetic, not string arithmetic: "2026-08-01 minus one day" is
    // July, and subtracting from the day-of-month would give 2026-08-00.
    expect(dayLabel('2026-07-31', '2026-08-01')).toBe('Yesterday');
  });

  it('groups a run from one person and marks only its ends', () => {
    const rows = chatRows(
      [msg(ada, at(3, '09:00')), msg(ada, at(3, '09:01')), msg(ada, at(3, '09:02'))],
      '2026-08-07',
    );

    // Avatar on the first, timestamp on the last, nothing on the middle.
    expect(flags(rows)).toEqual(['S-', '--', '-E']);
  });

  it('breaks the run when someone else speaks', () => {
    const rows = chatRows([msg(ada, at(3, '09:00')), msg(bo, at(3, '09:01')), msg(ada, at(3, '09:02'))], '2026-08-07');

    expect(flags(rows)).toEqual(['SE', 'SE', 'SE']);
  });

  it('breaks the run after a five-minute gap, and not before it', () => {
    const within = chatRows([msg(ada, at(3, '09:00:00')), msg(ada, at(3, '09:05:00'))], '2026-08-07');
    expect(flags(within)).toEqual(['S-', '-E']);

    const beyond = chatRows([msg(ada, at(3, '09:00:00')), msg(ada, at(3, '09:05:01'))], '2026-08-07');
    expect(flags(beyond)).toEqual(['SE', 'SE']);
  });

  it('never groups across midnight, however close the two messages are', () => {
    // One minute apart, and they must still split — otherwise the day
    // separator lands inside a run and the message under it has no avatar.
    const rows = chatRows([msg(ada, at(3, '23:59')), msg(ada, at(4, '00:00'))], '2026-08-07');

    expect(days(rows).length).toBe(2);
    expect(flags(rows)).toEqual(['SE', 'SE']);
  });

  it('lets a system notice interrupt a run', () => {
    // System messages render as centred notices with no avatar. A run that
    // continued across one would put an avatar-less bubble under a notice and
    // read as part of it.
    const rows = chatRows(
      [msg(ada, at(3, '09:00')), msg(null, at(3, '09:01')), msg(ada, at(3, '09:02'))],
      '2026-08-07',
    );

    expect(flags(rows)).toEqual(['SE', 'SE', 'SE']);
  });

  it('handles an empty thread', () => {
    expect(chatRows([], '2026-08-07')).toEqual([]);
  });
});
