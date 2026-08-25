// Unit tests for the pure parts of backup-common.mjs.
//
// Run with `npm run test:scripts`. The dump/restore machinery is verified
// differently and more convincingly: by the rehearsal itself, which restores
// a real production dump into dev and checks every table's row count. These
// cover the retention policy and the comparisons — the logic that decides
// what gets deleted and what counts as a verified restore.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  pruneList,
  diffCounts,
  secretsFromEnvAudit,
  timestamp,
  declaredGrantStatements,
  declaredAbsentPrivileges,
  guardedObjects,
} from './backup-common.mjs';
import { readFileSync } from 'node:fs';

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

// --- F-215: the privileges a restore silently drops ------------------------

test('declaredGrantStatements keeps order and normalises whitespace', () => {
  const sql = [
    'create table foo (id uuid);',
    'revoke select on table public.profiles from anon, authenticated;',
    'grant select (id, display_name)',
    '  on table public.profiles to authenticated;',
  ].join('\n');

  assert.deepEqual(declaredGrantStatements(sql), [
    'revoke select on table public.profiles from anon, authenticated;',
    'grant select (id, display_name) on table public.profiles to authenticated;',
  ]);
});

test('declaredGrantStatements never matches a keyword inside a quoted identifier (F-279)', () => {
  // The real breakage: `create policy "members can revoke invites"` — the word
  // sits inside a POLICY NAME, and the unanchored extractor started a
  // "statement" at it, yielding `revoke invites" on experience_invites …`,
  // which Postgres rejects as an unterminated quoted identifier. It killed the
  // 2026-08-14 rehearsal MID-RESTORE, leaving dev holding production data.
  const sql = [
    'create policy "members can revoke invites" on experience_invites for delete to authenticated using (is_experience_member(experience_id));',
    'create policy "anyone may grant wishes" on wishes for select to authenticated using (true);',
    'revoke select on table public.profiles from anon, authenticated;',
  ].join('\n');

  const statements = declaredGrantStatements(sql);
  assert.deepEqual(statements, ['revoke select on table public.profiles from anon, authenticated;']);

  // Guard-the-guard: whatever else changes, an extracted statement must never
  // carry an unbalanced double quote — that is what "started mid-identifier"
  // looks like, and it is cheap to assert on the real schema too.
  const real = declaredGrantStatements(readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8'));
  assert.ok(real.length >= 50, `expected the real schema to declare many atoms, got ${real.length}`);
  for (const statement of real) {
    assert.equal((statement.match(/"/g) ?? []).length % 2, 0, `unbalanced quote in: ${statement}`);
    assert.match(statement, /^(grant|revoke)\b/i, `statement does not begin with grant/revoke: ${statement}`);
  }
});

// --- the precise absence model (2026-08-14, after the verify false-alarmed) --

test('a table whose revoke covers only UPDATE keeps its SELECT untracked', () => {
  // media's shape: RLS governs reading, so table-level SELECT is legitimately
  // held; only the revoked UPDATE must stay absent. The old blanket rule
  // flagged SELECT here and produced five false alarms on the first rehearsal
  // after these tables joined the guarded set.
  const sql = 'revoke update on table public.media from anon, authenticated;\ngrant update (caption) on table public.media to authenticated;';
  const { absentTable } = declaredAbsentPrivileges(sql);

  assert.ok(absentTable.has('media|UPDATE|anon'));
  assert.ok(absentTable.has('media|UPDATE|authenticated'), 'a COLUMN grant must not restore the table privilege');
  assert.ok(!absentTable.has('media|SELECT|authenticated'));
});

test('a full policyless revoke leaves all four privileges absent for both roles', () => {
  const sql = 'revoke select, insert, update, delete on table public.backup_runs from anon, authenticated;';
  const { absentTable } = declaredAbsentPrivileges(sql);

  for (const priv of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) {
    for (const role of ['anon', 'authenticated']) {
      assert.ok(absentTable.has(`backup_runs|${priv}|${role}`), `${priv} for ${role}`);
    }
  }
});

test('a table-level re-grant clears the absence a revoke declared', () => {
  const sql = 'revoke select on table public.profiles from anon, authenticated;\ngrant select on table public.profiles to authenticated;';
  const { absentTable } = declaredAbsentPrivileges(sql);

  assert.ok(absentTable.has('profiles|SELECT|anon'));
  assert.ok(!absentTable.has('profiles|SELECT|authenticated'));
});

test('a function deliberately granted back to anon is not flaggable', () => {
  // The three ACCEPTED.md anon-EXECUTE exceptions all carry exactly this
  // shape: revoke from public, then grant to anon two lines later. All three
  // postdate the previous rehearsal, which is why the old rule had never
  // fired on one.
  const sql = [
    'revoke execute on function public.hours_since_last_backup() from public;',
    'grant execute on function public.hours_since_last_backup() to anon, authenticated;',
    'revoke execute on function public.create_expense(uuid) from public, anon;',
    'grant execute on function public.create_expense(uuid) to authenticated;',
  ].join('\n');
  const { guardedFunctions, anonExecutableFunctions } = declaredAbsentPrivileges(sql);

  assert.ok(guardedFunctions.has('hours_since_last_backup'));
  assert.ok(anonExecutableFunctions.has('hours_since_last_backup'), 'the deliberate exception is recognised');
  assert.ok(guardedFunctions.has('create_expense'));
  assert.ok(!anonExecutableFunctions.has('create_expense'), 'an authenticated-only RPC stays flaggable for anon');
});

test('the real schema declares exactly the known anon-executable exceptions', () => {
  const real = declaredAbsentPrivileges(readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8'));
  // ACCEPTED.md's register. A new name appearing here must arrive with its own
  // entry there — this assertion is what makes that visible, and it did: it
  // failed the moment migration_gap was declared (F-170), before the entry
  // existed.
  assert.deepEqual(
    [...real.anonExecutableFunctions].sort(),
    [
      'hours_since_last_backup',
      'migration_gap',
      'preview_experience_invite',
      'recent_client_report_count',
      'stalled_push_count',
    ],
  );
});

test('declaredGrantStatements ignores commented-out statements', () => {
  // A commented revoke that still got replayed would be worse than no replay:
  // it would re-impose a restriction the schema deliberately dropped.
  const sql = '-- revoke select on table public.profiles from anon;\ngrant select on table public.media to authenticated;';
  assert.deepEqual(declaredGrantStatements(sql), ['grant select on table public.media to authenticated;']);
});

test('guardedObjects derives the restricted names from the revokes only', () => {
  const sql = [
    'revoke update on table public.comments from anon, authenticated;',
    'grant update (body) on table public.comments to authenticated;',
    'revoke execute on function public.search_users(text) from public, anon;',
    'grant execute on function public.mark_split_paid(uuid) to authenticated;',
  ].join('\n');

  const guarded = guardedObjects(sql);
  assert.deepEqual(guarded.tables, ['comments']);
  // mark_split_paid is granted but never revoked here, so it is not guarded.
  assert.deepEqual(guarded.functions, ['search_users']);
});

test('the real schema.sql declares the atoms the restore must replay', () => {
  // Guards against the parser silently matching nothing after a schema.sql
  // reformat — an empty replay would fail open, exactly as F-215 did.
  //
  // Deliberately a superset check, not an exact list. The first version
  // asserted equality and broke the moment F-145 revoked UPDATE on
  // itinerary_items — a legitimate addition failing a test that was supposed
  // to watch the parser, not the schema. What must not change is that these
  // known column-pinned objects are still seen.
  const schemaSql = readFileSync('supabase/schema.sql', 'utf8');
  const statements = declaredGrantStatements(schemaSql);
  const guarded = guardedObjects(schemaSql);

  assert.ok(statements.length >= 20, `expected the declared atoms, found ${statements.length}`);
  for (const table of ['comments', 'media', 'profiles', 'itinerary_items']) {
    assert.ok(guarded.tables.includes(table), `${table} should be guarded, got ${guarded.tables.join(', ')}`);
  }
  assert.ok(guarded.functions.includes('payment_handles_for'));
  assert.ok(statements.some((s) => /revoke select on table public\.profiles/i.test(s)));
});
