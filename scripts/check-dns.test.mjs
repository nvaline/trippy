// Unit tests for check-dns.mjs's `rua=` parsing.
//
// Run with `npm run test:scripts` (node --test — no new dependency, and the
// Karma suite can't reach scripts/ since it bundles src/ only).
//
// ## Why these exist (F-278)
//
// The DMARC section of check-dns.mjs is built around one insight, stated in its
// own comments: **a reporting address that receives nothing is worse than none,
// because it reads as evidence of a healthy domain.** It guards that with a DNS
// lookup of the destination's authorization record, and with a pattern for
// unsubstituted templates.
//
// Both of those watch the *host*. On 2026-08-11 the record published at
// `_dmarc.itrippy.net` was:
//
//     v=DMARC1; p=none; rua=mailto:rua=mailto:re+puqg1x703b3@dmarc.postmarkapp.com; fo=1
//
// The host is `dmarc.postmarkapp.com`. It is real, it publishes the
// authorization record, and it is not a placeholder — so the check printed
// `✓ DMARC rua at dmarc.postmarkapp.com is authorized` and exited 0, every day,
// while Postmark received nothing at all. The defect was entirely in front of
// the `@`, which was the one part nothing looked at.
//
// So these tests are about the shape of the address, and the first one is the
// live record that got through.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRuaUri } from './check-dns.mjs';

/** The exact string published at `_dmarc.itrippy.net`, read from public DNS. */
const PUBLISHED_BROKEN = 'mailto:rua=mailto:re+puqg1x703b3@dmarc.postmarkapp.com';

/** What it should have said — the value that was sitting at the misnamed record. */
const CORRECT = 'mailto:re+puqg1x703b3@dmarc.postmarkapp.com';

test('the doubled mailto: that shipped is rejected', () => {
  const parsed = parseRuaUri(PUBLISHED_BROKEN);
  assert.ok(parsed.error, 'the live F-278 record parses cleanly, so the guard is back to where it was');
  assert.match(parsed.error, /second "mailto:"/i);
});

test('the old two-line parse would have accepted it, and found the right host', () => {
  // Guard-the-guard, and the reason this file exists. Reproduces exactly what
  // check-dns.mjs did before: strip one scheme, take the field after the first
  // `@`. If a future simplification returns to this, the assertion above stops
  // meaning anything — so the weakness is pinned here in executable form rather
  // than described in a comment.
  const naiveHost = PUBLISHED_BROKEN.replace(/^mailto:/i, '').split('@')[1]?.toLowerCase();

  assert.equal(naiveHost, 'dmarc.postmarkapp.com', 'the naive parse no longer reproduces the original bug');

  // ...which is a real domain that really does authorize this one, which is why
  // every downstream check agreed. The parser must NOT reach that conclusion.
  assert.notEqual(parseRuaUri(PUBLISHED_BROKEN).host, naiveHost);
});

test('the corrected address parses, and yields the authorizing host', () => {
  const parsed = parseRuaUri(CORRECT);
  assert.equal(parsed.error, undefined, `the fixed record does not parse: ${parsed.error}`);
  assert.equal(parsed.host, 'dmarc.postmarkapp.com');
  assert.equal(parsed.local, 're+puqg1x703b3');
});

test('a bare address with no scheme is rejected', () => {
  // RFC 7489 requires a URI. A bare address looks right in a DNS panel and is
  // ignored by conforming reporters — the same silent-nothing failure.
  const parsed = parseRuaUri('re+puqg1x703b3@dmarc.postmarkapp.com');
  assert.ok(parsed.error);
  assert.match(parsed.error, /not a mailto: URI/);
});

test('an RFC 7489 size limit is accepted, not reported as malformed', () => {
  // `dmarc-uri = URI [ "!" 1*DIGIT [ "k" / "m" / "g" / "t" ] ]`. This is a
  // conforming record, and a guard that cries wolf on valid input gets deleted.
  for (const suffix of ['!10m', '!10485760', '!1g', '!2K']) {
    const parsed = parseRuaUri(`${CORRECT}${suffix}`);
    assert.equal(parsed.error, undefined, `${suffix} was rejected: ${parsed.error}`);
    assert.equal(parsed.host, 'dmarc.postmarkapp.com');
  }
});

test('an address with two @ signs is rejected', () => {
  const parsed = parseRuaUri('mailto:a@b@dmarc.postmarkapp.com');
  assert.ok(parsed.error);
  assert.match(parsed.error, /"@"/);
});

test('an empty local part is rejected', () => {
  const parsed = parseRuaUri('mailto:@dmarc.postmarkapp.com');
  assert.ok(parsed.error);
  assert.match(parsed.error, /local part/);
});

test('a host with no dot is rejected', () => {
  const parsed = parseRuaUri('mailto:reports@localhost');
  assert.ok(parsed.error);
  assert.match(parsed.error, /domain/);
});

test('whitespace inside the address is rejected', () => {
  assert.ok(parseRuaUri('mailto:re ports@dmarc.postmarkapp.com').error);
});

test('an empty or absent value is rejected rather than thrown on', () => {
  // `rua=` with nothing after it parses to '' upstream, and a crash here would
  // be reported as a lookup failure rather than as the malformed record it is.
  for (const value of ['', '   ', null, undefined]) {
    const parsed = parseRuaUri(value);
    assert.ok(parsed.error, `${JSON.stringify(value)} did not produce an error`);
  }
});

test('the host is lowercased, since the authorization lookup is by name', () => {
  assert.equal(parseRuaUri('mailto:re+x@DMARC.PostmarkApp.COM').host, 'dmarc.postmarkapp.com');
});

test('an ordinary mailbox parses — it is the authorization step that refuses gmail', () => {
  // Worth pinning the division of labour: `rua=mailto:you@gmail.com` is
  // perfectly well-formed, and the reason check-dns.mjs rejects it is that
  // gmail.com publishes no `itrippy.net._report._dmarc` record. If this parser
  // ever started rejecting it, that far more informative message would never
  // be reached.
  const parsed = parseRuaUri('mailto:you@gmail.com');
  assert.equal(parsed.error, undefined);
  assert.equal(parsed.host, 'gmail.com');
});
