import { NavigationError } from '@angular/router';
import { describeError } from './error-reporter';

/**
 * Recovery from the failure mode a deploy hands to everyone already using the
 * app (F-181).
 *
 * All 19 routes are `loadComponent`, so every navigation fetches a
 * content-hashed chunk on demand. Netlify deploys are atomic: the moment a new
 * one publishes, the previous deploy's `chunk-FM3HJAJR.js` stops existing.
 * A tab opened before the deploy still holds the old `main-*.js`, still asks
 * for the old chunk names, and now gets a 404 — `public/_redirects` used to
 * answer those with the app shell, which `nosniff` then made the browser
 * refuse, and the trailing-splat fix turned into an honest 404 instead. Either
 * way the dynamic import rejects.
 *
 * What the user sees without this file is the part that makes it a HIGH: the
 * router rejects the navigation, `urlUpdateStrategy` is the default
 * `'deferred'` so the address bar never moves, and the page they are on stays
 * exactly as it was. They click a link and *nothing happens*. Clicking it
 * again does the same thing, because the missing chunk is still missing. The
 * trigger is routine operation, not an incident — `main` took fifteen merges
 * on launch day.
 *
 * The fix is a full page load of the URL they asked for, which fetches a fresh
 * `index.html` naming the chunks that do exist. It is deliberately narrow:
 * only a stale-chunk error qualifies, because reloading on *any* navigation
 * error would turn an ordinary bug in a resolver into a reload loop.
 */

/** sessionStorage key holding the last recovery reload, per tab. */
export const RELOAD_MARKER_KEY = 'trippy:stale-chunk-reload';

/**
 * How recently a recovery reload disqualifies another one.
 *
 * The guard exists for the case the reload cannot fix: a deploy that genuinely
 * lacks the chunk, where the fresh `index.html` asks for something equally
 * absent. Without a cooldown that is an infinite reload loop the user cannot
 * read their way out of or click Back through — strictly worse than the silent
 * failure this file is here to remove. Ten seconds is far longer than a reload
 * and far shorter than the gap between two deploys.
 */
export const RELOAD_COOLDOWN_MS = 10_000;

/**
 * The message a failed dynamic import produces, per engine. There is no error
 * type or code to key on — only prose, and each engine writes its own:
 *
 *   Chrome/Edge  "Failed to fetch dynamically imported module: <url>"
 *   Firefox      "error loading dynamically imported module"
 *   Safari       "Importing a module script failed."
 *
 * The MIME line is kept even though the live origin now 404s these correctly:
 * it is what a host serving the SPA shell in place of a missing chunk produces
 * under `nosniff`, which is exactly what this origin did until `1fa18be`, and
 * is still what a branch deploy or a future host could do.
 */
const STALE_CHUNK_PATTERNS = [
  /failed to fetch dynamically imported module/i,
  /error loading dynamically imported module/i,
  /importing a module script failed/i,
  /expected a javascript(-or-webassembly)? module script/i,
];

/**
 * The browser surface this needs, named so a spec can hand it doubles.
 * `location.assign` and a real `sessionStorage` are both untestable in place.
 */
export interface StaleChunkEnvironment {
  readonly online: boolean;
  readonly storage: Pick<Storage, 'getItem' | 'setItem'> | null;
  readonly now: () => number;
  readonly assign: (url: string) => void;
}

export function browserEnvironment(): StaleChunkEnvironment {
  return {
    online: navigator.onLine,
    // Private-mode Safari has thrown on the mere *access* historically, so the
    // read is guarded rather than assumed. A tab with no sessionStorage loses
    // the loop guard, which is the one thing that must not be optional — so it
    // loses the reload too, and falls back to the pre-fix behaviour.
    storage: readSessionStorage(),
    now: () => Date.now(),
    assign: (url) => location.assign(url),
  };
}

function readSessionStorage(): Pick<Storage, 'getItem' | 'setItem'> | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/** Does this error mean "the chunk this build asked for is gone"? */
export function isStaleChunkError(error: unknown): boolean {
  const { message } = describeError(error);
  return STALE_CHUNK_PATTERNS.some((pattern) => pattern.test(message));
}

/**
 * A rooted, same-origin path, or null.
 *
 * `NavigationError.url` comes from the `UrlSerializer` and so is always a path
 * already — this is defence in depth against it ever becoming somewhere else,
 * since the value's next stop is `location.assign`. Unlike `safeReturnUrl`
 * there is no substitute destination to fall back to: sending the user to
 * `/dashboard` because their URL looked odd would be its own bug, so anything
 * suspect declines to reload at all.
 */
export function samePathOrigin(url: string): string | null {
  if (!url.startsWith('/') || url.startsWith('//') || url.includes('\\') || /[\t\r\n]/.test(url)) {
    return null;
  }
  try {
    const resolved = new URL(url, window.location.origin);
    return resolved.origin === window.location.origin ? url : null;
  } catch {
    return null;
  }
}

/**
 * Reload into `url` if this error was a stale chunk and a reload can help.
 *
 * Returns whether it reloaded, which is what the spec asserts on and what the
 * caller uses to decide whether the error still needs reporting.
 *
 * Nothing is reported before the reload on purpose. `ErrorReporter` writes
 * fire-and-forget with no flush, and a document being replaced kills the
 * request mid-flight — so a report here would be a comforting fiction rather
 * than a signal. The unrecovered cases fall through to the router's rethrow,
 * which `provideBrowserGlobalErrorListeners` turns into a real report.
 */
export function recoverFromStaleChunk(
  error: unknown,
  url: string,
  env: StaleChunkEnvironment = browserEnvironment(),
): boolean {
  if (!isStaleChunkError(error)) {
    return false;
  }

  // Offline produces a byte-identical error, and reloading offline trades a
  // broken navigation for the browser's offline page — losing the routes the
  // user still has loaded. Their connection coming back fixes this without us.
  if (!env.online) {
    return false;
  }

  const storage = env.storage;
  if (!storage) {
    return false;
  }

  const target = samePathOrigin(url);
  if (target === null) {
    return false;
  }

  const previous = Number(storage.getItem(RELOAD_MARKER_KEY));
  if (Number.isFinite(previous) && previous > 0 && env.now() - previous < RELOAD_COOLDOWN_MS) {
    return false;
  }

  try {
    storage.setItem(RELOAD_MARKER_KEY, String(env.now()));
  } catch {
    // A storage that reads but refuses to write cannot hold the loop guard,
    // and the guard is the precondition for reloading at all.
    return false;
  }

  env.assign(target);
  return true;
}

/** The `withNavigationErrorHandler` callback itself. */
export function staleChunkNavigationErrorHandler(event: NavigationError): void {
  recoverFromStaleChunk(event.error, event.url);
}
