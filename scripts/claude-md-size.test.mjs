import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { render, buildLogFiles } from './gen-build-log-index.mjs';

/**
 * `CLAUDE.md` is loaded into every session on both machines. This keeps it that
 * size (CM-01/CM-02, see `docs/claude-md-restructure.md`).
 *
 * It reached **263,773 chars — about 66k tokens per session** — by growing
 * ~20k chars a day: 77% of it was one append-only feature log, and the section
 * boundary after `## Edge Functions` had silently broken so that 191k chars of
 * unrelated entries sat beneath a heading claiming to be about Edge Functions.
 * Nothing noticed for two weeks, because nothing read this file mechanically.
 *
 * That is the same failure `audit/FINDINGS.md` hit one level down at 4,687
 * lines, and the reason recorded there is the one that matters: an instruction
 * to read a file that has become impossible to read degrades **silently**. A
 * ceiling is the only thing that converts it into a build failure.
 *
 * Measured LF-NORMALIZED, deliberately. This repo checks out CRLF on Windows
 * and LF on the Mac, so the raw char count differs by one per line between the
 * two machines (263,773 vs 260,459 on the day this was written) — a ceiling
 * tuned on either would be a different rule on the other. The harness counts
 * on-disk chars, so the Windows number is the LF number plus the line count;
 * the ceilings here are set with enough room that the difference never decides
 * a run.
 *
 * What this does NOT check: whether the prose is TRUE. That is
 * `trippy-docs-auditor`'s lane, and no size guard substitutes for it.
 */

const HERE = fileURLToPath(new URL('.', import.meta.url));
const ROOT = join(HERE, '..');
const CLAUDE = join(ROOT, 'CLAUDE.md');

/** LF-normalized, per the header. */
const source = readFileSync(CLAUDE, 'utf8').replace(/\r\n/g, '\n');

/**
 * The CEILING ratchets down and never up; the file itself moves either way
 * beneath it (46,346 after CM-04, then back to 46,562 as CM-05 and CM-07 added
 * pointer-table rows).
 *
 * **45,000 was the original target and is retired.** CM-06 was supposed to reach
 * it by moving the hand-written measurements to `docs/STATE.md` — but CM-01's
 * measurement pattern-ban had already removed them, so there was nothing left
 * for it to take out. Do not drop this to 45,000: it fails immediately, for a
 * reason recorded in `docs/claude-md-restructure.md` under "One correction".
 */
const MAX_CHARS = 48_000;

/**
 * No single section may dominate. This is what would have caught the broken
 * `Edge Functions` boundary on the day it broke rather than 191k chars later.
 */
const MAX_SECTION_CHARS = 8_000;

/**
 * Sections over the cap TODAY, with the size they may not exceed and the phase
 * that retires them. Declared rather than silently tolerated: an undeclared
 * exemption is indistinguishable from a rule that was never enforced.
 */
const OVERSIZED = new Map([]);

// Empty since CM-04: both entries retired themselves, the test below naming the
// phase that did it. It is dormant while the map is empty, by design — it exists
// to stop the NEXT exemption outliving its reason.

/**
 * Point-in-time measurements belong in the build log (per entry) or, once CM-06
 * lands, in the generated `docs/STATE.md`. Written here they are stale within a
 * commit and, worse, believed — this file's own retired policy said exactly
 * that ("worthless once stale; delete rather than leave them to be believed")
 * and went unenforced for weeks.
 *
 * Pattern-specific, never a blanket digit ban: CLAUDE.md legitimately carries
 * `300 credits`, `500 MB`, `30 per 5 minutes`, `3 published production deploys`.
 */
const MEASUREMENT_PATTERNS = [
  [/\b\d[\d,]* specs\b/, 'a spec count'],
  [/\b\d[\d,]* script tests\b/, 'a script-test count'],
  [/\bkB (?:raw|transfer)\b/, 'a bundle size'],
  [/\bmigrations? ahead\b/, 'a dev/production migration lead'],
  [/\b\d[\d,]* TOC entries\b/, 'a backup dump measurement'],
  [/\b\d+ columns, \d+ policies\b/, 'a db:check-live reading'],
  [/\b\d+\/\d+ both ways\b/, 'a db:check-parity reading'],
  [/check-ledger \(\d+ findings\)/, 'a ledger finding count'],
];

/**
 * Lines exempt from the rule above, quoted exactly. Each one records what a
 * PAST decision was verified against, which does not rot the way a claim about
 * the current tree does — the numbers are part of the argument, not a status.
 */
const MEASUREMENT_EXEMPT = [
  'risk being taken; it was accepted only after lint, both typechecks, 92 script tests, 754 specs and',
];

function sections(text) {
  const out = [];
  for (const part of text.split(/(?=^## )/m)) {
    const heading = /^## (.+)$/m.exec(part);
    out.push({ title: heading ? heading[1].trim() : '(preamble)', chars: part.length });
  }
  return out;
}

const parsed = sections(source);

test('the parse found the sections that obviously exist', () => {
  // Guards the guard. A parse that breaks the other way sees one giant section
  // and fails loudly; a parse that sees nothing demands nothing and passes
  // forever, which is the direction that costs weeks (the policyless-tables
  // lesson).
  const titles = parsed.map((s) => s.title);
  for (const expected of ['App concept', 'Common commands', 'Open decisions', 'Auditing']) {
    assert.ok(titles.includes(expected), `"## ${expected}" is in CLAUDE.md but the parse missed it`);
  }
  assert.ok(parsed.length >= 10, `only ${parsed.length} sections parsed — the heading pattern is wrong`);
  assert.equal(
    parsed.reduce((a, s) => a + s.chars, 0),
    source.length,
    'the sections do not account for the whole file — the split dropped text',
  );
});

test('CLAUDE.md stays under the ceiling', () => {
  const lines = source.split('\n').length;
  assert.ok(
    source.length <= MAX_CHARS,
    `CLAUDE.md is ${source.length.toLocaleString()} chars (LF-normalized; ~${(
      source.length + lines
    ).toLocaleString()} on a CRLF checkout), over the ${MAX_CHARS.toLocaleString()} ceiling.\n` +
      `    It is loaded into every session on both machines, so this is a context budget, not tidiness.\n` +
      `    A feature entry belongs in docs/build-log/YYYY-MM.md (then: npm run build-log:index).\n` +
      `    Design rationale for one surface belongs in docs/areas/<area>.md, rewritten in place.\n` +
      `    Only a new CROSS-CUTTING invariant belongs here. See docs/claude-md-restructure.md.`,
  );
});

test('no single section dominates the file', () => {
  for (const { title, chars } of parsed) {
    const exemption = OVERSIZED.get(title);
    if (exemption) {
      assert.ok(
        chars <= exemption.max,
        `"## ${title}" is ${chars.toLocaleString()} chars, over its declared ${exemption.max.toLocaleString()} ` +
          `ratchet. It is already an exemption from the ${MAX_SECTION_CHARS.toLocaleString()} cap and must ` +
          `not grow further; ${exemption.retiredBy} removes it.`,
      );
      continue;
    }
    assert.ok(
      chars <= MAX_SECTION_CHARS,
      `"## ${title}" is ${chars.toLocaleString()} chars, over the ${MAX_SECTION_CHARS.toLocaleString()} ` +
        `per-section cap.\n    A section growing without bound is how the last one reached 191,010 chars ` +
        `under a heading about something else.\n    Split it, or move the narrative to docs/areas/.`,
    );
  }
});

test('every oversized-section exemption is still needed', () => {
  // An exemption that no longer applies is a rule nobody removed. Without this
  // the two below outlive CM-04 and quietly re-permit 13k sections forever.
  for (const [title, { max, retiredBy }] of OVERSIZED) {
    const section = parsed.find((s) => s.title === title);
    assert.ok(section, `"## ${title}" has a size exemption but no longer exists — delete the exemption`);
    assert.ok(
      section.chars > MAX_SECTION_CHARS,
      `"## ${title}" is now ${section.chars.toLocaleString()} chars, under the cap. ${retiredBy} is done — ` +
        `delete its entry from OVERSIZED (its ratchet is ${max.toLocaleString()}).`,
    );
  }
});

test('CLAUDE.md carries no point-in-time measurements', () => {
  const lines = source.split('\n');
  for (const [index, line] of lines.entries()) {
    if (MEASUREMENT_EXEMPT.includes(line.trim())) continue;
    for (const [pattern, what] of MEASUREMENT_PATTERNS) {
      assert.ok(
        !pattern.test(line),
        `CLAUDE.md:${index + 1} carries ${what}, which is stale the moment the next commit lands:\n` +
          `      ${line.trim()}\n` +
          `    Measurements belong to the build-log entry that made them, or to the generated docs/STATE.md.`,
      );
    }
  }
});

test('every measurement exemption still matches a line', () => {
  const lines = source.split('\n').map((l) => l.trim());
  for (const exempt of MEASUREMENT_EXEMPT) {
    assert.ok(
      lines.includes(exempt),
      `a measurement exemption matches nothing any more — delete it:\n      ${exempt}`,
    );
  }
});

test('every docs path CLAUDE.md names exists', () => {
  // Dangling half of the biconditional. A pointer to a file that is not there
  // is worse than no pointer: it reads as though the content was preserved.
  const named = new Set([...source.matchAll(/`(docs\/[\w./-]+\.md)`/g)].map((m) => m[1]));
  for (const path of named) {
    if (path.includes('YYYY')) continue; // the append-target pattern, not a file
    assert.ok(existsSync(join(ROOT, path)), `CLAUDE.md names ${path}, which does not exist`);
  }
  assert.ok(named.size >= 3, `only ${named.size} docs pointers found — the pointer pattern is wrong`);
});

test('every finding id CLAUDE.md cites exists in the ledger', () => {
  // House rules point at their evidence by `F-nnn`, because the rules are
  // PARAPHRASES and searching their own wording mostly does not hit — that was
  // F-303, and the claim it replaced ("the bold phrase is the search key") held
  // for 9 of 34 rules while reading as though it held for all of them.
  //
  // A pointer that resolves to nothing fails the way the old one did: silently,
  // and looking like absence of evidence rather than a broken reference.
  const ledger = readFileSync(join(ROOT, 'audit', 'FINDINGS.md'), 'utf8');
  const cited = new Set([...source.matchAll(/\bF-(\d{3})\b/g)].map((m) => m[1]));
  for (const id of cited) {
    assert.ok(
      new RegExp(`^\\|\\s*F-${id}\\s*\\|`, "m").test(ledger),
      `CLAUDE.md cites F-${id}, which has no row in audit/FINDINGS.md`,
    );
  }
  assert.ok(cited.size >= 8, `only ${cited.size} finding ids found — the pattern is wrong`);
});

test('every skill CLAUDE.md names exists', () => {
  // Same dangling-pointer rule as the docs paths above. A skill is invoked by
  // name, so a pointer at one that was renamed or never written fails at the
  // moment someone needs it, silently, with no build ever complaining.
  const named = new Set(
    [...source.matchAll(/the \*\*`([\w-]+)`\*\* skill/g)].map((m) => m[1]),
  );
  for (const name of named) {
    assert.ok(
      existsSync(join(ROOT, '.claude', 'skills', name, 'SKILL.md')),
      `CLAUDE.md names the ${name} skill, but .claude/skills/${name}/SKILL.md does not exist`,
    );
  }
  assert.ok(named.size >= 3, `only ${named.size} skill pointers found — the pattern is wrong`);
});

test('CLAUDE.md points at the build-log index', () => {
  // Orphan half of the biconditional: a log nothing points at is a file
  // nobody opens.
  //
  // This one assertion is the WHOLE of that half, deliberately. A first
  // version also looped over docs/build-log/*.md requiring each filename to
  // appear in the index — and a mutation proved it could not fail: the index
  // links every entry by filename, so deleting a log file’s own heading left
  // hundreds of rows still naming it. The case it was reaching for — a log
  // file nobody indexed — is already caught, strictly better, by the
  // regenerate-and-compare below, which reads the directory itself.
  //
  // An assertion that can only pass is worse than no assertion, because it
  // reads as coverage.
  assert.ok(
    source.includes('docs/build-log/README.md'),
    'CLAUDE.md does not point at the build-log index (docs/build-log/README.md)',
  );
});

test('the committed build-log index matches the log', () => {
  // Regenerate and compare, the `common-passwords` pattern: proves the
  // committed artifact was not hand-edited and has not fallen behind an append.
  const committed = readFileSync(join(ROOT, 'docs', 'build-log', 'README.md'), 'utf8');
  assert.equal(
    committed.replace(/\r\n/g, '\n'),
    render(buildLogFiles).replace(/\r\n/g, '\n'),
    'docs/build-log/README.md is stale — run: npm run build-log:index',
  );
});
