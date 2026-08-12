import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * A byte ceiling on everything the build ships as a static asset (F-263).
 *
 * The finding this exists for: `trippy_logo_icon.png` was 1,451,992 bytes and
 * rendered at 40x40 in the header — 2.5x the entire initial JS bundle, paid by
 * every first-time visitor before anything appeared. It sat there from the
 * first commit and was found by accident, while building an unrelated social
 * card. Nothing measured it, so nothing could notice it.
 *
 * Two directories, because `angular.json` copies BOTH wholesale:
 *
 *   { glob: '**\/*', input: 'public' }
 *   { glob: '**\/*', input: 'src/assets', output: 'assets' }
 *
 * That is the part worth internalising. A file in either directory ships
 * whether or not one line of code references it, so "is it used?" is the wrong
 * question and a reference scan would be the wrong check. This walks what is
 * on disk.
 */

const HERE = fileURLToPath(new URL('.', import.meta.url));
const REPO = join(HERE, '..');
const SHIPPED_DIRS = ['public', join('src', 'assets')];

/**
 * 64 kB. Not arbitrary: the largest legitimate in-app asset is the 256px brand
 * mark at ~45 kB, and the 180px apple-touch icon is ~24 kB, so this clears the
 * real ones with room while refusing anything within an order of magnitude of
 * what F-263 was.
 */
const MAX_BYTES = 64 * 1024;

/**
 * Files allowed past the ceiling, each with the reason it is not a first-paint
 * cost. An entry here is a claim that a human checked; keep the list short and
 * make new entries argue for themselves.
 */
const EXEMPT = new Map([
  [
    'src/assets/images/og-card.png',
    'The 1200x630 social card (F-246). Fetched by crawlers unfurling a shared ' +
      'link, never by the app itself — no user waits on it.',
  ],
  ...['icon-192.png', 'icon-512.png', 'icon-maskable-512.png'].map((name) => [
    `src/assets/images/pwa/${name}`,
    'A PWA install icon (F-249). Fetched by the browser when someone installs ' +
      'trippy and drawn by the OS afterwards; never referenced by a template ' +
      'and never on the path to first paint. Chrome requires 192 and 512, so ' +
      'the size is the specification rather than a choice.',
  ]),
]);

/**
 * Two budgets, because they answer different questions and one of them was
 * missing.
 *
 * MAX_TOTAL_BYTES is the **render path**: what a first-time visitor pays before
 * anything appears. That is what F-263 was about, and exempting install-time
 * assets is what keeps this number meaning it.
 *
 * MAX_SHIPPED_BYTES is **everything a deploy carries**, exemptions included.
 * Without it "exempt" meant unbounded — true of og-card.png since the day it
 * was added — so an exemption was a way to leave the budget rather than a
 * decision someone would have to make again. Set just above measured reality
 * (643,608 bytes on 2026-08-11, after robots.txt and sitemap.xml) so the next
 * large asset trips it.
 */
const MAX_TOTAL_BYTES = 128 * 1024;
const MAX_SHIPPED_BYTES = 768 * 1024;

function shippedFiles() {
  const found = [];
  for (const dir of SHIPPED_DIRS) {
    const root = join(REPO, dir);
    const walk = (current) => {
      for (const entry of readdirSync(current, { withFileTypes: true })) {
        const full = join(current, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (entry.isFile()) {
          found.push({
            // Posix-style, so the exempt list reads the same on every machine.
            path: relative(REPO, full).split(sep).join('/'),
            bytes: statSync(full).size,
          });
        }
      }
    };
    walk(root);
  }
  return found;
}

test('no shipped asset exceeds the per-file ceiling', () => {
  const oversized = shippedFiles()
    .filter((file) => !EXEMPT.has(file.path) && file.bytes > MAX_BYTES)
    .map((file) => `${file.path} is ${file.bytes.toLocaleString()} bytes (ceiling ${MAX_BYTES.toLocaleString()})`);

  assert.deepEqual(
    oversized,
    [],
    `Shipped assets over the ceiling:\n  ${oversized.join('\n  ')}\n\n` +
      'Resize it, or add it to EXEMPT with the reason it costs no user anything.',
  );
});

test('the shipped assets add up to less than the total budget', () => {
  const counted = shippedFiles().filter((file) => !EXEMPT.has(file.path));
  const total = counted.reduce((sum, file) => sum + file.bytes, 0);

  assert.ok(
    total <= MAX_TOTAL_BYTES,
    `Shipped assets total ${total.toLocaleString()} bytes, over the ${MAX_TOTAL_BYTES.toLocaleString()} budget:\n  ` +
      counted
        .sort((a, b) => b.bytes - a.bytes)
        .map((file) => `${file.bytes.toLocaleString().padStart(9)}  ${file.path}`)
        .join('\n  '),
  );
});

test('everything a deploy carries fits the shipped budget', () => {
  // Exemptions included. An exempt asset costs no user a render, but it still
  // costs bandwidth, a build and a cache — nothing should be able to grow
  // without a number saying no.
  const all = shippedFiles();
  const total = all.reduce((sum, file) => sum + file.bytes, 0);

  assert.ok(
    total <= MAX_SHIPPED_BYTES,
    `Shipped assets total ${total.toLocaleString()} bytes including exemptions, over the ` +
      `${MAX_SHIPPED_BYTES.toLocaleString()} budget:\n  ` +
      all
        .sort((a, b) => b.bytes - a.bytes)
        .map((file) => `${file.bytes.toLocaleString().padStart(9)}  ${file.path}`)
        .join('\n  '),
  );
});

test('every exemption names a file that still exists', () => {
  // An exemption outliving its file is a hole nobody opened on purpose: the
  // next asset to take that path inherits a pass it was never granted.
  const present = new Set(shippedFiles().map((file) => file.path));
  for (const path of EXEMPT.keys()) {
    assert.ok(present.has(path), `EXEMPT lists ${path}, which is not in the shipped directories`);
  }
});

test('the brand mark ships the sizes the component asks for', () => {
  // BrandMarkComponent picks its file by name, so a rename here is a broken
  // image in the header rather than a type error.
  const present = new Set(shippedFiles().map((file) => file.path));
  for (const size of [80, 112, 256]) {
    assert.ok(
      present.has(`src/assets/images/trippy_logo_icon-${size}.png`),
      `missing brand mark size ${size} — regenerate with scripts/brand-mark-sizes.ps1`,
    );
  }
  assert.ok(
    !present.has('src/assets/images/trippy_logo_icon.png'),
    'the 1024px master is back in src/assets, where angular.json will ship it (F-263)',
  );
});
