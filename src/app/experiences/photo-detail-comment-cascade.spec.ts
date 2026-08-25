import { PhotoHarness, commentRow, mediaRow, renderPhotoDetail } from '../../testing/photo-detail-harness';

/**
 * A comment accepted with a 201 and then cascaded away (F-288).
 *
 * `comments.media_id` is ON DELETE CASCADE, so the two orderings differ
 * entirely and only one was ever handled:
 *
 * - **delete-wins** — the photo is already gone, the insert fails `23503`, and
 *   `describeWriteError` explains it while the draft is restored. That half was
 *   always fine.
 * - **insert-wins** — the insert is ACCEPTED, the delete then commits, and the
 *   cascade takes the row. Executed by the collab lane: `photo delete -> ok`,
 *   `comment write -> ok`, `DB: 0 comment row(s) survive`.
 *
 * The second announced nothing. `postComment` returned true, the composer
 * cleared, the draft was discarded, the reloaded thread came back empty, and the
 * photo stayed on screen because its signed URL is good for an hour. The person
 * who typed it had no way to know.
 *
 * The window is not a millisecond one: it is every comment written between this
 * page loading and the owner's delete committing.
 *
 * ## What these assert, and what they deliberately do not
 *
 * Once the re-read confirms the photo is gone, `photo()` is null and the whole
 * viewer unmounts — composer included. So the restored draft and the
 * comment-specific message are **not observable here**, and asserting them
 * would mean asserting against a state the database cannot produce. Both are
 * still set: they are the fallback for a comment that vanishes while the photo
 * survives, which the cascade cannot cause but a future path might.
 *
 * What IS observable is the thing that matters — the page stops rendering a
 * photo that no longer exists, and says so definitely rather than hedging.
 */
describe('a comment whose photo is deleted underneath it', () => {
  let harness: PhotoHarness;

  const composer = () => harness.host.querySelector<HTMLInputElement>('input[name="draft"]');

  async function type(text: string): Promise<void> {
    const input = composer()!;
    input.value = text;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await harness.settle();
  }

  async function submit(): Promise<void> {
    harness.host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true }));
    await harness.settle();
  }

  it('posts normally when the photo is still there', async () => {
    // The control. A check that refused everything would satisfy every
    // assertion below just as happily.
    harness = await renderPhotoDetail({
      media: [mediaRow('photo-1')],
      comments: [commentRow('c1', 'nice one')],
    });

    await type('mine too');
    await submit();

    expect(harness.writes.some((w) => w.table === 'comments' && w.op === 'insert')).toBeTrue();
    expect(composer()!.value).toBe('');
    expect(harness.host.textContent).not.toContain('This photo was deleted');
  });

  it('stops rendering a photo that no longer exists', async () => {
    // The defect in one line: before this, the page did not change state at
    // all. The signed URL is good for an hour, so the image kept rendering over
    // a row that had been deleted, with the comment silently gone.
    harness = await renderPhotoDetail({
      media: [mediaRow('photo-1')],
      comments: [commentRow('c1', 'nice one')],
      photoDeletedDuringComment: true,
    });

    await type('mine too');
    await submit();

    expect(harness.host.textContent).toContain('This photo was deleted');
  });

  it('says it definitely, not hedged', async () => {
    // The distinction the component already draws (F-115): "may have been
    // deleted" is right for a cold load or a stale link, and reads as a second
    // malfunction to someone who was looking at the thing a moment ago. A
    // re-read confirmed this one, so it gets the definite copy.
    harness = await renderPhotoDetail({
      media: [mediaRow('photo-1')],
      photoDeletedDuringComment: true,
    });

    await type('mine too');
    await submit();

    expect(harness.host.textContent).toContain('while you were looking at it');
    expect(harness.host.textContent).not.toContain('Photo not found');
    expect(harness.host.textContent).not.toContain('may have been deleted');
  });

  it('reached that state through an ACCEPTED insert, not a refused one', async () => {
    // Without this the suite would pass just as happily against the delete-wins
    // ordering, which was never broken. The insert has to have been accepted
    // for this to be the finding's case at all.
    harness = await renderPhotoDetail({
      media: [mediaRow('photo-1')],
      photoDeletedDuringComment: true,
    });

    await type('mine too');
    await submit();

    expect(harness.writes.some((w) => w.table === 'comments' && w.op === 'insert')).toBeTrue();
  });

  it('does not mistake a normal post for a vanished one', async () => {
    // The check reads the reloaded thread for the id the insert returned, so a
    // thread that legitimately contains other people's comments must not look
    // like a cascade.
    harness = await renderPhotoDetail({
      media: [mediaRow('photo-1')],
      comments: [commentRow('c1', 'first'), commentRow('c2', 'second')],
    });

    await type('third');
    await submit();

    expect(harness.host.textContent).not.toContain('This photo was deleted');
    expect(composer()!.value).toBe('');
  });
});
