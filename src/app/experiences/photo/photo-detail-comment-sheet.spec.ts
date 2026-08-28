import {
  PhotoHarness,
  clickByLabel,
  commentRow,
  mediaRow,
  renderPhotoDetail,
} from '../../../testing/photo-detail-harness';

/**
 * The comment sheet's two detents (design 1i).
 *
 * The sheet is deliberately **not** an `appModal`: that directive marks its
 * host `role="dialog" aria-modal="true"`, which on a surface that is visible
 * the whole time would tell a screen reader the rest of the page is inert.
 * It therefore has no guard script watching it, and these are the only
 * assertions holding its keyboard and focus behaviour.
 *
 * The gesture is a threshold rather than a 1:1 drag, modelled on the tab-scrub
 * the experience redesign deleted: it commits only past a distance, only on
 * the dominant axis, and it swallows the click the browser delivers afterwards.
 */
describe('photo detail — the comment sheet', () => {
  let harness: PhotoHarness;

  const three = [
    commentRow('c1', 'First thing'),
    commentRow('c2', 'Second thing'),
    commentRow('c3', 'Newest thing'),
  ];

  const sheetHeader = () => harness.host.querySelector('button[aria-label="Comments"]') as HTMLButtonElement;
  const sheet = () => sheetHeader().parentElement as HTMLElement;

  function pointer(type: string, x: number, y: number): PointerEvent {
    return new PointerEvent(type, { pointerId: 1, isPrimary: true, button: 0, clientX: x, clientY: y, bubbles: true });
  }

  async function swipe(dx: number, dy: number): Promise<void> {
    const header = sheetHeader();
    header.dispatchEvent(pointer('pointerdown', 100, 400));
    header.dispatchEvent(pointer('pointermove', 100 + dx, 400 + dy));
    header.dispatchEvent(pointer('pointerup', 100 + dx, 400 + dy));
    await harness.settle();
  }

  it('peeks with the count and the newest comment', async () => {
    harness = await renderPhotoDetail({ media: [mediaRow('photo-1')], comments: three });

    expect(harness.host.textContent).toContain('3 comments');
    expect(harness.host.textContent).toContain('swipe up to read all');
    // Comments arrive oldest-first, so the newest is the last one.
    expect(harness.host.textContent).toContain('Newest thing');
    expect(harness.host.textContent).not.toContain('First thing');
  });

  it('invites the first comment when there are none', async () => {
    harness = await renderPhotoDetail({ media: [mediaRow('photo-1')] });

    expect(harness.host.textContent).toContain('No comments yet — say something');
  });

  it('counts after the block filter, never the raw rows', async () => {
    harness = await renderPhotoDetail({
      media: [mediaRow('photo-1')],
      comments: [...three, commentRow('c4', 'Hidden', { author_id: 'blocked-user' })],
      blockedIds: new Set(['blocked-user']),
    });

    expect(harness.host.textContent).toContain('3 comments');
    expect(harness.host.textContent).not.toContain('Hidden');
  });

  it('expands on a tap and shows the whole thread, oldest first', async () => {
    harness = await renderPhotoDetail({ media: [mediaRow('photo-1')], comments: three });

    sheetHeader().click();
    await harness.settle();

    expect(sheetHeader().getAttribute('aria-expanded')).toBe('true');
    const text = harness.host.textContent ?? '';
    expect(text).toContain('First thing');
    expect(text.indexOf('First thing')).toBeLessThan(text.indexOf('Newest thing'));
  });

  it('expands on a swipe up and collapses on a swipe down', async () => {
    harness = await renderPhotoDetail({ media: [mediaRow('photo-1')], comments: three });

    await swipe(0, -60);
    expect(sheetHeader().getAttribute('aria-expanded')).toBe('true');

    await swipe(0, 60);
    expect(sheetHeader().getAttribute('aria-expanded')).toBe('false');
  });

  it('ignores a mostly-horizontal drag across the handle', async () => {
    harness = await renderPhotoDetail({ media: [mediaRow('photo-1')], comments: three });

    // A finger reaching for the pager must not open the thread.
    await swipe(80, -12);

    expect(sheetHeader().getAttribute('aria-expanded')).toBe('false');
  });

  it('ignores a nudge below the threshold', async () => {
    harness = await renderPhotoDetail({ media: [mediaRow('photo-1')], comments: three });

    await swipe(0, -8);

    expect(sheetHeader().getAttribute('aria-expanded')).toBe('false');
  });

  it('does not let the click after a committed swipe undo it', async () => {
    harness = await renderPhotoDetail({ media: [mediaRow('photo-1')], comments: three });

    const header = sheetHeader();
    header.dispatchEvent(pointer('pointerdown', 100, 400));
    header.dispatchEvent(pointer('pointermove', 100, 340));
    header.dispatchEvent(pointer('pointerup', 100, 340));
    // The browser still delivers a click to the element the gesture began on.
    header.click();
    await harness.settle();

    expect(sheetHeader().getAttribute('aria-expanded')).toBe('true');
  });

  it('stops the pager taking swipes while expanded', async () => {
    // Sharper since the pager went vertical: the sheet and the pager now want
    // the same gesture, so an expanded sheet that left the track scrollable
    // would page the photo out from under the thread being read.
    harness = await renderPhotoDetail({ media: [mediaRow('photo-1'), mediaRow('photo-2')], comments: three });

    sheetHeader().click();
    await harness.settle();

    const track = harness.host.querySelector('.snap-y')!;
    expect(track.classList).toContain('overflow-y-hidden');
    // And the photo above becomes the way back down.
    expect(harness.host.querySelector('button[aria-label="Collapse comments"]')).not.toBeNull();
  });

  it('collapses from the photo area and from Escape', async () => {
    harness = await renderPhotoDetail({ media: [mediaRow('photo-1')], comments: three });

    sheetHeader().click();
    await harness.settle();
    clickByLabel(harness.host, 'Collapse comments');
    await harness.settle();
    expect(sheetHeader().getAttribute('aria-expanded')).toBe('false');

    sheetHeader().click();
    await harness.settle();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await harness.settle();
    expect(sheetHeader().getAttribute('aria-expanded')).toBe('false');
  });

  it('expands when the composer takes focus', async () => {
    harness = await renderPhotoDetail({ media: [mediaRow('photo-1')], comments: three });

    const composer = harness.host.querySelector('input[name="draft"]')!;
    composer.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    await harness.settle();

    // Typing into a field with the thread hidden behind it would be worse than
    // useless — you cannot see what you are replying to.
    expect(sheetHeader().getAttribute('aria-expanded')).toBe('true');
  });

  it('renders a deleted comment as a tombstone, not a gap', async () => {
    harness = await renderPhotoDetail({
      media: [mediaRow('photo-1')],
      comments: [commentRow('c1', null, { deleted_at: '2026-08-15T13:00:00Z' })],
    });

    sheetHeader().click();
    await harness.settle();

    expect(harness.host.textContent).toContain('Comment deleted');
  });

  it('moves between the two detents rather than resizing', async () => {
    harness = await renderPhotoDetail({ media: [mediaRow('photo-1')], comments: three });

    // The sheet is one fixed-height panel that slides; a height animation
    // would reflow the thread on every frame.
    expect(sheet().classList).toContain('translate-y-[calc(70vh-6rem)]');

    sheetHeader().click();
    await harness.settle();

    expect(sheet().classList).toContain('translate-y-0');
  });
});
