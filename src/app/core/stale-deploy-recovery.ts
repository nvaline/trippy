/**
 * F-181, client half. Every top-level route is `loadComponent`, and Netlify
 * deploys are atomic: the moment a new deploy goes live, the previous deploy's
 * content-hashed chunks stop existing. A tab that was already open still holds
 * the old `index.html`, so its next navigation asks for a chunk filename that
 * is gone.
 *
 * `public/_redirects` already fixed the hosting half — those requests now 404
 * instead of being answered with the app shell at status 200 — so the dynamic
 * import rejects with a legible error rather than a MIME refusal. But nothing
 * was listening: the router rejected the navigation, and with Angular's default
 * deferred URL updates the address bar never moved. The user clicked a link and
 * *nothing happened*, silently, until they reloaded by hand. Making the failure
 * legible and reacting to it are two different changes; this is the second.
 *
 * The trigger is routine operation, not an incident: `main` took fifteen merges
 * on launch day.
 *
 * The fix is to notice that specific failure and re-enter the app at the URL
 * the user was trying to reach, which fetches the current `index.html` and with
 * it the new chunk names. Navigating (rather than reloading) matters: the old
 * URL is still in the address bar, so a plain `location.reload()` would drop
 * the user back where they started and lose the click.
 */

/**
 * Does this navigation failure look like a chunk that no longer exists?
 *
 * The message is the only signal available — browsers surface a failed dynamic
 * import as a plain `TypeError`, with no error code and no status — so this
 * matches the wording each engine uses. Deliberately narrow: anything that
 * isn't recognisably a module-load failure must fall through to the error
 * handler rather than trigger a navigation.
 */
export function isStaleChunkError(error: unknown): boolean {
  const message =
    error instanceof Error ? `${error.name}: ${error.message}` : String(error ?? '');

  return (
    // Chrome/Edge, and Vite's own wording.
    message.includes('Failed to fetch dynamically imported module') ||
    message.includes('error loading dynamically imported module') ||
    // Safari.
    message.includes('Importing a module script failed') ||
    // Firefox — what `nosniff` on an HTML response produces specifically.
    message.includes('expected a JavaScript-or-Wasm module script') ||
    // Webpack-era name, still thrown by some tooling paths.
    message.includes('ChunkLoadError')
  );
}

/**
 * How long a recovery attempt is remembered. Long enough to cover a reload plus
 * the failed navigation that follows it; short enough that a user who hits a
 * genuinely different stale chunk an hour later still gets recovered.
 */
const ATTEMPT_TTL_MS = 30_000;

const ATTEMPT_KEY = 'trippy:stale-deploy-recovery';

/** Injected so the unit tests can drive this without a real browser. */
export interface RecoveryEnvironment {
  storage: Pick<Storage, 'getItem' | 'setItem'>;
  navigate: (url: string) => void;
  now: () => number;
}

/**
 * Recover from a stale-deploy navigation failure, once.
 *
 * Returns whether recovery was attempted; `false` means the caller should treat
 * the error as unhandled and report it. The once-only guard is the important
 * part: if the *new* deploy is genuinely broken, re-navigating would spin the
 * browser in a reload loop and bury the real error. One attempt per URL per
 * {@link ATTEMPT_TTL_MS} converts an infinite loop into a single retry.
 */
export function recoverFromStaleDeploy(
  error: unknown,
  targetUrl: string,
  env: RecoveryEnvironment,
): boolean {
  if (!isStaleChunkError(error)) return false;

  if (alreadyAttempted(targetUrl, env)) return false;

  try {
    env.storage.setItem(ATTEMPT_KEY, JSON.stringify({ url: targetUrl, at: env.now() }));
  } catch {
    // Storage can throw (Safari private mode, quota). Recovering without the
    // guard is still better than a dead navigation — the loop risk only
    // materialises if the new deploy is also broken.
  }

  env.navigate(targetUrl);
  return true;
}

function alreadyAttempted(targetUrl: string, env: RecoveryEnvironment): boolean {
  let raw: string | null;
  try {
    raw = env.storage.getItem(ATTEMPT_KEY);
  } catch {
    return false;
  }
  if (!raw) return false;

  try {
    const previous = JSON.parse(raw) as { url?: unknown; at?: unknown };
    if (previous.url !== targetUrl) return false;
    if (typeof previous.at !== 'number') return false;
    return env.now() - previous.at < ATTEMPT_TTL_MS;
  } catch {
    return false;
  }
}

/** The real browser environment, used by the router provider. */
export function browserRecoveryEnvironment(): RecoveryEnvironment {
  return {
    storage: sessionStorage,
    // `assign`, not `reload`: the address bar still holds the *old* URL because
    // Angular updates it only after a successful navigation, so reloading would
    // silently discard the click that failed.
    navigate: (url) => location.assign(url),
    now: () => Date.now(),
  };
}
