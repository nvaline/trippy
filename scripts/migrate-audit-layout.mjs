#!/usr/bin/env node
// One-shot migration of the audit/ layout. Run once, verified, then deleted.
//
// The constraint that shapes this: the ledger's entire value is continuity, so
// the migration must prove it changed nothing about *findings* while moving the
// files they cite. It therefore snapshots the finding set before, performs the
// moves with `git mv` (preserving history), rewrites every citation, and
// re-derives the finding set after — refusing to leave the tree changed if the
// two differ.
//
// Usage:  node scripts/migrate-audit-layout.mjs [--dry-run]

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';

const DRY = process.argv.includes('--dry-run');
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });

/** Which lane produced each report. Derived from the ledger's round headings. */
const REPORT_LANE = {
  '2026-08-02-audit.md': 'core',
  '2026-08-02-audit-2.md': 'core',
  '2026-08-02-audit-3.md': 'core',
  '2026-08-03-audit.md': 'core',
  '2026-08-03-docs.md': 'docs',
  '2026-08-03-ux.md': 'ux',
  '2026-08-03-collab.md': 'collab',
  '2026-08-03-auth.md': 'auth',
  '2026-08-03-auth-2.md': 'auth',
};

/**
 * Permanent, re-runnable, part of the regression contract. Everything else in
 * audit/probes/ is one-shot evidence: kept for provenance, never re-run.
 *
 * baseline.mjs is included deliberately — it currently lives in scripts/,
 * away from every other probe, which is the wrong way round: the durable
 * asset sat with the tooling while the disposable evidence sat in the record.
 */
const SUITES = {
  'scripts/audit-probes/baseline.mjs': 'audit/probes/suites/baseline.mjs',
  'audit/probes/2026-08-03-auth.mjs': 'audit/probes/suites/auth.mjs',
  'audit/probes/2026-08-03-password-change.mjs': 'audit/probes/suites/password-change.mjs',
  'audit/probes/2026-08-03-reset-enumeration.mjs': 'audit/probes/suites/reset-enumeration.mjs',
};

/** One-shot evidence -> the lane whose run produced it. */
function archiveLane(name) {
  if (name.startsWith('2026-08-03-collab-')) return 'collab';
  if (name === 'r9-scratch.mjs') return 'auth';
  if (name.includes('round3') || name.includes('round4')) return 'core';
  return null;
}

// ---------------------------------------------------------------- snapshot
/** The invariant: id -> status, exactly as the ledger declares it. */
function findingSet() {
  const out = execFileSync('node', ['scripts/check-ledger.mjs'], { encoding: 'utf8' });
  const rows = new Map();
  for (const line of readFileSync('audit/FINDINGS.md', 'utf8').split('\n')) {
    const m = line.match(/^\|\s*(F-\d{3})\s*\|/);
    if (!m) continue;
    const cells = line.replace(/\\\|/g, ' ').split('|').slice(1, -1).map((c) => c.trim());
    if ((cells.length === 7 || cells.length === 8) && /^\d{4}-\d{2}-\d{2}$/.test(cells.at(-1))) {
      rows.set(m[1], cells.at(-2));
    }
  }
  return { rows, summary: out.trim().split('\n')[0] };
}

const before = findingSet();
console.log(`before: ${before.rows.size} findings\n        ${before.summary}`);

// -------------------------------------------------------------------- moves
const moves = [];
for (const [from, to] of Object.entries(SUITES)) {
  if (existsSync(from)) moves.push([from, to]);
}
for (const name of existsSync('audit/probes') ? readdirSync('audit/probes') : []) {
  if (!name.endsWith('.mjs')) continue;
  const from = `audit/probes/${name}`;
  if (SUITES[from]) continue;
  const lane = archiveLane(name);
  if (!lane) {
    console.error(`refusing: audit/probes/${name} is neither a known suite nor classifiable as archive`);
    process.exit(1);
  }
  moves.push([from, `audit/probes/archive/${lane}/${name}`]);
}
for (const [name, lane] of Object.entries(REPORT_LANE)) {
  if (existsSync(`audit/${name}`)) moves.push([`audit/${name}`, `audit/reports/${lane}/${name}`]);
}

console.log(`\n${moves.length} moves:`);
for (const [from, to] of moves) console.log(`  ${from}\n    -> ${to}`);

if (DRY) {
  console.log('\nDRY RUN: nothing moved, nothing rewritten.');
  process.exit(0);
}

for (const [from, to] of moves) {
  mkdirSync(to.slice(0, to.lastIndexOf('/')), { recursive: true });
  git('mv', from, to);
}

// ------------------------------------------------------------- citations
// Every place a moved path is named, in prose or code. Longest-first so that
// `audit/probes/x.mjs` is rewritten before a bare `x.mjs` rule could touch it.
const rewrites = moves
  .map(([from, to]) => [from, to])
  .sort((a, b) => b[0].length - a[0].length);

const TEXT_GLOBS = [
  'CLAUDE.md',
  'package.json',
  'scripts/audit-probe.mjs',
  'scripts/check-ledger.mjs',
  ...readdirSync('audit').filter((f) => f.endsWith('.md')).map((f) => `audit/${f}`),
  ...readdirSync('audit/reports', { recursive: true })
    .filter((f) => String(f).endsWith('.md'))
    .map((f) => `audit/reports/${f}`.replace(/\\/g, '/')),
  ...readdirSync('.claude/agents').map((f) => `.claude/agents/${f}`),
];

let rewritten = 0;
for (const file of TEXT_GLOBS) {
  if (!existsSync(file)) continue;
  const original = readFileSync(file, 'utf8');
  let next = original;
  for (const [from, to] of rewrites) {
    next = next.split(from).join(to);
    // Bare filename citations: `2026-08-03-auth.md`, `2026-08-02-round3.mjs`.
    const bare = from.slice(from.lastIndexOf('/') + 1);
    const bareTo = to.slice(to.lastIndexOf('/') + 1);
    if (bare !== bareTo) next = next.split('`' + bare + '`').join('`' + bareTo + '`');
  }
  if (next !== original) {
    writeFileSync(file, next);
    rewritten++;
  }
}
console.log(`\nrewrote citations in ${rewritten} files`);

// ---------------------------------------------------------------- verify
const after = findingSet();
const problems = [];
if (after.rows.size !== before.rows.size) {
  problems.push(`finding count changed: ${before.rows.size} -> ${after.rows.size}`);
}
for (const [id, status] of before.rows) {
  if (!after.rows.has(id)) problems.push(`${id} disappeared`);
  else if (after.rows.get(id) !== status) {
    problems.push(`${id} status changed: ${status} -> ${after.rows.get(id)}`);
  }
}
for (const id of after.rows.keys()) if (!before.rows.has(id)) problems.push(`${id} appeared`);

if (problems.length) {
  console.error('\nMIGRATION CHANGED FINDINGS — this must not happen:');
  for (const p of problems) console.error(`  ${p}`);
  console.error('\nThe tree is dirty. `git checkout .` and `git clean -fd audit` to undo.');
  process.exit(1);
}

console.log(`after:  ${after.rows.size} findings, identical ids and statuses`);
console.log(`        ${after.summary}`);
