import { groupPhotosByDay, photoLinkLabel } from './timeline-grouping';
import { TimelinePhoto } from '../timeline-photo.store';

/**
 * The timeline's day grouping and per-tile accessible names (F-110, F-222).
 *
 * The grouping itself is three lines; the parts worth pinning are the ones that
 * would break silently — the local-vs-UTC day boundary, and the assumption that
 * the store hands over photos already ordered.
 */
describe('timeline grouping', () => {
  let id = 0;
  function photo(createdAt: string, caption: string | null = null): TimelinePhoto {
    return {
      id: `p${++id}`,
      url: 'u',
      thumbUrl: 't',
      caption,
      storagePath: 's',
      thumbPath: null,
      uploadedBy: 'me',
      createdAt,
      mediaType: 'photo',
    };
  }

  /** Local midnight for a date, so fixtures don't depend on the runner's zone. */
  function localIso(day: string, time: string): string {
    return new Date(`${day}T${time}`).toISOString();
  }

  it('puts consecutive photos from one day in one group', () => {
    const days = groupPhotosByDay(
      [photo(localIso('2026-08-06', '18:00')), photo(localIso('2026-08-06', '09:00'))],
      '2026-08-07',
    );

    expect(days.length).toBe(1);
    expect(days[0].photos.length).toBe(2);
    expect(days[0].label).toBe('Yesterday');
  });

  it('starts a new group at a day boundary', () => {
    const days = groupPhotosByDay(
      [photo(localIso('2026-08-07', '09:00')), photo(localIso('2026-08-06', '23:00'))],
      '2026-08-07',
    );

    expect(days.map((d) => d.label)).toEqual(['Today', 'Yesterday']);
  });

  it('groups by the photographer\'s local day, not the UTC one', () => {
    // The bug this guards: reading the day off the raw timestamptz string, or
    // via toISOString(), buckets a 23:00 local photo into tomorrow for any UTC-
    // zone and yesterday for any UTC+ one. On a trip, "which day was this" is
    // the entire question the grouping answers.
    const late = new Date('2026-08-06T23:30:00');
    const early = new Date('2026-08-06T00:30:00');

    const days = groupPhotosByDay([photo(late.toISOString()), photo(early.toISOString())], '2026-08-07');

    expect(days.length)
      .withContext('both are the same local calendar day, whatever UTC says')
      .toBe(1);
  });

  it('does not re-sort, so it cannot disagree with the paging cursor', () => {
    // "Load more photos" pages on created_at descending. If this function
    // sorted independently, a group could contain a photo the cursor had
    // already passed, and the next page would duplicate or skip it.
    const days = groupPhotosByDay(
      [
        photo(localIso('2026-08-05', '09:00')),
        photo(localIso('2026-08-07', '09:00')),
        photo(localIso('2026-08-05', '10:00')),
      ],
      '2026-08-07',
    );

    expect(days.map((d) => d.label)).toEqual(['Wed, Aug 5', 'Today', 'Wed, Aug 5']);
  });

  it('handles an empty timeline', () => {
    expect(groupPhotosByDay([], '2026-08-07')).toEqual([]);
  });

  describe('accessible names', () => {
    it('uses the caption when there is one', () => {
      expect(photoLinkLabel(photo(localIso('2026-08-06', '09:00'), 'Ramen at Ichiran'), '2026-08-07')).toBe(
        'Ramen at Ichiran',
      );
    });

    it('falls back to the date rather than to nothing', () => {
      // Every tile used to be `<a><img alt=""></a>`, so a screen reader read up
      // to fifty consecutive links as "link, link, link…" (F-222).
      expect(photoLinkLabel(photo(localIso('2026-08-06', '09:00')), '2026-08-07')).toBe('Photo from Yesterday');
    });

    it('ignores a whitespace-only caption', () => {
      expect(photoLinkLabel(photo(localIso('2026-08-06', '09:00'), '   '), '2026-08-07')).toBe(
        'Photo from Yesterday',
      );
    });
  });
});
