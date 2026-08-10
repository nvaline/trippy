import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The placeholder is gone, and absences rot back (F-086).
 *
 * Every experience used to render `https://picsum.photos/seed/<id>/600/450` —
 * an unrelated stranger's photograph, fetched from a third party with the
 * experience's id in the URL, on every dashboard load. It kept two `img-src`
 * entries alive in the CSP for no other purpose.
 *
 * The fix is a *removal*, and a removal is the hardest kind of change to keep:
 * nothing breaks when it comes back. Someone adding a placeholder image, or
 * widening `img-src` to fix a broken avatar, would reintroduce it and every
 * other check in this repo would stay green.
 */

const HERE = fileURLToPath(new URL('.', import.meta.url));
const REPO = join(HERE, '..');

/** Text files under a directory, skipping anything binary-ish. */
function textFiles(dir) {
  const out = [];
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile() && /\.(ts|html|css|scss|json|txt|md|mjs)$/.test(entry.name)) {
        out.push(full);
      }
    }
  };
  walk(join(REPO, dir));
  return out;
}

/**
 * Source with comments stripped.
 *
 * The modules that removed the placeholder *explain* what they removed, so a
 * raw scan reads the explanation as the offence. Fourth time this shape has
 * come up in one day, and by now it is a house rule rather than a surprise:
 * a guard that reads source must strip prose first.
 */
function code(path) {
  return readFileSync(path, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((line) => !/^\s*(\/\/|#|<!--)/.test(line))
    .join('\n');
}

test('no source fetches a placeholder image from a third party', () => {
  const offenders = [];
  for (const file of ['src', 'public'].flatMap(textFiles)) {
    // HOSTS, not words. The first version matched the bare string
    // "placehold", which hit Tailwind's `placeholder:` classes and the
    // EMPTY_FOLDER_PLACEHOLDER constant — five false positives and no real
    // ones. A guard that cries wolf gets deleted, which is worse than not
    // having it.
    if (/picsum\.photos|placekitten\.com|placehold\.co|unsplash\.it|via\.placeholder\.com/i.test(code(file))) {
      offenders.push(relative(REPO, file).split(sep).join('/'));
    }
  }

  assert.deepEqual(
    offenders,
    [],
    `placeholder image hosts are back in:\n  ${offenders.join('\n  ')}\n\n` +
      'An experience without a cover draws a generated gradient (F-086) — it costs no request and ' +
      'cannot be someone else\'s photograph. If you need a stand-in, extend that rather than fetching one.',
  );
});

test('the CSP does not allow a placeholder host', () => {
  // The other half. Source could be clean while the header still permits it,
  // which would leave the door open for the next person who wants a quick
  // placeholder.
  const csp = readFileSync(join(REPO, 'public', '_headers'), 'utf8')
    .split('\n')
    .filter((line) => !line.trim().startsWith('#'))
    .join('\n');

  assert.doesNotMatch(csp, /picsum/i, 'picsum is back in the CSP — it exists only to serve a placeholder');
});

test('an experience can have no cover, and the type says so', () => {
  // The reason the placeholder could exist at all: `coverPhotoUrl: string` had
  // no way to represent "none", so something always had to be invented. Making
  // the empty case representable is what let it be deleted rather than swapped.
  const experience = readFileSync(join(REPO, 'src', 'app', 'dashboard', 'experience.ts'), 'utf8');
  assert.match(experience, /coverUrl: string \| null/, 'Experience.coverUrl is no longer nullable');
});
