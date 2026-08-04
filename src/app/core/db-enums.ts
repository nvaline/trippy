import type { SplitMethod } from '../experiences/expense-math';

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
