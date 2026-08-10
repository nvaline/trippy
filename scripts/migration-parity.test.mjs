import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The parity check's own invariants (F-170).
 *
 * The check itself needs database passwords and so cannot run in CI. These can:
 * they pin the two properties that make it worth trusting, both of which are
 * easy to lose in a refactor and impossible to notice afterwards.
 */

const HERE = fileURLToPath(new URL('.', import.meta.url));
const source = readFileSync(join(HERE, 'check-migration-parity.mjs'), 'utf8');

/**
 * The source with comments removed.
 *
 * The link assertion below failed on its first run against a correct script,
 * because the script *explains* in prose why it does not read the link — and a
 * scan of raw text cannot tell an explanation from an instruction. A guard that
 * punishes documentation is worse than no guard.
 */
const code = source
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .split('\n')
  .filter((line) => !line.trim().startsWith('//'))
  .join('\n');

test('both projects are named by constant', () => {
  // The whole point is comparing BOTH. A version that reads the linked project
  // could only ever answer for one, which is what db:status already does and
  // why nothing noticed production drifting.
  assert.match(source, /iyajwrexifaeqqnkepvy/, 'dev ref is not named');
  assert.match(source, /mbbgexgpxcljjukjkgav/, 'production ref is not named');
});

test('it never reads the link, so no global state can retarget it', () => {
  // `supabase/.temp/project-ref` and the pooler URL are global state that
  // db:push and db:status deliberately follow. This must not: a check you can
  // point at the wrong database by having linked something earlier is a check
  // that will eventually lie about production.
  assert.doesNotMatch(code, /project-ref/, 'reads the linked project ref');
  assert.doesNotMatch(code, /pooler-url/, 'reads the linked pooler URL');
});

test('it fails loudly rather than reporting drift as a warning', () => {
  // A check that drifts to exit 0 stops being a check. This is the one line
  // that makes it usable as a gate before a deploy.
  assert.match(source, /process\.exit\(1\)/, 'no non-zero exit on drift');
});

test('it reports migrations a database has and the repo does not', () => {
  // The direction nobody looks. A version applied to a project but absent from
  // version control means SQL was run by hand — the F-176/F-177 shape, which no
  // amount of local checking would ever surface.
  assert.match(source, /UNKNOWN/, 'only checks one direction');
});
