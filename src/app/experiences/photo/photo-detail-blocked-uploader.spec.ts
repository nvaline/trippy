import { PhotoHarness, mediaRow, renderPhotoDetail } from '../../../testing/photo-detail-harness';

/**
 * A photo whose uploader you have blocked (AS-10).
 *
 * This branch had **no test at all** before the 1i redesign, and it is a
 * privacy boundary rather than a nicety: the timeline hides a blocked member's
 * tiles, so this page is the hole that filter would otherwise have — reachable
 * by any direct URL, a chat link, or browser history.
 *
 * What makes it worth pinning now is that the redesign reordered this file.
 * The dead end must stay ABOVE the viewer branch: a viewer that rendered
 * *alongside* the dead end would show the photo it exists to withhold, and
 * every other test in the suite would stay green.
 */
describe('photo detail — a photo from someone you have blocked', () => {
  let harness: PhotoHarness;

  async function render(blocked: boolean): Promise<void> {
    harness = await renderPhotoDetail({
      media: [mediaRow('photo-1', { uploaded_by: 'blocked-user', caption: 'A secret' })],
      blockedIds: blocked ? new Set(['blocked-user']) : new Set(),
    });
  }

  it('shows the dead end instead of the photo', async () => {
    await render(true);

    expect(harness.host.textContent).toContain("From someone you've blocked");
  });

  it('renders no media at all', async () => {
    await render(true);

    // The leak this guards is not a missing message — it is a photo rendered
    // underneath one.
    expect(harness.host.querySelector('img')).toBeNull();
    expect(harness.host.querySelector('video')).toBeNull();
  });

  it('renders nothing of the caption, the thread or the composer', async () => {
    await render(true);

    expect(harness.host.textContent).not.toContain('A secret');
    expect(harness.host.querySelector('input[name="draft"]')).toBeNull();
  });

  it('offers the way back', async () => {
    await render(true);

    const back = Array.from(harness.host.querySelectorAll('a')).find(
      (link) => link.textContent?.trim() === 'Back to timeline',
    );
    expect(back).toBeDefined();
  });

  it('wins over a photo that loaded perfectly well', async () => {
    // The photo row is present and signable in this fixture — the dead end is
    // not a fallback for a failed load, it is a refusal.
    await render(true);

    expect(harness.host.textContent).not.toContain('A secret');
    expect(harness.host.textContent).toContain("From someone you've blocked");
  });

  it('reveals the photo the moment they are unblocked', async () => {
    await render(true);
    expect(harness.host.querySelector('img')).toBeNull();

    harness.blockedIds.set(new Set());
    await harness.settle();

    // Pins that the filter is a computed over the live block set, not a
    // decision frozen at load.
    expect(harness.host.querySelector('img')).not.toBeNull();
    expect(harness.host.textContent).toContain('A secret');
  });
});
