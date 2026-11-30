import { MIN_PASSWORD_LENGTH } from './password-policy';
import { DEMO_READ_ONLY_CODE, DEMO_REFUSAL } from './demo-requests';
import { SIGNUPS_CLOSED_MESSAGE } from './signup-availability';

/**
 * Turns a failed auth call into something a user can act on, falling back to
 * the caller's own message when there's nothing specific to say — the same
 * philosophy as describeWriteError: map only what changes the user's next
 * step, never guess.
 *
 * auth-js attaches a stable `code` to AuthApiError; the HTTP status alone is
 * not enough (400 covers wrong password, weak password, and malformed email
 * alike). Two shapes carry no `code` at all and are handled before the lookup:
 * `AuthSessionMissingError`, which every long-open tab eventually hits, and
 * `weak_password`, whose real content is a `reasons` array rather than its code.
 */

const BY_CODE: Record<string, string> = {
  invalid_credentials: 'Email or password is incorrect.',
  email_not_confirmed: 'Confirm your email first — check your inbox for the link.',
  email_exists: 'An account with this email already exists. Sign in instead.',
  user_already_exists: 'An account with this email already exists. Sign in instead.',
  weak_password: `That password is too weak — use at least ${MIN_PASSWORD_LENGTH} characters.`,
  same_password: 'Your new password must be different from the current one.',
  // Portfolio mode: reached only when the settings read failed open and the
  // form was shown anyway — so it says what the closed screen would have.
  signup_disabled: SIGNUPS_CLOSED_MESSAGE,
  // The mail provider hard-rejected the address. On /forgot-password this is
  // deliberately never shown — surfacing it there is an enumeration oracle,
  // because GoTrue only attempts delivery for addresses that exist (F-133).
  // It remains mapped for signup, where the address is the user's own input.
  email_address_invalid: 'That email address was rejected by our mail provider.',
  over_request_rate_limit: 'Too many attempts — wait a few minutes and try again.',
  over_email_send_rate_limit: 'Too many attempts — wait a few minutes and try again.',
  // An emailed link's token_hash, exchanged at /auth/confirm: GoTrue answers
  // 403 otp_expired for both an expired hash and one already used, and the
  // user's next step is the same either way — get a fresh link.
  otp_expired: 'This link has expired or was already used.',
  // Demo mode: the interceptor refuses `PUT /auth/v1/user` (password, email)
  // with this code, and auth-js hands it back as `code`.
  [DEMO_READ_ONLY_CODE]: DEMO_REFUSAL,
  // Supabase's "Secure password change" setting refuses updateUser({password})
  // unless the session is recent. The in-app current-password field usually
  // gets there first; this is what the user sees when it doesn't (F-131).
  reauthentication_needed: 'For your security, sign in again before changing your password.',
};

/**
 * GoTrue reports *why* a password was rejected in a `reasons` array, and the
 * set grows with configuration: `length` today, plus `characters` and `pwned`
 * once required characters or leaked-password protection are enabled — both
 * named as production-hardening items in the auth roadmap.
 *
 * Only `length` has been observed here. The others are mapped from Supabase's
 * documented values, and anything unrecognised falls through to a generic
 * sentence — a vaguer message is the worst case, which is why guessing is
 * acceptable here and was not for the recovery gate (F-136).
 */
const BY_WEAK_PASSWORD_REASON: Record<string, string> = {
  length: `That password is too weak — use at least ${MIN_PASSWORD_LENGTH} characters.`,
  characters: 'That password needs a wider mix of characters — try adding numbers or symbols.',
  pwned: 'That password has appeared in a data breach. Choose a different one.',
  // Not a GoTrue reason — ours, from the local common-password list. Worded
  // apart from `pwned` on purpose: a pattern match is not evidence of a
  // breach, and saying otherwise is a claim the user cannot check.
  common: 'That password is too common. Choose something harder to guess.',
};

const WEAK_PASSWORD_FALLBACK = 'That password was rejected. Try a longer, less common one.';

function field(error: unknown, key: string): unknown {
  return typeof error === 'object' && error !== null && key in error
    ? (error as Record<string, unknown>)[key]
    : null;
}

export function describeAuthError(error: unknown, fallback: string): string {
  // Carries no `code`, and it is the shape every tab left open long enough
  // eventually hits. The caller's fallback is invariably "Try again", which is
  // the one piece of advice that cannot work here (F-136).
  if (field(error, 'name') === 'AuthSessionMissingError') {
    return 'Your session expired — sign in again.';
  }

  const reasons = field(error, 'reasons');
  if (Array.isArray(reasons) && reasons.length > 0) {
    const known = reasons.filter((reason): reason is string => typeof reason === 'string');
    // One recognised reason gets its specific sentence; several at once, or
    // none recognised, get the generic one rather than an arbitrary pick.
    const mapped = known
      .filter((reason) => Object.hasOwn(BY_WEAK_PASSWORD_REASON, reason))
      .map((reason) => BY_WEAK_PASSWORD_REASON[reason]);
    return mapped.length === 1 ? mapped[0] : WEAK_PASSWORD_FALLBACK;
  }

  const code = field(error, 'code');
  if (typeof code === 'string' && Object.hasOwn(BY_CODE, code)) {
    return BY_CODE[code];
  }

  if (field(error, 'status') === 429) {
    return BY_CODE['over_request_rate_limit'];
  }

  return fallback;
}
