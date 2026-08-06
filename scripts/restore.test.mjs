// Unit tests for the pure parts of restore.mjs.
//
// The statement builder is the part where a bug is silent and destructive: a
// misaligned column list restores *wrong data* rather than failing, which is
// worse than not restoring at all.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { batchRows, buildInsert } from './restore.mjs';

test('buildInsert parameterises every value', () => {
  const statement = buildInsert('experiences', [{ id: 'a', name: "O'Brien's trip" }]);
  assert.equal(statement.text, 'insert into "experiences" ("id", "name") values ($1, $2)');
  assert.deepEqual(statement.values, ['a', "O'Brien's trip"]);
  // The quote survives as data, never as SQL.
  assert.ok(!statement.text.includes("O'Brien"));
});

test('buildInsert keeps columns aligned when a row omits a nullable field', () => {
  // The bug this exists for: taking columns from row 0 would give ["a","b"],
  // and row 2's single value would land in column "a" — a silent data
  // corruption that restores successfully.
  const statement = buildInsert('t', [{ a: 1, b: 2 }, { a: 3 }]);
  assert.deepEqual(statement.columns, ['a', 'b']);
  assert.equal(statement.text, 'insert into "t" ("a", "b") values ($1, $2), ($3, $4)');
  assert.deepEqual(statement.values, [1, 2, 3, null]);
});

test('buildInsert picks up a column that only a later row has', () => {
  const statement = buildInsert('t', [{ a: 1 }, { a: 2, late: 'x' }]);
  assert.deepEqual(statement.columns, ['a', 'late']);
  assert.deepEqual(statement.values, [1, null, 2, 'x']);
});

test('buildInsert preserves nulls rather than dropping them', () => {
  const statement = buildInsert('t', [{ a: null }]);
  assert.deepEqual(statement.values, [null]);
});

test('buildInsert returns null for an empty table', () => {
  assert.equal(buildInsert('t', []), null);
});

test('batchRows keeps each statement under the parameter limit', () => {
  // Postgres caps a statement at 65535 parameters; a 20-column table therefore
  // cannot insert more than ~3000 rows at once.
  const rows = Array.from({ length: 10000 }, (_, i) => ({ i }));
  const batches = batchRows(rows, 20, 60000);
  assert.ok(batches.every((batch) => batch.length * 20 <= 60000));
  assert.equal(batches.flat().length, 10000);
});

test('batchRows returns one batch when everything fits', () => {
  assert.equal(batchRows([{ a: 1 }, { a: 2 }], 1).length, 1);
});

test('batchRows handles an empty table', () => {
  assert.deepEqual(batchRows([], 5), []);
});

test('batchRows never produces a zero-row batch, even with absurd column counts', () => {
  const batches = batchRows([{ a: 1 }, { a: 2 }], 999999, 10);
  assert.ok(batches.every((batch) => batch.length >= 1));
  assert.equal(batches.flat().length, 2);
});
