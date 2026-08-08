/** Postgres check_violation. */
const CHECK_VIOLATION = '23514';

/** PostgREST's code for an expired or missing JWT, served with HTTP 401. */
const JWT_EXPIRED = 'PGRST301';

/**
 * The SQLSTATEs that mean the row you were writing against is no longer there.
 *
 * `23503` foreign_key_violation — a child row pointing at a parent that has
 * been deleted (a comment on a deleted photo). `42501` insufficient_privilege —
 * RLS refused, which after an experience is deleted is *every* policy on the
 * page, because the membership rows went with it.
 *
 * Unlike a check violation these are keyed on the code alone, and that is safe
 * here: both mean "retrying will not help" whatever the specific object was,
 * which is the only claim the message makes.
 */
const MISSING_ROW_CODES = new Set(['23503', '42501']);

function errorStatus(error: unknown): number | null {
  if (typeof error === 'object' && error !== null && 'status' in error) {
    const status = (error as { status: unknown }).status;
    return typeof status === 'number' ? status : null;
  }
  return null;
}

/**
 * Matches the constraint name Postgres quotes in a check-violation message, as
 * Supabase passes it straight through:
 *
 *   new row for relation "profiles" violates check constraint "profiles_venmo_handle_length"
 */
const CONSTRAINT_NAME = /violates check constraint "([^"]+)"/;

function errorCode(error: unknown): string | null {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code: unknown }).code;
    return typeof code === 'string' ? code : null;
  }
  return null;
}

function errorMessage(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'message' in error) {
    const message = (error as { message: unknown }).message;
    return typeof message === 'string' ? message : '';
  }
  return '';
}

/**
 * Whether a failed write hit a row that no longer exists.
 *
 * Exported because callers do more than print a message about it: a surface
 * that can tell "gone" from "broken" should stop rendering the thing rather
 * than sit there offering buttons for it (F-115).
 */
export function isMissingRowError(error: unknown): boolean {
  const code = errorCode(error);
  return code !== null && MISSING_ROW_CODES.has(code);
}

/**
 * Turns a failed write into something a user can act on, falling back to the
 * caller's own message when there's nothing specific to say.
 *
 * Only length violations are special-cased, and only by *constraint name*. The
 * bare code isn't enough: 23514 is check-violation in general, and this schema
 * has several checks that have nothing to do with length — end_time > start_time
 * on itinerary items, amount > 0 on expenses, the theme_preference enum, the
 * friendship self-request guard. Keying off the code alone would answer all of
 * them with a confidently wrong "that's too long".
 *
 * Exists because the length constraints and the inputs' maxlength attributes are
 * two copies of the same numbers, and one copy was already missed once — leaving
 * users with "Try again" for a failure that retrying cannot fix. This is the
 * backstop for the next time they drift.
 */
export function describeWriteError(error: unknown, fallback: string): string {
  // A dead session, reported by PostgREST. The fetch wrapper in
  // SupabaseService normally gets here first and redirects to /login, so this
  // is a backstop for anything that slips past it — and for the moment
  // between the 401 arriving and the redirect landing, when a store may still
  // render its own message. "Try again" is the one thing that cannot work
  // (F-122).
  if (errorCode(error) === JWT_EXPIRED || errorStatus(error) === 401) {
    return 'Your session expired — sign in again.';
  }

  // Same reasoning as the line above, for the other permanent failure: the
  // caller's fallback almost always ends in "Try again", and against a deleted
  // row retrying is the one thing that cannot work. F-115 measured a member
  // left pressing send into a deleted experience, told each time that the
  // problem was transient. The page falls into its own terminal state a moment
  // later (see SupabaseService.rowGoneAt); this is what the user reads in the
  // meantime, so it must not send them back to the button.
  if (isMissingRowError(error)) {
    return 'That’s no longer available — it may have been deleted, or you no longer have access.';
  }

  if (errorCode(error) !== CHECK_VIOLATION) {
    return fallback;
  }

  const constraint = CONSTRAINT_NAME.exec(errorMessage(error))?.[1];
  return constraint?.endsWith('_length')
    ? "That's too long — please shorten it and try again."
    : fallback;
}
