const DEFAULT_RETURN_URL = '/dashboard';

/**
 * Characters browsers strip from a URL *before* parsing it.
 *
 * This is the case a leading-slash check alone misses: "/\t/attacker.example"
 * starts with a single slash and passes, then becomes "//attacker.example" once
 * the tab is removed — protocol-relative, pointing at another host.
 */
const STRIPPED_BY_BROWSERS = /[\t\r\n]/;

/**
 * Narrows an untrusted `returnUrl` to a rooted, same-origin path.
 *
 * The value arrives from the query string, so it is attacker-controlled: anyone
 * can send a victim a link to /login?returnUrl=<anything>. It ends up in
 * `emailRedirectTo`, which is where a confirmation or recovery link — and with
 * it the victim's auth token — is delivered. A value that escapes the origin is
 * account takeover, from a link whose visible domain is correct.
 *
 * Rejected shapes, each of which changes the host once parsed:
 *   "@attacker.example"    -> origin + value reads as userinfo@host
 *   "//attacker.example"   -> protocol-relative
 *   "/\\attacker.example"  -> backslashes normalise to slashes
 *   "/<tab>/attacker..."   -> see STRIPPED_BY_BROWSERS
 *   "https://attacker..."  -> absolute
 *
 * Anything suspect falls back to /dashboard rather than throwing: this runs on
 * a sign-in attempt the user initiated, and refusing to sign them in because
 * someone else crafted their link would be the wrong trade.
 */
export function safeReturnUrl(raw: string | null | undefined): string {
  if (!raw || STRIPPED_BY_BROWSERS.test(raw) || raw.includes('\\')) {
    return DEFAULT_RETURN_URL;
  }

  // A single leading slash. Rooted paths only, never protocol-relative.
  if (!raw.startsWith('/') || raw.startsWith('//')) {
    return DEFAULT_RETURN_URL;
  }

  try {
    // Resolve with the same parser the browser will use, rather than trusting
    // the checks above to have anticipated every quirk.
    const base = window.location.origin;
    const resolved = new URL(raw, base);
    if (resolved.origin !== base) {
      return DEFAULT_RETURN_URL;
    }
    // Deliberately no fragment: this value becomes `emailRedirectTo`, and the
    // fragment is where Supabase delivers the callback. A returnUrl that
    // brings its own `#` gets GoTrue's params merged into it, and auth-js
    // refuses any callback whose fragment carries `error_description` (F-119).
    return `${resolved.pathname}${resolved.search}`;
  } catch {
    return DEFAULT_RETURN_URL;
  }
}
