import { ChatMessage, toLocalIsoDate, todayLocalIsoDate } from '../../dashboard/experience';

/**
 * Turns a flat message list into the rows the chat actually renders: day
 * separators, plus a per-message flag for whether it starts a new group.
 *
 * The chat was 41 visually identical rows with no date anywhere and an avatar
 * beside every line, including six in a row from the same person (F-102). Two
 * separate problems, and they have to be solved together because the second
 * one's answer ("hide the repeated avatar") is wrong across a day boundary.
 *
 * A pure function, not a computed inside the component, because the interesting
 * part is the boundary arithmetic — midnight, the gap threshold, a system
 * message interrupting a run — and that deserves testing without a fixture.
 */

/** A run of messages breaks after this long, even from the same person. */
export const GROUP_GAP_MS = 5 * 60 * 1000;

export type ChatRow =
  | { kind: 'day'; key: string; label: string }
  | {
      kind: 'message';
      key: string;
      message: ChatMessage;
      /** First of a run: shows the avatar. */
      startsGroup: boolean;
      /** Last of a run: shows the timestamp. */
      endsGroup: boolean;
    };

/** "Today", "Yesterday", or "Mon, Aug 3" — the same shape the itinerary uses. */
export function dayLabel(isoDate: string, today = todayLocalIsoDate()): string {
  if (isoDate === today) {
    return 'Today';
  }

  const yesterday = new Date(today + 'T00:00:00');
  yesterday.setDate(yesterday.getDate() - 1);
  if (isoDate === toLocalIsoDate(yesterday)) {
    return 'Yesterday';
  }

  return new Date(isoDate + 'T00:00:00').toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

export function chatRows(messages: readonly ChatMessage[], today = todayLocalIsoDate()): ChatRow[] {
  const rows: ChatRow[] = [];
  let lastDate: string | null = null;

  for (let i = 0; i < messages.length; i++) {
    const message = messages[i];
    const date = toLocalIsoDate(message.createdAt);

    if (date !== lastDate) {
      rows.push({ kind: 'day', key: `day-${date}`, label: dayLabel(date, today) });
      lastDate = date;
    }

    // System messages (no author) are centred notices and never group: they
    // interrupt a run rather than joining one, so the message after a system
    // notice starts a fresh group even from the same person.
    const previous = messages[i - 1];
    const next = messages[i + 1];

    rows.push({
      kind: 'message',
      key: message.id,
      message,
      startsGroup: !continues(previous, message, date),
      endsGroup: !continues(message, next, next && toLocalIsoDate(next.createdAt)),
    });
  }

  return rows;
}

/** Whether `b` continues `a`'s run — same author, same day, close in time. */
function continues(a: ChatMessage | undefined, b: ChatMessage | undefined, bDate: string | undefined): boolean {
  if (!a || !b || !a.author || !b.author) {
    return false;
  }
  if (a.author.id !== b.author.id) {
    return false;
  }
  if (bDate !== toLocalIsoDate(a.createdAt)) {
    return false;
  }
  return b.createdAt.getTime() - a.createdAt.getTime() <= GROUP_GAP_MS;
}
