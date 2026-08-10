// The unfurl metadata in src/index.html is asserted, not remembered (F-246).
//
// Run with `npm run test:scripts`, which is a CI step. This lives here rather
// than in the Karma suite because Karma bundles `src/` and never sees
// `index.html` — the one file in the app whose *entire* audience is machines
// that do not run JavaScript.
//
// Why it is worth a test at all: the tags are invisible in the running app.
// Nothing a developer looks at goes wrong if they are deleted, and the failure
// shows up only in someone else's group chat, days later, as a link nobody
// tapped. That is exactly the shape of thing that decays silently.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const INDEX = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'index.html');

// Comments stripped first: a tag named inside one is not a tag, and the block
// in index.html explains the absent `og:url` / `<link rel="canonical">` by
// writing them out — which the naive version of this test then found.
const html = readFileSync(INDEX, 'utf8').replace(/<!--[\s\S]*?-->/g, '');

/** The content of <meta property|name="key" content="…">, in either order. */
function meta(key) {
  const pattern = new RegExp(
    `<meta\\s+(?:property|name)="${key}"\\s+content="([^"]*)"|<meta\\s+content="([^"]*)"\\s+(?:property|name)="${key}"`,
    'i',
  );
  const match = pattern.exec(html);
  return match ? (match[1] ?? match[2]) : null;
}

test('the tags an unfurl actually reads are present and non-empty', () => {
  // Six real crawler user-agents measured 0 og-tags on the live /join/:token
  // URL when this was filed; these are the ones that decide whether a pasted
  // link becomes a card.
  for (const key of [
    'description',
    'og:title',
    'og:description',
    'og:image',
    'og:type',
    'og:site_name',
    'twitter:card',
    'twitter:title',
    'twitter:description',
    'twitter:image',
  ]) {
    const value = meta(key);
    assert.ok(value, `<meta> for "${key}" is missing`);
    assert.ok(value.trim().length > 0, `<meta> for "${key}" is empty`);
  }
});

test('the card image is absolute, because crawlers do not resolve relative paths', () => {
  for (const key of ['og:image', 'twitter:image']) {
    assert.match(meta(key), /^https:\/\/itrippy\.net\//, `${key} must be an absolute https URL`);
  }
});

test('the image dimensions match the file the tags point at', () => {
  // 1200x630 is the summary_large_image contract; a mismatch here makes
  // Twitter and Facebook crop unpredictably.
  assert.equal(meta('og:image:width'), '1200');
  assert.equal(meta('og:image:height'), '630');
  assert.equal(meta('twitter:card'), 'summary_large_image');
});

test('og:url and canonical stay ABSENT — a static one breaks every deep link', () => {
  // Not an oversight, and this test exists so re-adding them has to argue with
  // something. Both would have to be a single static value; pointing them at
  // the site root tells crawlers that /join/<token>, /privacy and /terms are
  // duplicates of the homepage, and points every unfurled invite at the front
  // page instead of the invitation. Absent, an unfurler uses the URL it
  // fetched — which is the right one. Revisit only alongside prerendering,
  // which is what would let these be per-route and correct.
  assert.equal(meta('og:url'), null, 'og:url must not be set without per-route rendering');
  assert.doesNotMatch(html, /<link[^>]+rel="canonical"/i, 'canonical must not be set statically');
});

test('the copy does not promise what the app does not do', () => {
  // F-094: the welcome screen promised documents that had been cut from scope.
  // This file is read by strangers before they ever see the app, so it is the
  // worst place to overclaim. AI and receipt-scanning are deferred post-MVP.
  //
  // `video` came OFF this list on 2026-08-10, when F-140 landed and the media
  // bucket began accepting it. Worth noting as a shape: a guard written
  // against an absent capability turns into a guard against telling the truth
  // the moment that capability arrives. What keeps the pair honest now is the
  // biconditional in promised-capabilities.test.mjs, which fails whichever
  // side drifts.
  const claims = [meta('description'), meta('og:description'), meta('twitter:description')].join(' ');
  for (const forbidden of [/\bAI\b/, /receipt/i]) {
    assert.doesNotMatch(claims, forbidden, `unfurl copy claims something unbuilt: ${forbidden}`);
  }
});
