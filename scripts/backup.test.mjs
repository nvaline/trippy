// Unit tests for the pure parts of backup.mjs.
//
// Run with `npm run test:scripts`. These cover the ordering and the
// completeness guard — the two places where a bug would be silent rather than
// loud. The connection half needs a live database and credentials, and is
// covered by the rehearsal in docs/backup-restore.md instead.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { backupDirName, quoteIdent, summarize, topologicalOrder } from './backup.mjs';

test('backupDirName is sortable and names its project', () => {
  const name = backupDirName('mbbgexgpxcljjukjkgav', new Date('2026-08-05T21:04:07.123Z'));
  assert.equal(name, 'mbbgexgpxcljjukjkgav_2026-08-05_21-04-07');
});

test('backupDirName sorts lexically in time order', () => {
  const earlier = backupDirName('ref', new Date('2026-08-05T09:00:00Z'));
  const later = backupDirName('ref', new Date('2026-08-05T11:00:00Z'));
  assert.ok(earlier < later);
});

test('topologicalOrder puts referenced tables before the tables that need them', () => {
  const tables = ['expense_splits', 'expenses', 'experiences'];
  const dependencies = [
    { table: 'expenses', references: 'experiences' },
    { table: 'expense_splits', references: 'expenses' },
  ];
  const { ordered, cyclic } = topologicalOrder(tables, dependencies);

  assert.ok(ordered.indexOf('experiences') < ordered.indexOf('expenses'));
  assert.ok(ordered.indexOf('expenses') < ordered.indexOf('expense_splits'));
  assert.deepEqual(cyclic, []);
});

test('topologicalOrder keeps every table exactly once', () => {
  const tables = ['a', 'b', 'c', 'd'];
  const { ordered } = topologicalOrder(tables, [
    { table: 'b', references: 'a' },
    { table: 'c', references: 'a' },
    { table: 'd', references: 'c' },
  ]);
  assert.equal(ordered.length, 4);
  assert.deepEqual([...ordered].sort(), tables);
});

test('topologicalOrder ignores self-references', () => {
  // comments.parent_id -> comments is a within-table ordering problem, not a
  // between-table one; treating it as a dependency would report a false cycle.
  const { ordered, cyclic } = topologicalOrder(
    ['comments'],
    [{ table: 'comments', references: 'comments' }],
  );
  assert.deepEqual(ordered, ['comments']);
  assert.deepEqual(cyclic, []);
});

test('topologicalOrder reports a genuine cycle instead of dropping tables', () => {
  const { ordered, cyclic } = topologicalOrder(
    ['x', 'y'],
    [
      { table: 'x', references: 'y' },
      { table: 'y', references: 'x' },
    ],
  );
  // Both still present — a backup that quietly skipped a table would be worse
  // than one that names the problem.
  assert.deepEqual([...ordered].sort(), ['x', 'y']);
  assert.deepEqual(cyclic, ['x', 'y']);
});

test('topologicalOrder ignores references to tables outside the set', () => {
  // auth.users is referenced constantly and is deliberately not backed up.
  const { ordered } = topologicalOrder(['profiles'], [
    { table: 'profiles', references: 'users' },
  ]);
  assert.deepEqual(ordered, ['profiles']);
});

test('summarize counts tables and rows', () => {
  const summary = summarize({ tables: { experiences: 3, expenses: 12 } });
  assert.equal(summary.tableCount, 2);
  assert.equal(summary.rowCount, 15);
  assert.deepEqual(summary.warnings, []);
});

test('summarize warns when nothing at all was captured', () => {
  // The failure this exists for: wrong schema or revoked grants produce a
  // "successful" run that wrote nothing, indistinguishable from a new project.
  const summary = summarize({ tables: {} });
  assert.equal(summary.empty, true);
  assert.equal(summary.warnings.length, 1);
  assert.match(summary.warnings[0], /no tables/);
});

test('summarize warns when every table is empty', () => {
  const summary = summarize({ tables: { experiences: 0, expenses: 0 } });
  assert.equal(summary.warnings.length, 1);
  assert.match(summary.warnings[0], /right project/);
});

test('quoteIdent quotes ordinary identifiers and refuses odd ones', () => {
  assert.equal(quoteIdent('experience_members'), '"experience_members"');
  assert.throws(() => quoteIdent('users; drop table experiences'), /suspicious identifier/);
  assert.throws(() => quoteIdent('"quoted"'), /suspicious identifier/);
});
