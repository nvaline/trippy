import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

/**
 * The committed password list cannot drift from its generator (F-139).
 *
 * `src/app/core/common-passwords.ts` is generated and committed, which is the
 * right trade — reviewable in a diff, no build-time download, works offline —
 * but it creates the standing hazard of every generated-and-committed artifact:
 * somebody edits the output instead of the source, the next regeneration silently
 * reverts them, and nothing anywhere reports it.
 *
 * So this regenerates into a temporary directory and compares. It is the same
 * argument as `db:check-sync`, which exists because a hand-sync promise lasted
 * exactly one migration.
 */

const HERE = fileURLToPath(new URL('.', import.meta.url));
const REPO = join(HERE, '..');
const GENERATED = join(REPO, 'src', 'app', 'core', 'common-passwords.ts');
const GENERATOR = join(REPO, 'scripts', 'generate-common-passwords.mjs');

/** Regenerates into a scratch copy of the target path and returns its content. */
function regenerate() {
  const committed = readFileSync(GENERATED, 'utf8');
  const backup = mkdtempSync(join(tmpdir(), 'trippy-pwlist-'));
  const stash = join(backup, 'committed.ts');
  writeFileSync(stash, committed, 'utf8');

  try {
    execFileSync(process.execPath, [GENERATOR], { cwd: REPO, stdio: 'pipe' });
    return readFileSync(GENERATED, 'utf8');
  } finally {
    // Always restore, including when the generator throws. A test that leaves a
    // half-written source file behind is worse than the drift it was checking.
    writeFileSync(GENERATED, committed, 'utf8');
  }
}

/**
 * Line endings normalised before comparing.
 *
 * Without this the check is environment-dependent in the worst direction: git
 * checks the file out with CRLF on Windows (measured: 5,743 of them) while the
 * generator writes LF, so it **failed locally and passed in CI**. A guard that
 * is red on the developer's machine and green on the server is worse than no
 * guard — it teaches people that its red means nothing.
 *
 * The subject here is the list's *content*, and content is what gets compared.
 */
const sameText = (value) => value.replace(/\r\n/g, '\n');

test('the committed list matches what the generator produces', () => {
  const committed = readFileSync(GENERATED, 'utf8');
  const fresh = regenerate();

  assert.equal(
    sameText(fresh),
    sameText(committed),
    'src/app/core/common-passwords.ts differs from what scripts/generate-common-passwords.mjs\n' +
      '    produces. Edit the GENERATOR and re-run `npm run gen:passwords` — hand edits to the\n' +
      '    output are silently reverted by the next regeneration.',
  );
});

test('the list is substantial enough to be worth a chunk', () => {
  // A regeneration that collapsed the list would still satisfy the equality
  // check above — the generator and its output would agree perfectly on almost
  // nothing. This is the assertion that notices.
  const entries = readFileSync(GENERATED, 'utf8').match(/^ {2}"/gm) ?? [];

  assert.ok(
    entries.length > 4000,
    `only ${entries.length} passwords in the list — expected thousands. A generator change that ` +
      'guts the list still keeps it in sync with itself, so equality alone cannot catch this.',
  );
});

test('the list is not imported eagerly, or it lands in the initial bundle', () => {
  // ~85 kB against ~23 kB of budget headroom. A static import anywhere in the
  // eager graph would blow the bundle budget, and the failure arrives as a build
  // warning nobody connects to this file.
  const source = readFileSync(join(REPO, 'src', 'app', 'core', 'pwned-password.ts'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n');

  assert.doesNotMatch(
    source,
    /^import .*common-passwords/m,
    'common-passwords is statically imported — it must be loaded with a dynamic import() so its ' +
      '~85 kB stays out of the initial bundle.',
  );
  assert.match(source, /await import\('\.\/common-passwords'\)/, 'the dynamic import is gone');
});
