import { describeUploadOutcome } from './timeline-photo.store';

/**
 * Before partial success existed, any single failure threw and the batch
 * reported "Couldn't upload one or more photos" — even when 47 of 50 had
 * uploaded fine. These pin that the message reflects what actually happened.
 *
 * The copy changed on 2026-08-10 when video landed (F-140), and both changes
 * are about not naming a cause the message cannot know:
 *
 * - "not an image, or over 15MB" became "photos must be under 15MB, videos
 *   under 25MB", because there are now two caps and the old text would tell
 *   someone their 20 MB video was "not an image".
 * - "HEIC isn't supported on this browser" became "couldn't be opened by this
 *   browser". HEIC was a fair guess when images were the only input; with
 *   video it is as likely to be an HEVC `.mov`, and naming the wrong cause
 *   sends the user to fix the wrong thing.
 */
describe('describeUploadOutcome', () => {
  it('says nothing when every file uploaded', () => {
    expect(describeUploadOutcome({ skipped: 0, unreadable: 0, failed: 0 })).toBeNull();
  });

  it('reports skipped files with both caps, since there are two', () => {
    expect(describeUploadOutcome({ skipped: 2, unreadable: 0, failed: 0 })).toBe(
      '2 skipped (photos must be under 15MB, videos under 25MB).',
    );
  });

  it('does not guess why a file could not be opened', () => {
    // It could be HEIC, or an HEVC .mov, or a corrupt file. The message says
    // what is known — the browser could not open it — and stops there.
    expect(describeUploadOutcome({ skipped: 0, unreadable: 1, failed: 0 })).toBe(
      "1 couldn't be opened by this browser.",
    );
  });

  it('reports upload failures separately from files it never tried', () => {
    expect(describeUploadOutcome({ skipped: 0, unreadable: 0, failed: 3 })).toBe('3 failed to upload.');
  });

  it('joins two causes with "and"', () => {
    expect(describeUploadOutcome({ skipped: 1, unreadable: 2, failed: 0 })).toBe(
      "1 skipped (photos must be under 15MB, videos under 25MB) and 2 couldn't be opened by this browser.",
    );
  });

  it('joins three causes with commas and a final "and"', () => {
    expect(describeUploadOutcome({ skipped: 1, unreadable: 2, failed: 3 })).toBe(
      "1 skipped (photos must be under 15MB, videos under 25MB), 2 couldn't be opened by this browser and 3 failed to upload.",
    );
  });

  it('capitalises the sentence whichever cause comes first', () => {
    expect(describeUploadOutcome({ skipped: 0, unreadable: 0, failed: 1 })!.startsWith('1 failed')).toBeTrue();
    expect(describeUploadOutcome({ skipped: 4, unreadable: 0, failed: 0 })!.startsWith('4 skipped')).toBeTrue();
  });

  it('names no cap the caps do not actually enforce', () => {
    // A guard against the copy drifting away from MAX_PHOTO_BYTES /
    // MAX_VIDEO_BYTES: this string is the only place a user learns the limits,
    // and it went four days describing a 15MB video cap that was never real.
    const message = describeUploadOutcome({ skipped: 1, unreadable: 0, failed: 0 })!;
    expect(message).toContain('15MB');
    expect(message).toContain('25MB');
  });
});
