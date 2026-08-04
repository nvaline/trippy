import { describeUploadOutcome } from './timeline-photo.store';

/**
 * Before partial success existed, any single failure threw and the batch
 * reported "Couldn't upload one or more photos" — even when 47 of 50 had
 * uploaded fine. These pin that the message reflects what actually happened.
 */
describe('describeUploadOutcome', () => {
  it('says nothing when every file uploaded', () => {
    expect(describeUploadOutcome({ skipped: 0, unreadable: 0, failed: 0 })).toBeNull();
  });

  it('reports skipped files with the reason', () => {
    expect(describeUploadOutcome({ skipped: 2, unreadable: 0, failed: 0 })).toBe(
      '2 skipped (not an image, or over 15MB).',
    );
  });

  it('names HEIC for files the browser could not open, since that is the likely cause', () => {
    expect(describeUploadOutcome({ skipped: 0, unreadable: 1, failed: 0 })).toBe(
      "1 couldn't be opened (HEIC isn't supported on this browser).",
    );
  });

  it('reports upload failures separately from files it never tried', () => {
    expect(describeUploadOutcome({ skipped: 0, unreadable: 0, failed: 3 })).toBe('3 failed to upload.');
  });

  it('joins two causes with "and"', () => {
    expect(describeUploadOutcome({ skipped: 1, unreadable: 2, failed: 0 })).toBe(
      "1 skipped (not an image, or over 15MB) and 2 couldn't be opened (HEIC isn't supported on this browser).",
    );
  });

  it('joins three causes with commas and a final "and"', () => {
    expect(describeUploadOutcome({ skipped: 1, unreadable: 2, failed: 3 })).toBe(
      "1 skipped (not an image, or over 15MB), 2 couldn't be opened (HEIC isn't supported on this browser) and 3 failed to upload.",
    );
  });

  it('capitalises the sentence whichever cause comes first', () => {
    expect(describeUploadOutcome({ skipped: 0, unreadable: 0, failed: 1 })!.startsWith('1 failed')).toBeTrue();
    expect(describeUploadOutcome({ skipped: 4, unreadable: 0, failed: 0 })!.startsWith('4 skipped')).toBeTrue();
  });
});
