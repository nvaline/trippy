import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/**
 * The service worker stays a push worker (WP-A2), until WP-1 changes that
 * deliberately.
 *
 * `public/sw.js` is the app's first service worker, and the reason F-249's
 * abstention could end is that it contains NO fetch handler: no request —
 * hashed chunks, Supabase calls, signed URLs, index.html — ever passes
 * through service-worker code, so the caching, auth and stale-chunk-recovery
 * (F-181) invariants hold by construction. The Android road's WP-1 will add
 * an offline `navigate` handler here inside its own blast-radius analysis;
 * when that lands, the no-fetch assertions below are the ones it replaces —
 * on purpose, in that PR, not by accident in someone else's.
 *
 * House rule: a guard that reads source strips prose first. The header
 * comment above the handlers EXPLAINS fetch handling, and a naive grep would
 * read the explanation as a violation.
 */

const stripComments = (source) =>
  source.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, '')).replace(/\/\/[^\n]*/g, '');

const sw = readFileSync('public/sw.js', 'utf8');
const swCode = stripComments(sw);

test('sw.js has no fetch handler — the F-181 safety property', () => {
  assert.ok(
    !/addEventListener\(\s*['"]fetch['"]/.test(swCode),
    'sw.js gained a fetch handler. If this is WP-1 landing deliberately, move its blast-radius ' +
      'analysis into the file and replace this assertion with WP-1 guards; anything else is a ' +
      'regression against the push-only design.',
  );
  assert.ok(!/respondWith/.test(swCode), 'sw.js calls respondWith — no request may pass through worker code');
});

test('sw.js handles push and notificationclick', () => {
  assert.ok(/addEventListener\(\s*['"]push['"]/.test(swCode), 'no push handler');
  assert.ok(/addEventListener\(\s*['"]notificationclick['"]/.test(swCode), 'no notificationclick handler');
});

test('the push handler suppresses the OS banner when a tab is focused', () => {
  // The double-notification guard: an OS banner on top of the open app is
  // noise, and the in-app list is refreshed through the message channel.
  assert.ok(/focused/.test(swCode), 'the focused-client check is gone');
  assert.ok(/postMessage/.test(swCode), 'the client message channel is gone');
});

test('the worker never caches app assets', () => {
  // WP-1's own design rule, enforced early: this worker holds no versioned
  // app assets, which is what makes skipWaiting + clients.claim safe.
  for (const forbidden of ['index.html', 'main-', 'chunk-', 'styles-', 'polyfills-']) {
    assert.ok(!swCode.includes(forbidden), `sw.js references ${forbidden}`);
  }
  assert.ok(!/caches\.open|cache\.put|cache\.addAll/.test(swCode), 'sw.js opened a cache');
});

test('registration bypasses the HTTP cache for the worker script', () => {
  // The classic stale-SW trap: the browser may serve a cached sw.js for up
  // to a day by default. updateViaCache 'none' + Netlify's max-age=0 makes
  // updates land on the next load.
  const service = stripComments(readFileSync('src/app/core/push.service.ts', 'utf8'));
  assert.match(service, /updateViaCache:\s*'none'/, "registration must pass updateViaCache: 'none'");
});

test('both environments carry a VAPID public key, and they differ', () => {
  // subscribe() runs from the page, so the key ships in the bundle per
  // project like the publishable key above it. The same key in both files
  // would mean one project's private half signs for the other.
  const dev = readFileSync('src/environments/environment.development.ts', 'utf8');
  const prod = readFileSync('src/environments/environment.ts', 'utf8');

  const devKey = dev.match(/vapidPublicKey:\s*'([^']+)'/)?.[1];
  const prodKey = prod.match(/vapidPublicKey:\s*'([^']+)'/)?.[1];

  assert.ok(devKey && devKey.length > 40, 'dev vapidPublicKey missing or too short');
  assert.ok(prodKey && prodKey.length > 40, 'prod vapidPublicKey missing or too short');
  assert.notEqual(devKey, prodKey, 'dev and prod share a VAPID key pair');
});

test('the guard can see handlers where they obviously exist (guard-the-guard)', () => {
  // A parse broken the other way demands nothing and passes forever — the
  // policyless-tables lesson.
  assert.ok(/addEventListener/.test(swCode), 'comment stripping destroyed the source');
  assert.ok(swCode.length > 500, 'sw.js stripped to nothing — the stripper is broken');
});
