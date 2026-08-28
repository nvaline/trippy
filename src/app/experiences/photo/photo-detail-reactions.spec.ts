import { REACTION_EMOJI } from '../../core/db-enums';
import { PhotoHarness, clickByLabel, mediaRow, renderPhotoDetail } from '../../../testing/photo-detail-harness';

/**
 * The reactions row and its picker (design 1i).
 *
 * **This file is where F-141's reversal is written down.** That finding made
 * all six emoji render as chips, including ones nobody had used, so the count
 * was never the reason a chip existed. That was right for a row boxed under a
 * photo; floating six permanent chips *over* the photo is clutter, so the row
 * now shows only what has been used and a "+" opens the rest. If someone
 * later restores the six, these are the specs that should stop them and make
 * them state a reason.
 *
 * The toggle stays a read-back rather than an optimistic update — the handoff
 * described it as "optimistic, exactly as today", but the code was never
 * optimistic, and "as today" is the operative half.
 */
describe('photo detail — reactions', () => {
  let harness: PhotoHarness;

  function chipLabels(): string[] {
    return Array.from(harness.host.querySelectorAll('button[aria-pressed]')).map(
      (button) => button.getAttribute('aria-label') ?? '',
    );
  }

  it('shows a chip only for an emoji someone has used', async () => {
    harness = await renderPhotoDetail({
      media: [mediaRow('photo-1')],
      reactions: [
        { emoji: '👍', user_id: 'someone' },
        { emoji: '👍', user_id: 'other' },
        { emoji: '❤️', user_id: 'someone' },
      ],
    });

    const labels = chipLabels();
    expect(labels.length).toBe(2);
    expect(labels[0]).toContain('👍');
    expect(labels[1]).toContain('❤️');
    // The four nobody used are absent — this is the F-141 reversal.
    for (const emoji of ['😂', '😮', '😢', '🎉']) {
      expect(labels.some((label) => label.includes(emoji)))
        .withContext(`${emoji} should be behind the picker, not on the photo`)
        .toBeFalse();
    }
  });

  it('keeps a chip the user reacted to even at a count of one', async () => {
    harness = await renderPhotoDetail({
      media: [mediaRow('photo-1')],
      reactions: [{ emoji: '🎉', user_id: 'me' }],
    });

    expect(chipLabels().some((label) => label.includes('🎉'))).toBeTrue();
  });

  it('shows no chips at all before anyone reacts', async () => {
    harness = await renderPhotoDetail({ media: [mediaRow('photo-1')] });

    expect(chipLabels().length).toBe(0);
    expect(harness.host.querySelector('button[aria-label="Add a reaction"]')).not.toBeNull();
  });

  it('offers all six behind the plus', async () => {
    harness = await renderPhotoDetail({ media: [mediaRow('photo-1')] });

    clickByLabel(harness.host, 'Add a reaction');
    await harness.settle();

    const dialog = harness.host.querySelector('[role="dialog"]')!;
    const offered = Array.from(dialog.querySelectorAll('button')).map((b) => b.getAttribute('aria-label'));
    // Compared against the exported palette, never a retyped list: the ❤️ is
    // U+2764 U+FE0F and the database's check constraint rejects the bare form.
    expect(offered).toEqual([...REACTION_EMOJI]);
  });

  it('picking an unused emoji records it and re-reads', async () => {
    harness = await renderPhotoDetail({ media: [mediaRow('photo-1')] });

    clickByLabel(harness.host, 'Add a reaction');
    await harness.settle();
    clickByLabel(harness.host, '😂');
    await harness.settle();

    const inserts = harness.writes.filter((write) => write.table === 'reactions' && write.op === 'insert');
    expect(inserts.length).toBe(1);
    expect(inserts[0].payload).toEqual(jasmine.objectContaining({ emoji: '😂', media_id: 'photo-1' }));
    // Read back rather than patched in place — the behaviour this screen has
    // always had, kept deliberately.
    expect(harness.reads.some((read) => read.table === 'reactions')).toBeTrue();
  });

  it('closes the picker once a choice is made', async () => {
    harness = await renderPhotoDetail({ media: [mediaRow('photo-1')] });

    clickByLabel(harness.host, 'Add a reaction');
    await harness.settle();
    clickByLabel(harness.host, '😂');
    await harness.settle();

    expect(harness.host.querySelector('[role="dialog"]')).toBeNull();
  });

  it('names its emoji and count to a screen reader', async () => {
    harness = await renderPhotoDetail({
      media: [mediaRow('photo-1')],
      reactions: [{ emoji: '👍', user_id: 'me' }],
    });

    const chip = harness.host.querySelector('button[aria-pressed]')!;
    expect(chip.getAttribute('aria-label')).toBe('👍, 1 reaction');
    expect(chip.getAttribute('aria-pressed')).toBe('true');
    // The glyph itself is hidden, or a reader announces it twice.
    expect(chip.querySelector('[aria-hidden="true"]')).not.toBeNull();
  });

  it('pluralises the count', async () => {
    harness = await renderPhotoDetail({
      media: [mediaRow('photo-1')],
      reactions: [
        { emoji: '👍', user_id: 'me' },
        { emoji: '👍', user_id: 'other' },
      ],
    });

    expect(harness.host.querySelector('button[aria-pressed]')!.getAttribute('aria-label')).toBe(
      '👍, 2 reactions',
    );
  });
});
