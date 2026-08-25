#!/usr/bin/env node
/**
 * Regenerates `docs/build-log/README.md` — the index of the build log.
 *
 * The build log is append-only and long by design (203,629 chars on the day it
 * was split out of CLAUDE.md), so it needs a way in that is not scrolling.
 * The index is GENERATED rather than written because a hand-maintained index
 * of an append-only file is an index that silently stops being complete — the
 * same failure that made `audit/FINDINGS.md`'s narrative unreadable, one level
 * up.
 *
 * `scripts/claude-md-size.test.mjs` re-runs this and compares, so a committed
 * index that disagrees with the log fails `npm run test:scripts`.
 *
 * Every entry gets a row. There is no top-N, no truncation of the entry list
 * and no sampling: a bounded index over an unbounded file would read as
 * complete while hiding the tail, which is the one thing an index must never
 * do. Only the per-row TITLE is clipped, and clipping is visible (an ellipsis).
 */
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const DIR = join(HERE, '..', 'docs', 'build-log');
const TITLE_MAX = 116;

/** Entry heads are bold-led paragraphs; `##` headings are section breaks. */
export function indexOf(source) {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const start = lines.findIndex((l) => l.trim() === '---');
  const rows = [];
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i];
    const heading = /^## (.+)$/.exec(line);
    const entry = /^\*\*/.test(line) && (i === 0 || lines[i - 1].trim() === '');
    if (!heading && !entry) continue;
    rows.push({ line: i + 1, kind: heading ? 'heading' : 'entry', title: title(heading ? heading[1] : line) });
  }
  return rows;
}

function title(raw) {
  let t = raw
    .replace(/\*\*/g, '')
    .replace(/`/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  // Prefer the entry's own first sentence; these are written as headlines.
  const stop = t.search(/[.:](\s|$)/);
  if (stop > 24 && stop < TITLE_MAX) t = t.slice(0, stop);
  return t.length > TITLE_MAX ? `${t.slice(0, TITLE_MAX - 1).trimEnd()}…` : t;
}

export function render(files) {
  const eol = '\r\n';
  const out = [
    '# Build log index',
    '',
    '**Generated — do not edit.** Run `npm run build-log:index` after appending an entry;',
    '`npm run test:scripts` fails if this file disagrees with the log.',
    '',
    'Every entry in every log file has a row here. Line links open the entry on GitHub.',
    'The numbers inside entries are point-in-time and are not maintained — run `npm run state`',
    'for the current measured state.',
    '',
  ];
  let total = 0;
  for (const { name, rows } of files) {
    out.push(`## ${name}`, '');
    for (const r of rows) {
      total += r.kind === 'entry' ? 1 : 0;
      const link = `[L${r.line}](${name}#L${r.line})`;
      out.push(r.kind === 'heading' ? `- ${link} — **§ ${r.title}**` : `- ${link} — ${r.title}`);
    }
    out.push('');
  }
  out.push(`_${total} entries across ${files.length} log file(s)._`, '');
  return out.join(eol);
}

const files = readdirSync(DIR)
  .filter((f) => f.endsWith('.md') && f !== 'README.md')
  .sort()
  .map((name) => ({ name, rows: indexOf(readFileSync(join(DIR, name), 'utf8')) }));

if (process.argv[1] && process.argv[1].endsWith('gen-build-log-index.mjs')) {
  writeFileSync(join(DIR, 'README.md'), render(files), 'utf8');
  const n = files.reduce((a, f) => a + f.rows.filter((r) => r.kind === 'entry').length, 0);
  console.log(`docs/build-log/README.md — ${n} entries across ${files.length} file(s)`);
}

export const buildLogFiles = files;
