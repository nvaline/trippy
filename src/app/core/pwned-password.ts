/**
 * Rejects passwords that already appear in a breach corpus (F-139).
 *
 * ## Why this is ours rather than Supabase's
 *
 * Supabase ships exactly this, wired into signup and password change at the API
 * level — and it is **Pro-plan only**. This project is on the free tier, so the
 * server accepts `Password123!` today; `audit/probes/suites/password-policy.mjs`
 * demonstrates that by execution rather than assertion.
 *
 * The mechanism is public, so the feature is not. Supabase's implementation is a
 * wrapper around HaveIBeenPwned's Pwned Passwords range API, which is free and
 * needs no key, and this is the same wrapper.
 *
 * ## The password never leaves
 *
 * k-anonymity: the SHA-1 is computed locally, only the **first five hex
 * characters** are sent, and HIBP answers with every suffix sharing that prefix
 * — several hundred of them. The match happens here. HIBP cannot tell which
 * candidate was being asked about, and cannot reconstruct the password from a
 * 20-bit prefix.
 *
 * `Add-Padding: true` asks HIBP to pad the response with synthetic entries, so
 * an observer watching only response *size* cannot infer how many real hits a
 * prefix had. Costs nothing and closes a side channel that would otherwise
 * survive the k-anonymity.
 *
 * ## Why SHA-1, which is broken
 *
 * Because HIBP's corpus is indexed by SHA-1 and this must match it. That is not
 * a security property here: the hash is a lookup key for a public dataset, never
 * a credential store. Supabase's own implementation does the same.
 *
 * ## It fails OPEN, deliberately
 *
 * If HIBP is unreachable, slow, or blocked by a network the user is behind, the
 * password is allowed. A probabilistic quality check must not become an
 * availability dependency for creating an account — the failure mode of failing
 * closed is "nobody can sign up because a third party is down", which is a worse
 * outcome than the one this defends against. The trade is stated here so it
 * reads as a decision rather than an oversight.
 */

/** How long to wait before giving up and letting the password through. */
const TIMEOUT_MS = 3000;

const RANGE_API = 'https://api.pwnedpasswords.com/range/';

/** Hex SHA-1, uppercase — the form HIBP indexes on. */
async function sha1Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
}

/**
 * How many times this password appears in the corpus — `0` when it does not,
 * and `null` when the question could not be answered.
 *
 * `null` and `0` are deliberately distinct. Callers must not treat "could not
 * check" as "safe" by accident; they should have to write the fail-open choice
 * down, which `assertPasswordNotBreached` does.
 */
export async function breachCount(password: string): Promise<number | null> {
  if (!password) {
    return null;
  }

  const hash = await sha1Hex(password);
  const prefix = hash.slice(0, 5);
  const suffix = hash.slice(5);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const response = await fetch(`${RANGE_API}${prefix}`, {
      headers: { 'Add-Padding': 'true' },
      signal: controller.signal,
    });
    if (!response.ok) {
      return null;
    }

    for (const line of (await response.text()).split('\n')) {
      const [candidate, count] = line.trim().split(':');
      if (candidate === suffix) {
        // Padding entries are real-looking lines with a count of 0, so a match
        // with no occurrences means "not breached", not "breached zero times".
        const occurrences = Number(count);
        return Number.isFinite(occurrences) && occurrences > 0 ? occurrences : 0;
      }
    }
    return 0;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The error thrown for a breached password.
 *
 * Shaped exactly like GoTrue's own refusal — `code: 'weak_password'` with a
 * `reasons` array — because `describeAuthError` already maps that shape to
 * "That password has appeared in a data breach. Choose a different one." The
 * copy, its specs, and every call site's error handling were written for a
 * server-side feature that was switched off; matching the shape means all of it
 * works unchanged, and means nothing has to be rewritten if this ever moves
 * back to the server.
 */
export class BreachedPasswordError extends Error {
  readonly code = 'weak_password';
  readonly reasons = ['pwned'];

  constructor(readonly occurrences: number) {
    super(`That password appears in ${occurrences} known breaches.`);
    this.name = 'BreachedPasswordError';
  }
}

/** Throws {@link BreachedPasswordError} if the password is known-breached. */
export async function assertPasswordNotBreached(password: string): Promise<void> {
  const count = await breachCount(password);
  // `null` — the check could not run — passes. See the fail-open note above.
  if (count !== null && count > 0) {
    throw new BreachedPasswordError(count);
  }
}
