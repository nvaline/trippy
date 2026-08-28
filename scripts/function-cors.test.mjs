// A function the BROWSER calls must answer the CORS preflight.
//
// Run with `npm run test:scripts` (node --test). In CI.
//
// ## Why this exists (F-334)
//
// AI receipt scanning shipped 2026-08-17 and never once worked from a browser.
// `functions.invoke` sends an `Authorization` header; that header is not
// CORS-safelisted, so the browser MUST send an OPTIONS preflight first — and a
// preflight carries no credentials by design. The gateway forwards OPTIONS to
// the function, `receipt-scan` ran its `auth.getUser(token)` caller check
// against an empty token, returned its own 401, and the browser treated that
// as "preflight refused" and never sent the real request.
//
// Eleven days passed because both things that should have caught it could not:
// the feature FAILS OPEN to manual entry, so the user saw a plausible
// "couldn't read that receipt" instead of an error; and
// `audit:e2e:receipt-scan` is a Node suite, and **Node does not preflight**, so
// every assertion in it passed against a function no browser could reach.
//
// ## What this asserts, and what it cannot
//
// The set is DERIVED, never listed: every name in `functions.invoke('<name>')`
// under `src/app` is a function a browser calls, so its source must carry an
// OPTIONS branch and an Access-Control-Allow-Origin. A new browser-called
// function is enrolled the moment someone writes the invoke.
//
// It reads SOURCE, so it proves the branch was written — not that the deployed
// artifact answers. That half belongs to the boundary suites, which issue a
// real OPTIONS against the deployed function; this one exists so the mistake
// cannot be made again in the first place.
//
// Functions with no `functions.invoke` are correctly excluded: storage-sweep
// and push-sender are called by cron and a webhook, itinerary-feed by calendar
// pollers. None is a browser, none needs CORS.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const APP = join(REPO, 'src', 'app');

/** Source with comments blanked — a commented-out invoke is not an invoke. */
function code(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, ''))
    .split('\n')
    .map((line) => (/^\s*\/\//.test(line) ? '' : line))
    .join('\n');
}

/** Every function name the app invokes from the browser. */
function invokedNames() {
  const found = new Set();
  for (const entry of readdirSync(APP, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.ts') || entry.name.endsWith('.spec.ts')) continue;
    const path = join(entry.parentPath ?? entry.path, entry.name);
    for (const match of code(readFileSync(path, 'utf8')).matchAll(/functions\s*\.\s*invoke\s*(?:<[^>]*>)?\s*\(\s*'([^']+)'/g)) {
      found.add(match[1]);
    }
  }
  return found;
}

const invoked = invokedNames();

test('the scan finds the invoked functions (guard the guard)', () => {
  // Broken toward finding nothing, this file would demand nothing and pass for
  // ever — which is how the defect it exists for shipped.
  assert.ok(invoked.size >= 2, `found ${invoked.size} functions.invoke() names — the parse is broken, not the app`);
  for (const known of ['receipt-scan', 'demo-session']) {
    assert.ok(invoked.has(known), `${known} is invoked from the app but the scan missed it`);
  }
});

test('every browser-called function answers the preflight', () => {
  for (const name of invoked) {
    const path = join(REPO, 'supabase', 'functions', name, 'index.ts');
    assert.ok(existsSync(path), `the app invokes '${name}' but supabase/functions/${name}/index.ts does not exist`);
    const source = code(readFileSync(path, 'utf8'));

    assert.match(
      source,
      /request\.method\s*===\s*'OPTIONS'/,
      `${name} has no OPTIONS branch — a browser cannot call it at all, because functions.invoke ` +
        `sends an Authorization header and that forces a preflight (F-334)`,
    );
    assert.match(
      source,
      /'Access-Control-Allow-Origin'/,
      `${name} sets no Access-Control-Allow-Origin — the preflight would pass and the browser ` +
        `would then refuse to READ the response, which is the same failure one step later`,
    );
  }
});

test('the OPTIONS branch comes BEFORE the caller check', () => {
  // The ordering IS the fix. A preflight carries no credentials, so any caller
  // check reached first refuses it — which is exactly what receipt-scan did for
  // eleven days while looking, in Node, entirely healthy.
  for (const name of invoked) {
    const source = code(readFileSync(join(REPO, 'supabase', 'functions', name, 'index.ts'), 'utf8'));
    const preflight = source.search(/request\.method\s*===\s*'OPTIONS'/);
    const callerCheck = source.search(/auth\.getUser\s*\(|SUPABASE_SECRET_KEYS/);
    if (callerCheck === -1) continue; // no caller check to race (demo-session admits strangers)
    assert.ok(
      preflight < callerCheck,
      `${name} runs its caller check before the OPTIONS branch, so every browser preflight is ` +
        `refused — the F-334 defect exactly`,
    );
  }
});
