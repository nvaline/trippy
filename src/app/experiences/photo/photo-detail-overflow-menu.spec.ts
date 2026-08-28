import { PhotoHarness, clickByLabel, mediaRow, renderPhotoDetail } from '../../../testing/photo-detail-harness';

/**
 * The viewer's overflow menu, and the one action that stayed outside it.
 *
 * Two of the things pinned here had **no coverage at all** beforehand:
 * Download — which signs its own URL with a content-disposition and clicks a
 * detached anchor — and the rule that a delete confirmation puts focus on
 * Cancel rather than on the destructive button (F-084/F-062). Both were easy
 * to lose while re-authoring the markup, and nothing would have gone red.
 */
describe('photo detail — the overflow menu', () => {
  let harness: PhotoHarness;

  const organiser = { id: 'boss', displayName: 'Boss', initials: 'BO', color: 'bg-rose-700', role: 'owner' as const };

  function menuLabels(): string[] {
    const dialog = harness.host.querySelector('[role="dialog"]');
    if (!dialog) {
      return [];
    }
    return Array.from(dialog.querySelectorAll('button')).map((b) => b.textContent?.trim() ?? '');
  }

  async function openMenu(): Promise<void> {
    clickByLabel(harness.host, 'More options');
    await harness.settle();
  }

  it('keeps Download in the top bar, one tap away', async () => {
    harness = await renderPhotoDetail({ media: [mediaRow('photo-1')] });

    // The handoff singles it out as a bar button rather than a menu row: it is
    // the action people take most and it needs no confirmation.
    expect(harness.host.querySelector('button[aria-label="Download"]')).not.toBeNull();
    expect(harness.host.querySelector('[role="dialog"]')).toBeNull();
  });

  it('downloads through a content-disposition URL it does not cache', async () => {
    harness = await renderPhotoDetail({ media: [mediaRow('photo-1')] });

    clickByLabel(harness.host, 'Download');
    await harness.settle();

    expect(harness.downloadCalls.length).toBe(1);
    expect(harness.downloadCalls[0].path).toBe('exp-1/photo-1.jpg');
    // Signed for download specifically — a cached view URL would open the
    // photo in a tab instead of saving it.
    expect(harness.downloadCalls[0].options).toEqual({ download: true });
  });

  it('holds the actions that used to be a row of buttons', async () => {
    // With a caption present the entry reads "Edit caption"; without one it
    // reads "Add a caption" — the same control, named for what it will do.
    harness = await renderPhotoDetail({ media: [mediaRow('photo-1', { caption: 'Sunset' })] });
    await openMenu();

    const labels = menuLabels();
    expect(labels).toContain('Set as cover');
    expect(labels).toContain('Edit caption');
    expect(labels).toContain('Report');
    expect(labels).toContain('Delete');
    // Download stayed outside; two entry points would be a choice nobody needs.
    expect(labels).not.toContain('Download');
  });

  it('offers an organiser Delete but not Edit caption', async () => {
    // The F-275 split: RLS pins a caption update to the uploader, so offering
    // an organiser the field would be a box that always errors.
    harness = await renderPhotoDetail({
      media: [mediaRow('photo-1', { uploaded_by: 'someone-else' })],
      userId: 'boss',
      createdBy: 'someone-else',
      members: [organiser, { ...organiser, id: 'someone-else', role: 'member' }],
    });
    await openMenu();

    const labels = menuLabels();
    expect(labels).toContain('Delete');
    expect(labels).not.toContain('Edit caption');
  });

  it('confirms a delete in two steps, with focus on Cancel', async () => {
    harness = await renderPhotoDetail({ media: [mediaRow('photo-1')] });
    await openMenu();

    clickByLabel(harness.host, 'Delete');
    await harness.settle();

    expect(menuLabels()).toContain('Confirm delete');
    // Enter-momentum must not be able to destroy the photo (F-084/F-062).
    expect((document.activeElement as HTMLElement)?.textContent?.trim()).toBe('Cancel');
  });

  it('hands off to the report sheet rather than stacking two dialogs', async () => {
    harness = await renderPhotoDetail({ media: [mediaRow('photo-1')] });
    await openMenu();

    clickByLabel(harness.host, 'Report');
    await harness.settle();

    expect(harness.host.querySelector('app-report-sheet')).not.toBeNull();
    expect(menuLabels()).not.toContain('Report');
  });

  it('closes from the backdrop', async () => {
    harness = await renderPhotoDetail({ media: [mediaRow('photo-1')] });
    await openMenu();

    clickByLabel(harness.host, 'Close');
    await harness.settle();

    expect(harness.host.querySelector('[role="dialog"]')).toBeNull();
  });

  it('closes on Escape', async () => {
    harness = await renderPhotoDetail({ media: [mediaRow('photo-1')] });
    await openMenu();

    const panel = harness.host.querySelector('[role="dialog"]') as HTMLElement;
    panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await harness.settle();

    expect(harness.host.querySelector('[role="dialog"]')).toBeNull();
  });

  it('opens the caption editor from the menu and focuses the field', async () => {
    harness = await renderPhotoDetail({ media: [mediaRow('photo-1')] });
    await openMenu();

    clickByLabel(harness.host, 'Add a caption');
    await harness.settle();

    const input = harness.host.querySelector('input[name="captionDraft"]');
    expect(input).not.toBeNull();
    // The menu's own focus restore must not win the race against this.
    expect(document.activeElement).toBe(input);
  });
});
