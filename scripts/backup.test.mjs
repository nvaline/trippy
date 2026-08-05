// Unit tests for the pure parts of backup-common.mjs.
//
// Run with `npm run test:scripts`. The dump/restore machinery is verified
// differently and more convincingly: by the rehearsal itself, which restores
// a real production dump into dev and checks every table's row count. These
// cover the retention policy and the comparisons — the logic that decides
// what gets deleted and what counts as a verified restore.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pruneList, diffCounts, secretsFromEnvAudit, timestamp } from './backup-common.mjs';

const DAY = 24 * 60 * 60 * 1000;
const now = new Date('2026-08-05T12:00:00Z');
const daysAgo = (n) => now.getTime() - n * DAY;

test('pruneList keeps everything from the last 14 days', () => {
  const files = [0, 1, 5, 13, 14].map((d) => ({ name: `d${d}.dump`, mtime: daysAgo(d) }));
  assert.deepEqual(pruneList(files, now), []);
});

test('pruneList thins 14-to-56-day-old dumps to the newest per ISO week', () => {
  // Three dumps in one old week: only the newest of that week survives. Two
  // recent files plus that survivor occupy the keep-newest-3 floor, so the
  // floor doesn't reach into the old week and mask the thinning under test.
  const files = [
    { name: 'recent1.dump', mtime: daysAgo(1) },
    { name: 'recent2.dump', mtime: daysAgo(2) },
    { name: 'wk-mon.dump', mtime: daysAgo(30) },
    { name: 'wk-tue.dump', mtime: daysAgo(29) },
    { name: 'wk-wed.dump', mtime: daysAgo(28) },
  ];
  assert.deepEqual(pruneList(files, now).sort(), ['wk-mon.dump', 'wk-tue.dump']);
});

test('pruneList drops dumps older than 8 weeks', () => {
  const files = [
    { name: 'new1.dump', mtime: daysAgo(1) },
    { name: 'new2.dump', mtime: daysAgo(2) },
    { name: 'new3.dump', mtime: daysAgo(3) },
    { name: 'ancient.dump', mtime: daysAgo(90) },
  ];
  assert.deepEqual(pruneList(files, now), ['ancient.dump']);
});

test('pruneList never deletes the newest three, whatever their age', () => {
  // The gap-in-running case: nothing for months must not prune the only
  // backups that exist.
  const files = [
    { name: 'old1.dump', mtime: daysAgo(100) },
    { name: 'old2.dump', mtime: daysAgo(120) },
    { name: 'old3.dump', mtime: daysAgo(140) },
    { name: 'old4.dump', mtime: daysAgo(160) },
  ];
  assert.deepEqual(pruneList(files, now), ['old4.dump']);
});

test('diffCounts reports mismatches, missing tables, and unexpected tables', () => {
  const expected = { 'public.expenses': 10, 'public.media': 5, 'auth.users': 3 };
  const actual = { 'public.expenses': 10, 'public.media': 4, 'public.reactions': 7 };
  const problems = diffCounts(expected, actual);
  assert.equal(problems.length, 3);
  assert.match(problems.join('\n'), /auth\.users: expected 3, table missing/);
  assert.match(problems.join('\n'), /public\.media: expected 5, found 4/);
  assert.match(problems.join('\n'), /public\.reactions: not in the manifest/);
});

test('diffCounts is empty when the counts agree', () => {
  const counts = { 'public.expenses': 10, 'auth.users': 3 };
  assert.deepEqual(diffCounts(counts, { ...counts }), []);
});

test('secretsFromEnvAudit parses KEY=value lines and strips quotes', () => {
  const secrets = secretsFromEnvAudit('A_KEY=plain\nB_KEY="quoted"\n# comment\nnot a line\nC_KEY=\n');
  assert.equal(secrets.A_KEY, 'plain');
  assert.equal(secrets.B_KEY, 'quoted');
  assert.equal(secrets.C_KEY, '');
  assert.equal(Object.keys(secrets).length, 3);
});

test('timestamp is filename-safe and second-precise', () => {
  assert.equal(timestamp(new Date('2026-08-05T07:08:09.123Z')), '20260805T070809Z');
});
