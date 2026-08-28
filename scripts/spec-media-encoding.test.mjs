import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * No spec may ENCODE media at runtime (F-269).
 *
 * This is the whole lesson of F-269, and it cost two specs, two machines and
 * three separate diagnoses to learn: **encoding is the fragile half, decoding
 * is not.** Baseline JPEG and VP8 both have software decode paths in every
 * Chrome on every platform; encoding depends on the machine, the scheduler and
 * the moment.
 *
 * What it actually looked like, twice:
 *
 * - `video-poster.spec.ts` painted its fixture inside a `requestAnimationFrame`
 *   loop, and rAF fires ZERO times on a page that is not being composited. A
 *   starved run recorded 110 bytes from 12 frames, `<video>` never reached
 *   `readyState 1`, and Jasmine gave up at 5s with an anonymous timeout.
 * - `captureStream(0)` + `requestFrame()` was supposed to fix that. It cured
 *   Windows Chrome while CI's Linux headless Chrome (`--disable-gpu`) still
 *   encoded 110 bytes from 12 explicitly requested frames. **So the first fix
 *   was not a fix**, and only deleting the runtime encode ended it.
 *
 * The avatar half was never attributed to a mechanism at all — seven candidates
 * were eliminated by measurement — which is exactly why the class had to go
 * rather than the instance: an unattributable flake cannot be fixed, only
 * removed by construction.
 *
 * A committed fixture is not a weaker test. The bytes are still really decoded
 * by the product path under test — proven at the time by corrupting one and
 * watching the poster spec fail, then restoring it.
 *
 * Use `src/testing/tiny-jpeg.ts` for "any decodable image", `avatar-fixture.ts`
 * when dimensions or compressibility matter, `video-fixture.ts` for video.
 */

const HERE = fileURLToPath(new URL('.', import.meta.url));
const ROOT = join(HERE, '..');
const SRC = join(ROOT, 'src');

/**
 * Encoding calls. `toDataURL` counts: it is a re-encode wearing a different
 * return type.
 */
const ENCODERS = [
  [/\.convertToBlob\s*\(/, 'OffscreenCanvas.convertToBlob'],
  [/\.toBlob\s*\(/, 'canvas.toBlob'],
  [/\.toDataURL\s*\(/, 'canvas.toDataURL'],
  [/new\s+MediaRecorder\s*\(/, 'MediaRecorder'],
  [/\.captureStream\s*\(/, 'captureStream'],
];

/**
 * Files where encoding IS the subject under test, with the reason. Checked
 * below to still encode, so an entry cannot outlive its reason.
 */
const EXEMPT = new Map([
  [
    'src/app/experiences/shared/image-downscale.spec.ts',
    'It tests the downscaler, whose entire job is to re-encode. Committed bytes ' +
      'would remove the thing under test. It also needs per-case sources — ' +
      'varying dimensions, orientation and EXIF — which one fixture cannot supply.',
  ],
]);

/** Comments stripped: two video specs NAME MediaRecorder while explaining why they no longer use it. */
const strip = (source) =>
  source.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/\/\/[^\n]*/g, '');

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (entry.endsWith('.spec.ts') || full.includes(join('src', 'testing'))) out.push(full);
  }
  return out;
}

const files = walk(SRC)
  .filter((f) => f.endsWith('.ts'))
  .map((f) => ({ path: relative(ROOT, f).replace(/\\/g, '/'), source: strip(readFileSync(f, 'utf8')) }));

test('the walk found the spec files that obviously exist', () => {
  // Guards the guard: a walk that finds nothing demands nothing and passes
  // forever, which is the direction that costs weeks.
  assert.ok(files.length > 100, `only ${files.length} spec/testing files found — the walk is wrong`);
  for (const expected of [
    'src/app/experiences/shared/image-downscale.spec.ts',
    'src/app/core/avatar-upload.spec.ts',
    'src/testing/tiny-jpeg.ts',
  ]) {
    assert.ok(
      files.some((f) => f.path === expected),
      `${expected} exists but the walk missed it`,
    );
  }
});

test('comment stripping does not hide a real call', () => {
  // The stripper replaces block-comment bodies with spaces to keep line numbers
  // true. If it ever removed code instead, this guard would silently pass.
  const probe = strip('/* .toBlob( in prose */\nconst x = c.toBlob(1);\n// .convertToBlob( in prose');
  assert.ok(/\.toBlob\s*\(/.test(probe), 'stripping removed a real call');
  assert.equal((probe.match(/\.toBlob\s*\(/g) ?? []).length, 1, 'a commented mention survived stripping');
  assert.ok(!/convertToBlob/.test(probe), 'a line-comment mention survived stripping');

  // The stripper replaces a block comment BODY with spaces rather than deleting
  // it, so every reported line number stays true. Guards in this repo have been
  // bitten by the opposite (modal-dismiss once failed at a line inside an
  // English paragraph), so the property is asserted rather than described.
  const multi = ['/* a', 'b', 'c */', 'real();'].join('\n');
  assert.equal(
    strip(multi).split('\n').length,
    4,
    'stripping changed the line count — reported line numbers would be wrong',
  );
});

test('no spec encodes media at runtime', () => {
  for (const { path, source } of files) {
    if (EXEMPT.has(path)) continue;
    for (const [pattern, what] of ENCODERS) {
      assert.ok(
        !pattern.test(source),
        `${path} calls ${what} — encoding media at test time is the fragile half (F-269).\n` +
          `    It made both video specs flake, on two different machines, and the second "fix" did ` +
          `not hold either.\n` +
          `    Use committed bytes instead: src/testing/tiny-jpeg.ts for any decodable image, ` +
          `avatar-fixture.ts when dimensions or compressibility matter, video-fixture.ts for video.\n` +
          `    If encoding genuinely IS what this file tests, add it to EXEMPT with a reason.`,
      );
    }
  }
});

test('every exemption still encodes', () => {
  // An exemption that no longer applies is a rule nobody removed.
  for (const [path, reason] of EXEMPT) {
    const file = files.find((f) => f.path === path);
    assert.ok(file, `${path} is exempt but no longer exists — delete the entry`);
    assert.ok(
      ENCODERS.some(([pattern]) => pattern.test(file.source)),
      `${path} no longer encodes anything, so it does not need its exemption — delete it.\n` +
        `    (Its reason was: ${reason})`,
    );
  }
});
