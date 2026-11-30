/**
 * Which requests the demo account may send.
 *
 * In demo mode `SupabaseService`'s fetch wrapper answers every request that is
 * not on this allow-list with a synthetic refusal, before anything leaves the
 * browser. That is a courtesy, not the boundary — the `deny_demo_writes`
 * trigger, the storage policies and the function guards refuse the same writes
 * server-side whatever this file says (`audit:e2e:demo` proves it without the
 * client). It exists so a visitor sees one sentence instead of a server error,
 * and so no request is spent on a refusal the app already knows the answer to.
 *
 * Reads are anything with a safe method. The complication is PostgREST RPCs:
 * every one is a POST, including the read-only ones the app needs to render,
 * so those are named here — and `scripts/demo-request-allowlist.test.mjs`
 * asserts that every name is a function granted to `authenticated` whose body
 * contains no insert/update/delete, so a write RPC can never slip on.
 */

/**
 * RPCs that only read — the ones the client calls (grep `rpc('` in src/app),
 * not the policy helpers it never invokes directly. Checked against
 * schema.sql by the guard.
 */
export const DEMO_READ_RPCS: ReadonlySet<string> = new Set([
  'is_demo_user',
  'payment_handles_for',
  'own_profile_names',
  'list_my_experience_invites',
  'search_users',
  'preview_experience_invite',
  'experience_storage_bytes',
]);

/**
 * True whether signups are open or closed. It used to end "create an account
 * to do this", which became a dead end the day signups closed (portfolio mode,
 * 2026-11-30) — and every write the visitor tries lands on this sentence. The
 * describers that return it are pure functions, so the account offer lives in
 * the demo banner instead, which reads the live signup setting.
 */
export const DEMO_REFUSAL = 'Demo is read-only — explore freely, but nothing here can be saved.';

/** The PostgREST error code the refusal carries, matched by the describers. */
export const DEMO_READ_ONLY_CODE = 'demo_read_only';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * True when the demo account must not send this request.
 *
 * Allowed: every safe method; the read RPCs above; minting signed URLs (a POST
 * that writes nothing); client error reports (anon may file them anyway); every
 * auth-js call except the two that change the account — `PUT /auth/v1/user`
 * (password, email, metadata) and MFA enrolment; and the demo-session function
 * itself. Everything else with a mutating method is refused: table writes,
 * write RPCs, storage uploads and deletes, and every other function — the paid
 * receipt scan included.
 */
export function isDemoBlockedRequest(url: string, method: string | undefined): boolean {
  const verb = (method ?? 'GET').toUpperCase();
  if (SAFE_METHODS.has(verb)) {
    return false;
  }

  let path: string;
  try {
    // A base only so a relative URL parses. Not an https host on purpose:
    // check:deploy reconciles every `https://host` in src/ against the CSP,
    // and a placeholder origin would read as a real one (F-086's guard).
    path = new URL(url, 'http://localhost').pathname;
  } catch {
    return true;
  }

  if (path.startsWith('/auth/v1/')) {
    if (path === '/auth/v1/user' && verb === 'PUT') {
      return true;
    }
    return path.startsWith('/auth/v1/factors');
  }

  const rpc = /^\/rest\/v1\/rpc\/([^/?]+)$/.exec(path);
  if (rpc) {
    return !DEMO_READ_RPCS.has(rpc[1]);
  }

  if (path === '/rest/v1/client_reports' && verb === 'POST') {
    return false;
  }

  if (path.startsWith('/storage/v1/object/sign/')) {
    return false;
  }

  if (path === '/functions/v1/demo-session') {
    return false;
  }

  return true;
}

/**
 * The refusal, shaped so every consumer already knows how to read it.
 *
 * 423 (Locked) and not 403/409: `SupabaseService` treats those two as "the row
 * you wrote against is gone" and asks pages to re-verify (F-115), which is not
 * what happened here. Not 401, which reads as a dead session. The body carries
 * the code under every key the three clients look for — PostgREST (`code`),
 * auth-js (`error_code`), storage-js (`error`) — and the sentence under both
 * `message` and `msg`.
 */
export function demoRefusalResponse(): Response {
  return new Response(
    JSON.stringify({
      code: DEMO_READ_ONLY_CODE,
      error_code: DEMO_READ_ONLY_CODE,
      error: DEMO_READ_ONLY_CODE,
      message: DEMO_REFUSAL,
      msg: DEMO_REFUSAL,
      details: null,
      hint: null,
    }),
    { status: 423, headers: { 'Content-Type': 'application/json' } },
  );
}
