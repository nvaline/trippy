import { NavigationError } from '@angular/router';
import {
  RELOAD_COOLDOWN_MS,
  RELOAD_MARKER_KEY,
  StaleChunkEnvironment,
  isStaleChunkError,
  recoverFromStaleChunk,
  samePathOrigin,
  staleChunkNavigationErrorHandler,
} from './stale-chunk-recovery';

/**
 * F-181. The failure this covers cannot be reproduced in a unit test — it
 * needs two deploys and a tab that spans them — so what is asserted here is
 * the decision the handler makes about an error it is handed, and in
 * particular every case where it declines to reload. The declines are the
 * risky half: a reload loop is worse than the silent navigation it replaces.
 */
describe('stale chunk recovery (F-181)', () => {
  const CHROME = 'Failed to fetch dynamically imported module: https://itrippy.net/chunk-FM3HJAJR.js';

  /** A tab that has never recovered, is online, and can hold the marker. */
  function environment(overrides: Partial<StaleChunkEnvironment> = {}) {
    const stored = new Map<string, string>();
    const assign = jasmine.createSpy('assign');
    const env: StaleChunkEnvironment = {
      online: true,
      storage: {
        getItem: (key) => stored.get(key) ?? null,
        setItem: (key, value) => void stored.set(key, value),
      },
      now: () => 1_000_000,
      assign,
      ...overrides,
    };
    return { env, assign, stored };
  }

  describe('isStaleChunkError', () => {
    // One message per engine, because there is no error type to key on and
    // missing one means that engine's users keep the silent failure.
    it('recognises the message each engine writes for a failed import', () => {
      expect(isStaleChunkError(new Error(CHROME))).toBeTrue();
      expect(isStaleChunkError(new Error('error loading dynamically imported module'))).toBeTrue();
      expect(isStaleChunkError(new Error('Importing a module script failed.'))).toBeTrue();
    });

    it('recognises the MIME refusal a host serving the shell produces under nosniff', () => {
      const error = new Error(
        'Failed to load module script: Expected a JavaScript-or-WebAssembly module script but the ' +
          'server responded with a MIME type of "text/html".',
      );
      expect(isStaleChunkError(error)).toBeTrue();
    });

    it('leaves ordinary navigation errors alone', () => {
      expect(isStaleChunkError(new Error('Experience not found'))).toBeFalse();
      expect(isStaleChunkError({ message: 'JWT expired' })).toBeFalse();
      expect(isStaleChunkError(undefined)).toBeFalse();
    });
  });

  describe('samePathOrigin', () => {
    it('accepts the rooted paths the UrlSerializer produces', () => {
      expect(samePathOrigin('/dashboard')).toBe('/dashboard');
      expect(samePathOrigin('/experiences/abc/photos?tab=1')).toBe('/experiences/abc/photos?tab=1');
    });

    // Same shapes safeReturnUrl refuses, for the same reason: the value's next
    // stop is location.assign.
    it('refuses anything that could leave the origin', () => {
      expect(samePathOrigin('//attacker.example')).toBeNull();
      expect(samePathOrigin('https://attacker.example/x')).toBeNull();
      expect(samePathOrigin('/\\attacker.example')).toBeNull();
      expect(samePathOrigin('/\t/attacker.example')).toBeNull();
      expect(samePathOrigin('dashboard')).toBeNull();
    });
  });

  describe('recoverFromStaleChunk', () => {
    it('reloads into the URL the user asked for, not the one they are on', () => {
      const { env, assign } = environment();
      expect(recoverFromStaleChunk(new Error(CHROME), '/dashboard', env)).toBeTrue();
      expect(assign).toHaveBeenCalledOnceWith('/dashboard');
    });

    it('records the reload so the next one can be refused', () => {
      const { env, stored } = environment();
      recoverFromStaleChunk(new Error(CHROME), '/dashboard', env);
      expect(stored.get(RELOAD_MARKER_KEY)).toBe('1000000');
    });

    it('does not reload for an error that a reload cannot fix', () => {
      const { env, assign } = environment();
      expect(recoverFromStaleChunk(new Error('Experience not found'), '/dashboard', env)).toBeFalse();
      expect(assign).not.toHaveBeenCalled();
    });

    // The whole point of the marker: a deploy that genuinely lacks the chunk
    // would otherwise reload forever, and the user cannot read or click their
    // way out of that.
    it('refuses a second reload inside the cooldown', () => {
      const { env, assign } = environment();
      recoverFromStaleChunk(new Error(CHROME), '/dashboard', env);
      assign.calls.reset();

      const soon = { ...env, now: () => 1_000_000 + RELOAD_COOLDOWN_MS - 1 };
      expect(recoverFromStaleChunk(new Error(CHROME), '/dashboard', soon)).toBeFalse();
      expect(assign).not.toHaveBeenCalled();
    });

    it('allows one again once the cooldown has passed', () => {
      const { env, assign } = environment();
      recoverFromStaleChunk(new Error(CHROME), '/dashboard', env);
      assign.calls.reset();

      const later = { ...env, now: () => 1_000_000 + RELOAD_COOLDOWN_MS };
      expect(recoverFromStaleChunk(new Error(CHROME), '/profile', later)).toBeTrue();
      expect(assign).toHaveBeenCalledOnceWith('/profile');
    });

    // Offline throws the same message. Reloading would swap a broken
    // navigation for the browser's offline page and lose the loaded routes.
    it('stays put when the tab is offline', () => {
      const { env, assign } = environment({ online: false });
      expect(recoverFromStaleChunk(new Error(CHROME), '/dashboard', env)).toBeFalse();
      expect(assign).not.toHaveBeenCalled();
    });

    it('stays put when there is no sessionStorage to hold the loop guard', () => {
      const { env, assign } = environment({ storage: null });
      expect(recoverFromStaleChunk(new Error(CHROME), '/dashboard', env)).toBeFalse();
      expect(assign).not.toHaveBeenCalled();
    });

    it('stays put when sessionStorage reads but refuses to write', () => {
      const { env, assign } = environment({
        storage: {
          getItem: () => null,
          setItem: () => {
            throw new DOMException('QuotaExceededError');
          },
        },
      });
      expect(recoverFromStaleChunk(new Error(CHROME), '/dashboard', env)).toBeFalse();
      expect(assign).not.toHaveBeenCalled();
    });

    it('stays put rather than reloading somewhere off-origin', () => {
      const { env, assign } = environment();
      expect(recoverFromStaleChunk(new Error(CHROME), '//attacker.example', env)).toBeFalse();
      expect(assign).not.toHaveBeenCalled();
    });

    it('ignores a marker left behind as junk', () => {
      const { env, assign } = environment();
      env.storage!.setItem(RELOAD_MARKER_KEY, 'not a timestamp');
      expect(recoverFromStaleChunk(new Error(CHROME), '/dashboard', env)).toBeTrue();
      expect(assign).toHaveBeenCalledOnceWith('/dashboard');
    });
  });

  describe('staleChunkNavigationErrorHandler', () => {
    // Returning a RedirectCommand would make the router redirect instead of
    // rethrowing; returning nothing keeps every unrecovered error on its
    // existing path to AppErrorHandler (F-180).
    it('returns nothing, so the router still rethrows what it could not fix', () => {
      const event = new NavigationError(1, '/dashboard', new Error('Experience not found'));
      expect(staleChunkNavigationErrorHandler(event)).toBeUndefined();
    });
  });
});
