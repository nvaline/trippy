/**
 * Turns a failed auth call into something a user can act on, falling back to
 * the caller's own message when there's nothing specific to say — the same
 * philosophy as describeWriteError: map only what changes the user's next
 * step, never guess.
 *
 * auth-js attaches a stable `code` to AuthApiError; the HTTP status alone is
 * not enough (400 covers wrong password, weak password, and malformed email
 * alike). 429 is special-cased by status as well as code because the
 * shared-sender rate limit historically surfaced with no code at all.
 */

const BY_CODE: Record<string, string> = {
  invalid_credentials: 'Email or password is incorrect.',
  email_not_confirmed: 'Confirm your email first — check your inbox for the link.',
  email_exists: 'An account with this email already exists. Sign in instead.',
  user_already_exists: 'An account with this email already exists. Sign in instead.',
  weak_password: 'That password is too weak — use at least 8 characters.',
  same_password: 'Your new password must be different from the current one.',
  signup_disabled: 'Sign-ups are currently closed.',
  // Supabase's "Secure password change" setting refuses updateUser({password})
  // unless the session is recent. The in-app current-password field usually
  // gets there first; this is what the user sees when it doesn't (F-131).
  reauthentication_needed: 'For your security, sign in again before changing your password.',
  over_request_rate_limit: 'Too many attempts — wait a few minutes and try again.',
  over_email_send_rate_limit: 'Too many attempts — wait a few minutes and try again.',
};

function field(error: unknown, key: string): unknown {
  return typeof error === 'object' && error !== null && key in error
    ? (error as Record<string, unknown>)[key]
    : null;
}

export function describeAuthError(error: unknown, fallback: string): string {
  const code = field(error, 'code');
  if (typeof code === 'string' && Object.hasOwn(BY_CODE, code)) {
    return BY_CODE[code];
  }

  if (field(error, 'status') === 429) {
    return BY_CODE['over_request_rate_limit'];
  }

  return fallback;
}
