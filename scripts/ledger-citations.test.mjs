import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Every path an OPEN ledger row cites must still exist (2026-08-28).
 *
 * `audit/FINDINGS.md`'s open rows are what any triage reads first, and their
 * `Where` column is the only thing that turns a row into somewhere to look. A
 * citation that no longer resolves costs the next reader the search, and worse,
 * it is indistinguishable from a finding whose subject was deleted — which
 * reads as "probably fixed" and is how a row gets skipped.
 *
 * This has now rotted three times. F-079: four rows cited `schema.sql` lines
 * that pointed at unrelated SQL a day later, which is why the file's header
 * tells SQL citations to name the object instead. #126 repaired two rows by
 * hand. Then `691d5f7` reorganised `src/app/experiences/` by feature, moved 245
 * files, and broke five open rows at once (F-056, F-066, F-159, F-291, F-292) —
 * because the ledger's rule exempted TypeScript on the reasoning that it "moves
 * less". It does move less, and then it all moves on one afternoon.
 *
 * Scope, deliberately narrow:
 *
 * - **Open and regressed rows only.** A `fixed` row citing a since-deleted file
 *   is correct history, not rot — the whole point of a fix is that its subject
 *   can go away. Bounding it here is what keeps this from becoming a demand
 *   that history stay editable.
 * - **Paths only**, not line numbers. Nothing can check that `:617` is still
 *   the right line, and a guard that pretends to would be worse than none.
 * - Everything after `(was cited as` is the repair trail — the convention #126
 *   started and the 2026-08-28 sweep followed — so it is *expected* to name
 *   dead paths and is cut before parsing.
 * - `git show <sha>:path` cites a path inside a commit, which is exactly how
 *   you cite something deliberately gone. Skipped, and counted out loud.
 *
 * Guard-the-guard: broken toward finding nothing, this file would demand
 * nothing and pass forever, which is the failure mode every guard here shares.
 * The last test asserts the parse still finds rows, still finds citations, and
 * still finds them across more than one row.
 */

const HERE = fileURLToPath(new URL('.', import.meta.url));
const ROOT = join(HERE, '..');
const LEDGER = join(ROOT, 'audit', 'FINDINGS.md');

/** Rows whose citations must resolve: the ones a triage acts on. */
const LIVE_STATUSES = new Set(['open', 'regressed']);

/** A citation is repo-relative if it starts with one of the repo's own roots. */
const REPO_ROOT_DIRS = /^(src|scripts|supabase|docs|audit|public|design|\.github|\.claude)\//;

function parseLedger(text) {
  const rows = [];
  for (const line of text.split(/\r?\n/)) {
    if (!/^\| F-\d+ \|/.test(line)) continue;
    // Split on UNESCAPED pipes only. Eight rows carry a \| inside a code span
    // (`error.message \|\|`, and seven like it); a naive split reads those as
    // column boundaries and then takes the wrong cell as the status, which is
    // the quiet-wrong-answer failure this guard is supposed to be immune to.
    const cells = line.split(/(?<!\\)\|/);
    // 9 cells plus the empty strings either side of the leading/trailing pipe.
    assert.equal(cells.length, 11, `${cells[1].trim()}: unexpected column count ${cells.length}`);
    rows.push({ id: cells[1].trim(), where: cells[7], status: cells[8].trim() });
  }
  return rows;
}

/** The cited paths in one `Where` cell, with the two documented exclusions. */
export function citedPaths(where) {
  const trail = where.indexOf('(was cited as');
  const live = trail === -1 ? where : where.slice(0, trail);
  const skipped = [];
  const paths = [];
  for (const [, span] of live.matchAll(/`([^`]+)`/g)) {
    if (span.includes('git show ')) {
      skipped.push(span);
      continue;
    }
    // Cut at the first line reference or trailing prose: `path.ts:1-2`,
    // `schema.sql` (`policy`), `path.ts:12,18`.
    const path = span.split(/[:\s(]/)[0].replace(/[.,;]+$/, '');
    if (REPO_ROOT_DIRS.test(path)) paths.push(path);
  }
  return { paths, skipped };
}

const rows = parseLedger(readFileSync(LEDGER, 'utf8'));
const live = rows.filter((r) => LIVE_STATUSES.has(r.status));

test('every path cited by an open ledger row still exists', () => {
  const broken = [];
  for (const row of live) {
    for (const path of citedPaths(row.where).paths) {
      if (!existsSync(join(ROOT, path))) broken.push(`${row.id} cites ${path}`);
    }
  }
  assert.deepEqual(
    broken,
    [],
    `open ledger rows cite paths that no longer exist:\n  ${broken.join('\n  ')}\n\n` +
      `Repair the Where column and keep the old citation as "(was cited as \`…\`)" — do NOT\n` +
      `exempt the row. If the subject genuinely no longer exists, the row is not open.`,
  );
});

test('the skipped citations are named, never silently dropped', () => {
  // An exemption needs a ceiling and a reason. This one has both: only
  // `git show <sha>:path` spans are skipped, and they are printed so a growing
  // set is visible rather than absorbed.
  const skipped = live.flatMap((r) => citedPaths(r.where).skipped.map((s) => `${r.id}: ${s}`));
  assert.ok(
    skipped.length <= 3,
    `more historical (git show) citations than expected — ${skipped.length}:\n  ${skipped.join('\n  ')}\n` +
      `Raise this ceiling deliberately, or the exemption is unbounded.`,
  );
  if (skipped.length) console.log(`  (skipped ${skipped.length} historical citation(s): ${skipped.join('; ')})`);
});

test('guard the guard: the parse still finds rows and citations', () => {
  assert.ok(rows.length > 300, `parsed only ${rows.length} ledger rows — the table format changed`);
  assert.ok(live.length > 10, `parsed only ${live.length} open rows — the status column moved`);
  const withPaths = live.filter((r) => citedPaths(r.where).paths.length > 0);
  assert.ok(
    withPaths.length > 10,
    `only ${withPaths.length} open rows yielded a repo-relative path — broken toward finding ` +
      `nothing, this guard demands nothing and passes forever`,
  );
  // And it must actually resolve them: a path matcher that matched nothing real
  // would satisfy the count above with garbage.
  assert.ok(
    citedPaths(' `src/app/app.config.ts` ').paths.includes('src/app/app.config.ts'),
    'the extractor no longer recognises a plain repo-relative path',
  );
});
