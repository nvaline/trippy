import type { SplitMethod } from '../experiences/expenses/expense-math';
import type { MemberRole } from '../dashboard/experience';
import { SHOPPING_UNITS, type ShoppingUnit } from '../experiences/shopping/shopping-quantity';

/**
 * Narrowing for columns the database constrains but does not type.
 *
 * This schema uses `text` plus a `check (x in (…))` rather than Postgres enum
 * types, so the generated database types report every one of them as `string`.
 * Before the client was typed, each store silently asserted its own narrower
 * union through an `as unknown as` cast and nothing checked the claim (F-152).
 *
 * These functions are where that claim is actually made, once per column,
 * visibly. Each falls back to the column's own default rather than throwing:
 * an older client meeting a value a newer migration added should degrade to
 * something renderable, not break the page it appears on.
 *
 * If a check constraint here ever gains a value, this file is the thing that
 * needs updating — and `check (…)` in `schema.sql` is where to look.
 */

/** `expenses.split_method` — check (even, amount, percentage), default 'even'. */
export function toSplitMethod(value: string): SplitMethod {
  return value === 'amount' || value === 'percentage' || value === 'even' ? value : 'even';
}

/**
 * `itinerary_item_attendees.status` — check (pending, accepted), default
 * 'accepted'. `friendships.status` shares the vocabulary but defaults to
 * 'pending', so it is not the same function.
 */
export function toAttendeeStatus(value: string): 'pending' | 'accepted' {
  return value === 'pending' ? 'pending' : 'accepted';
}

/**
 * `reactions.emoji` — check (👍 ❤️ 😂 😮 😢 🎉), no default (F-141).
 *
 * The one column here whose *order* is meaningful: this array is also the order
 * the picker renders, so it is the list, not a set.
 *
 * '❤️' is U+2764 followed by U+FE0F. '❤' alone is a different string and the
 * check constraint rejects it, which is why these are written once here rather
 * than retyped at each call site — and why the reaction probe inserts every one
 * of them against the live constraint.
 */
export const REACTION_EMOJI = ['👍', '❤️', '😂', '😮', '😢', '🎉'] as const;

export type ReactionEmoji = (typeof REACTION_EMOJI)[number];

/** Whether a stored value is still one the client knows how to render. */
export function isReactionEmoji(value: string): value is ReactionEmoji {
  return (REACTION_EMOJI as readonly string[]).includes(value);
}

/**
 * `experience_members.role` — check (owner, admin, member), default 'member'.
 *
 * Falls back to 'member', the column's own default and the least-privileged
 * value: a role this client does not recognise must not be read as ownership.
 */
export function toMemberRole(value: string): MemberRole {
  return value === 'owner' || value === 'admin' ? value : 'member';
}

/**
 * `media.media_type` — check (photo, video), **no default**, not null.
 *
 * Falls back to 'photo', which is the safe direction rather than an arbitrary
 * one: a photo renders in an `<img>`, and an unknown value rendered as video
 * would put an unplayable source in a `<video>` and show a dead player. The
 * wrong guess costs a broken thumbnail; the other wrong guess costs a control
 * surface that does nothing.
 */
export function toMediaType(value: string): 'photo' | 'video' {
  return value === 'video' ? 'video' : 'photo';
}

/**
 * `shopping_items.unit` — check (lb oz kg g · gal qt l ml · pack box bag can
 * bottle bunch dozen), **no default**, and nullable: no unit means a bare
 * count ("12× eggs"), which is a legal state rather than a missing one. So
 * this is the one narrowing here that returns null instead of a default —
 * there is no default, and inventing one would put a unit on an item nobody
 * measured.
 *
 * **This narrows for the `<select>`, not for display**, and the distinction
 * is the point. A unit an older bundle does not recognise must still RENDER
 * verbatim — `formatQuantity` does that — because turning "2 lb chicken" into
 * "2× chicken" does not degrade the meaning, it changes it. Only the editor's
 * option list needs a value it can actually offer, so only the editor calls
 * this; the store keeps the database's string as it came.
 *
 * The vocabulary itself lives with the formatter in `shopping-quantity.ts`,
 * the way `SplitMethod` lives with the money it describes.
 */
export function toShoppingUnit(value: string | null): ShoppingUnit | null {
  if (!value) {
    return null;
  }
  return SHOPPING_UNITS.some((unit) => unit.value === value) ? value : null;
}
