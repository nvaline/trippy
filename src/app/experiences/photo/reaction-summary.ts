import { REACTION_EMOJI, ReactionEmoji, isReactionEmoji } from '../../core/db-enums';

/** One row of `reactions`, as the photo page selects it. */
export interface ReactionRow {
  emoji: string;
  user_id: string;
}

/** What the picker renders for one emoji. */
export interface ReactionTally {
  emoji: ReactionEmoji;
  count: number;
  /** Whether the signed-in user is one of the reactors — drives the highlight. */
  mine: boolean;
}

/**
 * Folds raw reaction rows into one tally per emoji, in palette order.
 *
 * Always returns all six, including zero-count ones: the picker is also the
 * only affordance for adding a reaction, so an emoji nobody has used yet still
 * has to be clickable. A "hide at zero" version would make the first reaction
 * on any photo impossible to place.
 *
 * Rows whose emoji is not in the palette are ignored rather than dropped in as
 * a seventh button. The check constraint should make those impossible, but a
 * migration that adds a value ships before every client that knows about it,
 * and an unrenderable row should degrade quietly (the db-enums convention).
 */
export function summarizeReactions(rows: readonly ReactionRow[], myUserId: string | null): ReactionTally[] {
  const counts = new Map<ReactionEmoji, { count: number; mine: boolean }>(
    REACTION_EMOJI.map((emoji) => [emoji, { count: 0, mine: false }]),
  );

  for (const row of rows) {
    if (!isReactionEmoji(row.emoji)) {
      continue;
    }
    const tally = counts.get(row.emoji)!;
    tally.count++;
    if (myUserId !== null && row.user_id === myUserId) {
      tally.mine = true;
    }
  }

  return REACTION_EMOJI.map((emoji) => ({ emoji, ...counts.get(emoji)! }));
}

/** Total across the palette — used for the "no reactions yet" wording. */
export function totalReactions(tallies: readonly ReactionTally[]): number {
  return tallies.reduce((sum, tally) => sum + tally.count, 0);
}
