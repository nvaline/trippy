import {
  isStaleChunkError,
  recoverFromStaleDeploy,
  type RecoveryEnvironment,
} from './stale-deploy-recovery';

/**
 * F-181, client half. A Netlify deploy deletes the previous deploy's
 * content-hashed chunks, so an already-open tab's next lazy route asks for a
 * filename that is gone. `public/_redirects` now makes that a 404 rather than
 * the app shell at 200, so the dynamic import rejects cleanly — and nothing
 * was listening, so the navigation still died silently.
 *
 * The messages in the first block are what the browsers actually emit for that
 * failure; they are the only signal available, since a failed dynamic import
 * arrives as a bare `TypeError` with no status and no code. The Firefox MIME
 * wording is kept because branch previews and any future misconfiguration can
 * still produce an HTML body where a module was expected.
 */
describe('stale deploy recovery (F-181)', () => {
  describe('isStaleChunkError', () => {
    const STALE = [
      // Chrome/Edge.
      new TypeError('Failed to fetch dynamically imported module: https://itrippy.net/chunk-FM3HJAJR.js'),
      // Safari.
      new TypeError('Importing a module script failed.'),
      // Firefox, which is specifically what nosniff on an HTML body produces.
      new TypeError(
        'Loading module from "https://itrippy.net/main-6V42CWBM.js" was blocked because of a disallowed MIME type ("text/html"): expected a JavaScript-or-Wasm module script',
      ),
      new Error('ChunkLoadError: Loading chunk 5 failed.'),
    ];

    for (const error of STALE) {
      it(`recognises: ${error.message.slice(0, 48)}…`, () => {
        expect(isStaleChunkError(error)).toBe(true);
      });
    }

    it('does not claim ordinary application errors', () => {
      // The guard that keeps this from turning every bug into a page reload.
      expect(isStaleChunkError(new TypeError("Cannot read properties of null (reading 'id')"))).toBe(
        false,
      );
      expect(isStaleChunkError(new Error('Not a member of this experience'))).toBe(false);
      expect(isStaleChunkError(null)).toBe(false);
      expect(isStaleChunkError(undefined)).toBe(false);
    });
  });

  describe('recoverFromStaleDeploy', () => {
    let navigated: string[];
    let store: Record<string, string>;
    let clock: number;
    let env: RecoveryEnvironment;

    const STALE_ERROR = new TypeError('Failed to fetch dynamically imported module: /chunk-X.js');

    beforeEach(() => {
      navigated = [];
      store = {};
      clock = 1_000_000;
      env = {
        storage: {
          getItem: (key) => store[key] ?? null,
          setItem: (key, value) => {
            store[key] = value;
          },
        },
        navigate: (url) => navigated.push(url),
        now: () => clock,
      };
    });

    it('re-enters the app at the URL the user was trying to reach', () => {
      // Not the current URL: Angular defers the address-bar update, so the old
      // URL is still showing and a plain reload would discard the click.
      expect(recoverFromStaleDeploy(STALE_ERROR, '/experiences/abc/timeline', env)).toBe(true);
      expect(navigated).toEqual(['/experiences/abc/timeline']);
    });

    it('leaves ordinary navigation errors alone', () => {
      expect(recoverFromStaleDeploy(new Error('resolver blew up'), '/dashboard', env)).toBe(false);
      expect(navigated).toEqual([]);
    });

    it('recovers only once, so a broken deploy cannot cause a reload loop', () => {
      expect(recoverFromStaleDeploy(STALE_ERROR, '/dashboard', env)).toBe(true);
      // Same URL, still failing after the reload — the new deploy is genuinely
      // broken. Recovering again would spin the browser forever and bury the
      // real error, so the second attempt must decline and let it be reported.
      expect(recoverFromStaleDeploy(STALE_ERROR, '/dashboard', env)).toBe(false);
      expect(navigated).toEqual(['/dashboard']);
    });

    it('still recovers a different route after an earlier attempt', () => {
      recoverFromStaleDeploy(STALE_ERROR, '/dashboard', env);
      expect(recoverFromStaleDeploy(STALE_ERROR, '/profile', env)).toBe(true);
      expect(navigated).toEqual(['/dashboard', '/profile']);
    });

    it('recovers the same route again once the attempt has aged out', () => {
      recoverFromStaleDeploy(STALE_ERROR, '/dashboard', env);
      clock += 30_001;
      expect(recoverFromStaleDeploy(STALE_ERROR, '/dashboard', env)).toBe(true);
      expect(navigated).toEqual(['/dashboard', '/dashboard']);
    });

    it('recovers even when sessionStorage throws', () => {
      // Safari private mode and quota exhaustion both throw here. Losing the
      // loop guard is worse than a dead navigation, but only slightly — and
      // only when the new deploy is broken too.
      env.storage = {
        getItem: () => {
          throw new Error('SecurityError');
        },
        setItem: () => {
          throw new Error('QuotaExceededError');
        },
      };
      expect(recoverFromStaleDeploy(STALE_ERROR, '/dashboard', env)).toBe(true);
      expect(navigated).toEqual(['/dashboard']);
    });

    it('ignores a corrupted guard record rather than refusing to recover', () => {
      store['trippy:stale-deploy-recovery'] = 'not json';
      expect(recoverFromStaleDeploy(STALE_ERROR, '/dashboard', env)).toBe(true);
    });
  });
});
