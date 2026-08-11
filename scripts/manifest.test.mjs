import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, openSync, readSync, closeSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The web app manifest (F-249).
 *
 * This file exists because a manifest is the one artefact in this repo that
 * fails **silently and completely**. A 512 icon that is really a 256, a `src`
 * pointing at a path the build does not ship, a `display` the spec does not
 * recognise — every one of them leaves the app loading perfectly and simply not
 * installable, with nothing red anywhere and no user to complain, because the
 * people affected are the ones who never got the app in the first place.
 *
 * It is also where the reasoning lives that the manifest cannot hold: JSON
 * takes no comments, so the decisions behind those values are asserted here
 * instead of being written somewhere nobody reads.
 *
 * The installability criteria, measured rather than recalled (Chrome for
 * Developers, "Revisiting Chrome's installability criteria"): HTTPS, a linked
 * manifest with name/short_name, start_url, display, and 192 + 512 PNG icons.
 * A **service worker is not required for menu installation** since Chrome 108
 * (mobile) / 112 (desktop) — it gates the automatic `beforeinstallprompt` and
 * offline, which are a separate change, because ngsw's update lifecycle has to
 * be reconciled with src/app/core/stale-chunk-recovery.ts (F-181) rather than
 * layered on top of it.
 */

const HERE = fileURLToPath(new URL('.', import.meta.url));
const REPO = join(HERE, '..');

const MANIFEST_PATH = join(REPO, 'public', 'manifest.webmanifest');
const INDEX_PATH = join(REPO, 'src', 'index.html');
const HEADERS_PATH = join(REPO, 'public', '_headers');
const STYLES_PATH = join(REPO, 'src', 'styles.css');

const manifestText = readFileSync(MANIFEST_PATH, 'utf8');
const indexHtml = readFileSync(INDEX_PATH, 'utf8');

/**
 * `public/` is copied to the site root and `src/assets/` to `/assets/`, so a
 * manifest URL maps back to a repo path by those two rules and nothing else.
 */
function repoPathFor(url) {
  assert.ok(url.startsWith('/'), `icon src must be root-absolute, got ${url}`);
  return url.startsWith('/assets/')
    ? join(REPO, 'src', url.slice(1))
    : join(REPO, 'public', url.slice(1));
}

/**
 * A PNG's real dimensions, straight out of the IHDR: an 8-byte signature, then
 * a 4-byte length and the 4-byte type "IHDR", then width and height as
 * big-endian uint32 at offsets 16 and 20. No image library, which is the same
 * reason brand-mark-sizes.ps1 is a PowerShell script.
 */
function pngSize(path) {
  const buffer = Buffer.alloc(24);
  const fd = openSync(path, 'r');
  try {
    readSync(fd, buffer, 0, 24, 0);
  } finally {
    closeSync(fd);
  }
  assert.equal(
    buffer.subarray(0, 8).toString('hex'),
    '89504e470d0a1a0a',
    `${path} is not a PNG (signature mismatch)`,
  );
  assert.equal(buffer.subarray(12, 16).toString('ascii'), 'IHDR', `${path}: first chunk is not IHDR`);
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

test('the manifest is valid JSON', () => {
  assert.doesNotThrow(() => JSON.parse(manifestText), 'public/manifest.webmanifest does not parse');
});

const manifest = JSON.parse(manifestText);

test('it carries the fields installability requires', () => {
  for (const field of ['name', 'short_name', 'start_url', 'scope', 'display', 'icons', 'id']) {
    assert.ok(manifest[field], `manifest is missing "${field}"`);
  }

  // "browser" is a valid manifest value and the one value that makes the whole
  // file pointless — it is what a site gets by not having a manifest at all.
  assert.ok(
    ['standalone', 'fullscreen', 'minimal-ui'].includes(manifest.display),
    `display "${manifest.display}" does not make the app installable`,
  );

  // Android truncates a long short_name under the home-screen icon.
  assert.ok(
    manifest.short_name.length <= 12,
    `short_name "${manifest.short_name}" is ${manifest.short_name.length} chars; Android truncates past 12`,
  );
});

test('it declares the two icon sizes Chrome requires, plus a maskable one', () => {
  const any = manifest.icons.filter((icon) => (icon.purpose ?? 'any').split(/\s+/).includes('any'));

  for (const size of ['192x192', '512x512']) {
    assert.ok(
      any.some((icon) => icon.sizes === size && icon.type === 'image/png'),
      `no ${size} PNG icon with purpose "any" — Chrome will not offer to install`,
    );
  }

  // Without one, Android puts the whole square inside the launcher's shape and
  // the result is a letterboxed icon with visible corners.
  assert.ok(
    manifest.icons.some((icon) => (icon.purpose ?? '').split(/\s+/).includes('maskable')),
    'no maskable icon — Android will letterbox the square one',
  );
});

test('every declared icon exists, at the size it claims', () => {
  // The assertion this file is really for. Nothing else in the repository
  // compares a number in a JSON file to the pixels in a PNG, and a 512 that is
  // really a 256 installs a blurred icon while every other check stays green.
  for (const icon of manifest.icons) {
    const path = repoPathFor(icon.src);
    const actual = pngSize(path);
    const [width, height] = icon.sizes.split('x').map(Number);

    assert.deepEqual(
      actual,
      { width, height },
      `${icon.src} declares ${icon.sizes} but is ${actual.width}x${actual.height} — ` +
        'regenerate with scripts/brand-mark-sizes.ps1',
    );
  }
});

test('index.html links the manifest', () => {
  // The manifest can be perfect and unreferenced, in which case it is a file
  // nobody fetches. `href` is relative because <base href="/"> resolves it.
  const link = indexHtml.match(/<link[^>]+rel=["']manifest["'][^>]*>/i);
  assert.ok(link, 'src/index.html has no <link rel="manifest">');
  assert.match(link[0], /href=["']manifest\.webmanifest["']/, 'the link points somewhere else');
});

test('the theme colour agrees with the colour the app actually paints', () => {
  // src/styles.css puts the background on `html` so the first paint is already
  // the right one (F-089), and calls those two hex values load-bearing. The
  // manifest's theme_color is what Android draws behind a standalone title bar,
  // so a disagreement here is a visible seam at the top of the installed app —
  // and the kind nobody sees, because nobody developing it has it installed.
  const styles = readFileSync(STYLES_PATH, 'utf8');
  const light = styles.match(/\bhtml\s*\{[^}]*background-color:\s*(#[0-9a-f]{6})/i);
  const dark = styles.match(/\bhtml\.dark\s*\{[^}]*background-color:\s*(#[0-9a-f]{6})/i);
  assert.ok(light && dark, 'could not read the html background colours out of src/styles.css');

  assert.equal(
    manifest.theme_color.toLowerCase(),
    light[1].toLowerCase(),
    'manifest theme_color does not match the light background src/styles.css paints',
  );
  assert.equal(
    manifest.background_color.toLowerCase(),
    light[1].toLowerCase(),
    'manifest background_color (the splash screen) does not match it either',
  );

  const metas = [...indexHtml.matchAll(/<meta[^>]+name=["']theme-color["'][^>]*>/gi)].map((m) => m[0]);
  assert.equal(metas.length, 2, 'expected a light/dark <meta name="theme-color"> pair');

  const colourFor = (scheme) => {
    const tag = metas.find((m) => m.includes(`prefers-color-scheme: ${scheme}`));
    assert.ok(tag, `no theme-color meta for prefers-color-scheme: ${scheme}`);
    return tag.match(/content=["'](#[0-9a-f]{6})["']/i)[1].toLowerCase();
  };

  assert.equal(colourFor('light'), light[1].toLowerCase());
  assert.equal(colourFor('dark'), dark[1].toLowerCase());
});

test('the CSP still permits a manifest at all', () => {
  // `manifest-src 'self'` predates the manifest by three days — the hosting
  // side was ready for a PWA nobody had built. Losing it now would block the
  // fetch with the app still working perfectly, which is this feature's whole
  // failure mode.
  const headers = readFileSync(HEADERS_PATH, 'utf8')
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('#'))
    .join('\n');

  assert.match(headers, /manifest-src 'self'/, "public/_headers no longer allows manifest-src 'self'");
  assert.match(
    headers,
    /^\/manifest\.webmanifest\s*$/m,
    'no _headers rule for /manifest.webmanifest — Netlify would guess its content type',
  );
  assert.match(headers, /Content-Type: application\/manifest\+json/, 'the manifest content type is not set');
});
