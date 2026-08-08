import { dayLabel, toLocalIsoDate, todayLocalIsoDate } from '../../dashboard/experience';
import { TimelinePhoto } from '../timeline-photo.store';

/**
 * Groups the timeline's photos into days.
 *
 * MVP item 2 promises a "shared chronological timeline" and what shipped was a
 * flat 3-across grid with no date anywhere on it (F-110) — chronological only
 * in the sense that the rows happened to be sorted. A trip's photos are the one
 * thing in this app whose *when* is the point.
 *
 * Newest day first, matching the query's `order('created_at', desc)`, and the
 * photos inside a day keep the order they arrived in. This does not re-sort:
 * if the store's ordering ever changes, the groups follow it rather than
 * quietly disagreeing with the "Load more photos" cursor, which pages on that
 * same `created_at`.
 */
export interface TimelineDay {
  /** Local 'YYYY-MM-DD' — the group key, and stable for `track`. */
  date: string;
  /** "Today", "Yesterday", or "Mon, Aug 3". */
  label: string;
  photos: TimelinePhoto[];
}

export function groupPhotosByDay(
  photos: readonly TimelinePhoto[],
  today = todayLocalIsoDate(),
): TimelineDay[] {
  const days: TimelineDay[] = [];

  for (const photo of photos) {
    // `createdAt` is a raw timestamptz string from PostgREST. `new Date` parses
    // it to an instant, and toLocalIsoDate reads that instant's *local*
    // calendar fields — so a photo uploaded at 23:00 UTC groups under the day
    // the user was actually living in, which is the whole point on a trip.
    const date = toLocalIsoDate(new Date(photo.createdAt));
    const current = days[days.length - 1];

    if (current && current.date === date) {
      current.photos.push(photo);
    } else {
      days.push({ date, label: dayLabel(date, today), photos: [photo] });
    }
  }

  return days;
}

/**
 * The accessible name for a photo's grid link.
 *
 * Every tile was `<a><img alt=""></a>` with nothing else in it, so a screen
 * reader read up to fifty consecutive links as "link, link, link…" with no way
 * to tell them apart or to know what any of them led to (F-222). The caption is
 * the best name when there is one; the date is the fallback, and it is a real
 * one — on a timeline, "Photo from Mon, Aug 3" genuinely distinguishes.
 */
export function photoLinkLabel(photo: TimelinePhoto, today = todayLocalIsoDate()): string {
  const caption = photo.caption?.trim();
  if (caption) {
    return caption;
  }

  return `Photo from ${dayLabel(toLocalIsoDate(new Date(photo.createdAt)), today)}`;
}
