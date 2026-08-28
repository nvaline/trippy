import { REACTION_EMOJI, isReactionEmoji } from '../../core/db-enums';
import { summarizeReactions, totalReactions } from './reaction-summary';

describe('reaction summary', () => {
  it('returns every palette emoji even when nothing has been reacted', () => {
    // The picker is also the only way to *add* a reaction, so hiding zeroes
    // would make the first reaction on a photo impossible to place.
    const tallies = summarizeReactions([], 'me');

    expect(tallies.length).toBe(REACTION_EMOJI.length);
    expect(tallies.every((t) => t.count === 0 && !t.mine)).toBeTrue();
  });

  it('keeps palette order, so the buttons never reshuffle as counts change', () => {
    const tallies = summarizeReactions([{ emoji: '🎉', user_id: 'a' }], 'me');

    expect(tallies.map((t) => t.emoji)).toEqual([...REACTION_EMOJI]);
  });

  it('counts multiple people reacting with the same emoji', () => {
    const tallies = summarizeReactions(
      [
        { emoji: '👍', user_id: 'a' },
        { emoji: '👍', user_id: 'b' },
        { emoji: '👍', user_id: 'c' },
      ],
      'me',
    );

    expect(tallies.find((t) => t.emoji === '👍')).toEqual({ emoji: '👍', count: 3, mine: false });
  });

  it('marks mine only for the signed-in user', () => {
    const rows = [
      { emoji: '❤️', user_id: 'me' },
      { emoji: '😂', user_id: 'someone-else' },
    ];

    const tallies = summarizeReactions(rows, 'me');

    expect(tallies.find((t) => t.emoji === '❤️')).toEqual({ emoji: '❤️', count: 1, mine: true });
    expect(tallies.find((t) => t.emoji === '😂')).toEqual({ emoji: '😂', count: 1, mine: false });
  });

  it('counts one person reacting with several different emoji', () => {
    // The unique constraint is (media_id, user_id, emoji), so this is allowed.
    const tallies = summarizeReactions(
      [
        { emoji: '👍', user_id: 'me' },
        { emoji: '🎉', user_id: 'me' },
      ],
      'me',
    );

    expect(tallies.filter((t) => t.mine).map((t) => t.emoji)).toEqual(['👍', '🎉']);
  });

  it('marks nothing as mine when signed out', () => {
    const tallies = summarizeReactions([{ emoji: '👍', user_id: 'a' }], null);

    expect(tallies.some((t) => t.mine)).toBeFalse();
    expect(totalReactions(tallies)).toBe(1);
  });

  it('ignores an emoji outside the palette rather than rendering a seventh button', () => {
    // A migration adding a value ships before every client that knows it.
    const tallies = summarizeReactions(
      [
        { emoji: '🦄', user_id: 'a' },
        { emoji: '👍', user_id: 'b' },
      ],
      'me',
    );

    expect(tallies.length).toBe(REACTION_EMOJI.length);
    expect(totalReactions(tallies)).toBe(1);
  });

  it('does not confuse the heart with its unqualified form', () => {
    // '❤' (U+2764) is a different string from '❤️' (U+2764 U+FE0F), and the
    // check constraint only accepts the latter.
    expect(isReactionEmoji('❤️')).toBeTrue();
    expect(isReactionEmoji('❤')).toBeFalse();

    expect(totalReactions(summarizeReactions([{ emoji: '❤', user_id: 'a' }], 'me'))).toBe(0);
  });

  it('totals across the palette', () => {
    const tallies = summarizeReactions(
      [
        { emoji: '👍', user_id: 'a' },
        { emoji: '👍', user_id: 'b' },
        { emoji: '😢', user_id: 'c' },
      ],
      'me',
    );

    expect(totalReactions(tallies)).toBe(3);
  });
});
