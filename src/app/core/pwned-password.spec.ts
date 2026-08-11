import { BreachedPasswordError, assertPasswordAcceptable, breachCount } from './pwned-password';

/**
 * The breach check (F-139).
 *
 * `fetch` is stubbed rather than called for real: these must pass offline and in
 * CI, and the point being tested is *our* handling of HIBP's answers, not HIBP.
 * The wire format is real, though — a suffix, a colon, a count, CRLF line
 * endings — because that format is the entire contract and a spec built on a
 * tidied-up version of it would not catch a parsing mistake.
 */
describe('pwned-password', () => {
  let requests: { url: string; headers: Record<string, string> }[];

  /**
   * A password the LOCAL list does not contain, for the specs that exercise the
   * HIBP path end to end.
   *
   * These used `hunter2` until the local common-password list landed, and it
   * started failing them — correctly. `hunter` is a perennial, the matcher
   * strips the trailing digit, and `assertPasswordAcceptable` now refuses it
   * locally before HIBP is ever called. That is the local check working, not a
   * regression, but it means the HIBP specs need a candidate that only HIBP
   * could object to.
   */
  const ONLY_HIBP_WOULD_KNOW = 'zq7-vx92-mple-4821-unlisted';

  /** Responds with the given body; `null` means the request fails. */
  function stubFetch(body: string | null, ok = true) {
    requests = [];
    spyOn(window, 'fetch').and.callFake((input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({
        url: String(input),
        headers: (init?.headers ?? {}) as Record<string, string>,
      });
      if (body === null) {
        return Promise.reject(new TypeError('network down'));
      }
      return Promise.resolve({ ok, text: () => Promise.resolve(body) } as Response);
    });
  }

  /**
   * SHA-1 of 'hunter2', uppercase, split the way HIBP indexes it. Computed with
   * the same Web Crypto the module uses, so the spec cannot drift from it.
   */
  async function hashOf(password: string): Promise<{ prefix: string; suffix: string }> {
    const digest = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(password));
    const hex = Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase();
    return { prefix: hex.slice(0, 5), suffix: hex.slice(5) };
  }

  it('reports the occurrence count when the suffix is in the range', async () => {
    const { suffix } = await hashOf('hunter2');
    stubFetch(`0018A45C4D1DEF81644B54AB7F969B88D65:1\r\n${suffix}:29387\r\nAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA:3`);

    expect(await breachCount('hunter2')).toBe(29387);
  });

  it('reports 0 when the suffix is absent', async () => {
    stubFetch('0018A45C4D1DEF81644B54AB7F969B88D65:1\r\nAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA:3');

    expect(await breachCount('a-password-nobody-has-used')).toBe(0);
  });

  it('sends only the first five hex characters of the hash', async () => {
    // The k-anonymity property, and the whole reason this is safe to do in a
    // browser. If a refactor ever sent the full hash, this fails.
    const password = 'hunter2';
    const { prefix, suffix } = await hashOf(password);
    stubFetch(`${suffix}:5`);

    await breachCount(password);

    expect(requests.length).toBe(1);
    expect(requests[0].url).toBe(`https://api.pwnedpasswords.com/range/${prefix}`);
    expect(requests[0].url).not.toContain(suffix);
  });

  it('asks for padding, so response size does not leak the hit count', async () => {
    stubFetch('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA:3');

    await breachCount('anything');

    expect(requests[0].headers['Add-Padding']).toBe('true');
  });

  it('treats a padded zero-count entry as not breached', async () => {
    // HIBP's padding entries are real-looking lines with a count of 0. Reading
    // one as a hit would reject a perfectly good password for no reason, and
    // the user would have no way to understand why.
    const { suffix } = await hashOf('padded-entry');
    stubFetch(`${suffix}:0`);

    expect(await breachCount('padded-entry')).toBe(0);
  });

  describe('when the check cannot run', () => {
    it('returns null rather than 0 on a network failure', async () => {
      stubFetch(null);

      expect(await breachCount('hunter2')).toBeNull();
    });

    it('returns null on a non-OK response', async () => {
      stubFetch('service unavailable', false);

      expect(await breachCount('hunter2')).toBeNull();
    });

    it('FAILS OPEN — an unreachable HIBP does not block a password', async () => {
      // Deliberate, and the most likely thing for a future reader to "fix".
      // A probabilistic quality check must not become an availability
      // dependency for creating an account: failing closed means nobody can
      // sign up whenever a third party is down, which is worse than the thing
      // being defended against.
      stubFetch(null);

      await expectAsync(assertPasswordAcceptable(ONLY_HIBP_WOULD_KNOW)).toBeResolved();
    });
  });

  describe('assertPasswordAcceptable', () => {
    it('throws a GoTrue-shaped error, so existing copy renders it', async () => {
      // The error deliberately mimics GoTrue's own weak_password/pwned refusal,
      // because describeAuthError already maps that shape to real user-facing
      // copy written for the server-side feature this replaces.
      const { suffix } = await hashOf(ONLY_HIBP_WOULD_KNOW);
      stubFetch(`${suffix}:29387`);

      await expectAsync(assertPasswordAcceptable(ONLY_HIBP_WOULD_KNOW)).toBeRejected();
      try {
        await assertPasswordAcceptable(ONLY_HIBP_WOULD_KNOW);
        fail('expected a rejection');
      } catch (error) {
        expect(error instanceof BreachedPasswordError).toBeTrue();
        expect((error as BreachedPasswordError).code).toBe('weak_password');
        expect((error as BreachedPasswordError).reasons).toEqual(['pwned']);
        expect((error as BreachedPasswordError).occurrences).toBe(29387);
      }
    });

    it('resolves for a password that is not in the corpus', async () => {
      stubFetch('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA:3');

      await expectAsync(assertPasswordAcceptable('a-password-nobody-has-used')).toBeResolved();
    });
  });
});
