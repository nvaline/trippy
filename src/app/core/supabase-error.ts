/** Postgres check_violation. */
const CHECK_VIOLATION = '23514';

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
  if (errorCode(error) !== CHECK_VIOLATION) {
    return fallback;
  }

  const constraint = CONSTRAINT_NAME.exec(errorMessage(error))?.[1];
  return constraint?.endsWith('_length')
    ? "That's too long — please shorten it and try again."
    : fallback;
}
