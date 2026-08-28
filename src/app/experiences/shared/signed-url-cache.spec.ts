import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AuthService } from '../../core/auth.service';
import { SupabaseService } from '../../core/supabase.service';
import { SIGNED_URL_TTL_SECONDS, SignedUrlCache } from './signed-url-cache';

/**
 * The property under test is **URL stability**, not request count. Signing is
 * cheap; a re-signed URL being a different string is what bypassed the browser
 * cache and re-downloaded the whole timeline on every tab entry (F-165). So the
 * assertions are mostly "the same string came back", and the request counting is
 * how we know it came from the cache rather than a coincidentally equal re-sign.
 */
describe('SignedUrlCache', () => {
  /** Paths passed to each createSignedUrls call, in order. */
  let requests: string[][];
  /** Bumped per request so a re-sign of the same path yields a different URL — as the real API does. */
  let signingRound: number;
  /** Paths the stub should report as unsignable (null signedUrl, no batch error). */
  let unsignable: Set<string>;
  let failNextRequest: boolean;
  let userId: ReturnType<typeof signal<string | null>>;

  const TTL_MS = SIGNED_URL_TTL_SECONDS * 1000;
  const START = Date.parse('2026-08-04T09:00:00.000Z');

  function build(): SignedUrlCache {
    requests = [];
    signingRound = 0;
    unsignable = new Set();
    failNextRequest = false;
    userId = signal<string | null>('user-a');

    const client = {
      storage: {
        from: (bucket: string) => {
          expect(bucket).toBe('media');
          return {
            createSignedUrls: (paths: string[], ttl: number) => {
              expect(ttl).toBe(SIGNED_URL_TTL_SECONDS);
              requests.push([...paths]);
              if (failNextRequest) {
                return Promise.resolve({ data: null, error: { message: 'nope' } });
              }
              signingRound++;
              return Promise.resolve({
                data: paths.map((path) => ({
                  path,
                  signedUrl: unsignable.has(path) ? null : `https://cdn.test/${path}?token=r${signingRound}`,
                })),
                error: null,
              });
            },
          };
        },
      },
    };

    TestBed.configureTestingModule({
      providers: [
        SignedUrlCache,
        { provide: SupabaseService, useValue: { client } },
        { provide: AuthService, useValue: { userId } },
      ],
    });
    const cache = TestBed.inject(SignedUrlCache);
    TestBed.tick();
    return cache;
  }

  beforeEach(() => {
    jasmine.clock().install();
    jasmine.clock().mockDate(new Date(START));
  });

  afterEach(() => jasmine.clock().uninstall());

  /** Advances both the mocked wall clock and Date.now, which the cache reads. */
  function advance(ms: number): void {
    jasmine.clock().mockDate(new Date(Date.now() + ms));
  }

  it('signs on a miss and returns URLs in the order asked for', async () => {
    const cache = build();

    const urls = await cache.signAll(['b.jpg', 'a.jpg']);

    expect(urls).toEqual(['https://cdn.test/b.jpg?token=r1', 'https://cdn.test/a.jpg?token=r1']);
    expect(requests).toEqual([['b.jpg', 'a.jpg']]);
  });

  it('returns byte-identical URLs on a refresh inside the half-life — the whole point', async () => {
    const cache = build();
    const first = await cache.signAll(['a.jpg', 'b.jpg']);

    // A tab entry / visibilitychange refresh, well inside the half-life.
    advance(60_000);
    const second = await cache.signAll(['a.jpg', 'b.jpg']);

    expect(second).toEqual(first);
    expect(requests.length).toBe(1);
  });

  it('re-signs once a URL is past half its life', async () => {
    const cache = build();
    const first = await cache.signAll(['a.jpg']);

    advance(TTL_MS / 2);
    const second = await cache.signAll(['a.jpg']);

    expect(second).not.toEqual(first);
    expect(requests.length).toBe(2);
  });

  it('does not re-sign one millisecond early', async () => {
    const cache = build();
    await cache.signAll(['a.jpg']);

    advance(TTL_MS / 2 - 1);
    await cache.signAll(['a.jpg']);

    expect(requests.length).toBe(1);
  });

  it('asks only for the paths that are missing or stale', async () => {
    const cache = build();
    await cache.signAll(['a.jpg']);

    advance(60_000);
    const urls = await cache.signAll(['a.jpg', 'b.jpg']);

    expect(requests[1]).toEqual(['b.jpg']);
    expect(urls?.[0]).toBe('https://cdn.test/a.jpg?token=r1');
    expect(urls?.[1]).toBe('https://cdn.test/b.jpg?token=r2');
  });

  it('deduplicates a repeated path within one call', async () => {
    const cache = build();

    const urls = await cache.signAll(['a.jpg', 'a.jpg']);

    expect(requests).toEqual([['a.jpg']]);
    expect(urls).toEqual(['https://cdn.test/a.jpg?token=r1', 'https://cdn.test/a.jpg?token=r1']);
  });

  it('returns a null entry for one unsignable object rather than failing the batch', async () => {
    const cache = build();
    unsignable.add('gone.jpg');

    const urls = await cache.signAll(['a.jpg', 'gone.jpg']);

    expect(urls).toEqual(['https://cdn.test/a.jpg?token=r1', null]);
  });

  it('returns null when the signing request itself fails', async () => {
    const cache = build();
    failNextRequest = true;

    expect(await cache.signAll(['a.jpg'])).toBeNull();
  });

  it('signs nothing for an empty list', async () => {
    const cache = build();

    expect(await cache.signAll([])).toEqual([]);
    expect(requests).toEqual([]);
  });

  it('clears on a user change, so a signed URL never outlives its account', async () => {
    const cache = build();
    await cache.signAll(['a.jpg']);

    userId.set('user-b');
    TestBed.tick();
    const afterSwitch = await cache.signAll(['a.jpg']);

    expect(requests.length).toBe(2);
    expect(afterSwitch).toEqual(['https://cdn.test/a.jpg?token=r2']);
  });

  it('re-signs a forgotten path, so a deleted-then-recreated object cannot serve a stale URL', async () => {
    const cache = build();
    await cache.signAll(['a.jpg', 'b.jpg']);

    cache.forget(['a.jpg']);
    await cache.signAll(['a.jpg', 'b.jpg']);

    expect(requests[1]).toEqual(['a.jpg']);
  });

  it('sign() resolves a single path through the same cache', async () => {
    const cache = build();
    await cache.signAll(['a.jpg']);

    expect(await cache.sign('a.jpg')).toBe('https://cdn.test/a.jpg?token=r1');
    expect(requests.length).toBe(1);
  });

  it('sign() is null for an unsignable object', async () => {
    const cache = build();
    unsignable.add('gone.jpg');

    expect(await cache.sign('gone.jpg')).toBeNull();
  });

  /**
   * Repairing an expired URL (F-189).
   *
   * This is what lets the TTL be an hour instead of twelve: expiry stops
   * meaning "broken until a full reload". The one-attempt rule is the part
   * worth protecting — from the client, an EXPIRED url and a REVOKED one are
   * the same 400 on an `<img>`, and the revoked case must settle rather than
   * re-sign on every re-render for someone who is no longer a member.
   */
  describe('refresh', () => {
    it('re-signs the path and replaces what the cache hands out', async () => {
      const cache = build();
      const [before] = (await cache.signAll(['a.jpg']))!;

      const repaired = await cache.refresh('a.jpg');

      expect(repaired).not.toBe(before);
      expect((await cache.signAll(['a.jpg']))![0]).withContext('the new URL is what is cached now').toBe(repaired);
    });

    it('gives up after one failed attempt, rather than re-signing forever', async () => {
      const cache = build();
      await cache.signAll(['a.jpg']);
      unsignable.add('a.jpg');

      expect(await cache.refresh('a.jpg')).toBeNull();
      const requestsAfterFirst = requests.length;

      expect(await cache.refresh('a.jpg')).withContext('still null').toBeNull();
      expect(requests.length)
        .withContext('the second attempt never reached the network')
        .toBe(requestsAfterFirst);
    });

    it('a deliberate forget clears the give-up mark, so the path can be signed again', async () => {
      // The guard is for repair loops, not a permanent ban: an object that is
      // deleted and re-created should be signable.
      const cache = build();
      await cache.signAll(['a.jpg']);
      unsignable.add('a.jpg');
      await cache.refresh('a.jpg');

      unsignable.delete('a.jpg');
      cache.forget(['a.jpg']);

      expect(await cache.refresh('a.jpg')).not.toBeNull();
    });

    it('a user change clears the give-up marks too', async () => {
      const cache = build();
      await cache.signAll(['a.jpg']);
      unsignable.add('a.jpg');
      await cache.refresh('a.jpg');

      unsignable.delete('a.jpg');
      userId.set('user-b');
      // clearOnUserChange is an effect; without a tick it has not run and this
      // spec measures nothing.
      TestBed.tick();

      expect(await cache.refresh('a.jpg')).not.toBeNull();
    });

    it('forgetExperience drops only that experience’s paths', async () => {
      // Media paths are `<experience_id>/<uuid>`, the same convention the
      // storage policies authorize on — so the prefix is the bucket's own
      // scoping rule rather than a guess.
      const cache = build();
      await cache.signAll(['exp-1/a.jpg', 'exp-2/b.jpg']);

      cache.forgetExperience('exp-1');
      await cache.signAll(['exp-1/a.jpg', 'exp-2/b.jpg']);

      expect(requests[1]).toEqual(['exp-1/a.jpg']);
    });
  });
});
