import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * `SIGNED_URL_TTL_SECONDS` is a security number, and it has been raised for a
 * UX reason once already (F-189).
 *
 * A signed URL for the private `media` bucket is a bearer capability: it keeps
 * working after sign-out, after removal from an experience, after account
 * deletion. Its expiry is the only thing that stops it, so this constant is
 * literally "how long does someone who just lost access keep working links to
 * the group's photos" — and there are three one-tap ways to lose access.
 *
 * It went to twelve hours because an expired URL meant a broken thumbnail
 * until a full page reload. That reason is gone: the render sites repair
 * expired URLs on `(error)`. Raising it again should therefore have to argue
 * with this file, which is the only place the number is defended rather than
 * merely written down.
 */

const HERE = fileURLToPath(new URL('.', import.meta.url));
const source = readFileSync(join(HERE, '..', 'src', 'app', 'experiences', 'shared', 'signed-url-cache.ts'), 'utf8');

/** One hour, in the seconds the constant is expressed in. */
const EXPECTED_SECONDS = 60 * 60;

test('the signed-URL TTL is one hour', () => {
  const match = source.match(/export const SIGNED_URL_TTL_SECONDS = ([^;]+);/);
  assert.ok(match, 'SIGNED_URL_TTL_SECONDS is not declared where this guard looks');

  // Evaluated rather than string-matched, so `60 * 60`, `3600` and
  // `60 * 60 * 1` all pass and only the VALUE is pinned.
  const seconds = Function(`"use strict"; return (${match[1]});`)();
  assert.equal(
    seconds,
    EXPECTED_SECONDS,
    `the signed-URL TTL is ${seconds}s, not ${EXPECTED_SECONDS}s. This is a revocation window ` +
      '(F-189): a removed member keeps working links to the group\'s photos for exactly this long. ' +
      'It was 12h once, for a UX reason that no longer applies — expired URLs now repair themselves ' +
      'on (error). If you are raising it, say why here.',
  );
});

test('the repair path exists, since it is what makes a short TTL affordable', () => {
  // Without this, a short TTL means broken thumbnails until a reload — which is
  // exactly how the constant got to twelve hours the first time.
  assert.match(source, /async refresh\(path: string\)/, 'SignedUrlCache.refresh is gone');
  assert.match(source, /failedRepairs/, 'the one-attempt guard on repairs is gone');
});

test('the render sites repair on error, and never with an inline handler', () => {
  // The CSP forbids inline handlers and check:deploy asserts it, so this has to
  // stay an Angular binding.
  for (const template of [
    join('src', 'app', 'experiences', 'timeline', 'timeline-tab.component.html'),
    join('src', 'app', 'experiences', 'photo', 'photo-detail.component.html'),
  ]) {
    const html = readFileSync(join(HERE, '..', template), 'utf8');
    assert.match(html, /\(error\)="[a-zA-Z.]*repair/i, `${template} no longer repairs an expired signed URL`);
    assert.doesNotMatch(html, /\sonerror=/, `${template} uses an inline onerror, which the CSP blocks`);
  }
});
