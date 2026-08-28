// The receipt-scan meter keeps its three teeth (F-301, F-302).
//
// Run with `npm run test:scripts`, which is a CI step.
//
// record_receipt_scan() is the whole cost defense for AI receipt scanning, and
// each of its parts is silently removable — the app keeps working, only the
// bill stops being bounded:
//
//  - the advisory lock is what makes count-then-insert atomic. Remove it and a
//    concurrent burst blows past the per-user ceiling (F-301 tooth 2, measured:
//    a lock-less twin admitted 10 of 10 against a ceiling of 5, the locked one
//    exactly 5 — audit/fixes/2026-08-17.md). The e2e burst CANNOT catch this
//    reliably (without a widened window the pooler serializes fast statements
//    and a racy meter also reads 5 of 10), so the guard has to be static.
//  - the global ceiling is the only project-wide bound; without it one Sybil
//    swarm is unbounded (F-301 tooth 1).
//  - the service-role-only grant is what stops a signed-in user calling the
//    meter directly to burn the shared ceiling to zero (a grief-DoS that never
//    touches OpenAI).
//
// Comments are stripped first (house rule): the function is COMMENTED with the
// word "advisory lock", so a naive substring check would pass on the prose
// alone. We assert the actual call token survives comment-stripping.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCHEMA = join(ROOT, 'supabase', 'schema.sql');

// schema.sql, not the migration: db:check-sync already proves the two agree, and
// this is the file the rest of the guards read.
const schema = readFileSync(SCHEMA, 'utf8');

/** SQL with -- line comments blanked (newlines kept), so prose can't satisfy a check. */
function stripSqlComments(sql) {
  return sql
    .split('\n')
    .map((line) => line.replace(/--.*$/, ''))
    .join('\n');
}

/** The body of record_receipt_scan: signature through its closing `$$;`. */
function meterBody(sql) {
  const start = sql.search(/create or replace function public\.record_receipt_scan\s*\(/);
  if (start === -1) return null;
  const end = sql.indexOf('$$;', start);
  return end === -1 ? null : sql.slice(start, end + 3);
}

const body = meterBody(stripSqlComments(schema));

test('the meter function is found (guard the guard)', () => {
  // A parse that stops finding the function demands nothing and passes forever.
  assert.ok(body, 'record_receipt_scan not found in schema.sql — the parse has broken');
  assert.match(body, /insert into public\.receipt_scans/, 'meter body missing its insert — parse likely truncated');
});

test('the meter is atomic: the advisory lock survives comment-stripping (F-301)', () => {
  assert.match(
    body,
    /pg_advisory_xact_lock\s*\(/,
    'record_receipt_scan lost its pg_advisory_xact_lock — count-then-insert is no longer atomic, so a\n' +
      'concurrent burst can exceed the per-user ceiling (F-301 tooth 2). The e2e burst will NOT catch\n' +
      'this reliably; this static guard is the one that does.',
  );
});

test('the meter enforces a project-wide ceiling, not just per-user (F-301 tooth 1)', () => {
  // The global check counts the whole (24h-pruned) table and refuses past a cap.
  assert.match(body, /global_limited/, 'record_receipt_scan no longer returns global_limited — the project-wide bound is gone');
  assert.match(
    body,
    /count\(\*\)\s+into\s+v_global_count\s+from\s+public\.receipt_scans\s*;/,
    'the global count over the whole table is gone — without it the only ceiling is per-user, and a\n' +
      'swarm of accounts has no project-wide bound on the OpenAI bill (F-301 tooth 1).',
  );
});

test('the meter is service-role only (the grief-DoS gate)', () => {
  const clean = stripSqlComments(schema);
  assert.match(
    clean,
    /revoke execute on function public\.record_receipt_scan\(uuid\) from public, anon, authenticated;/,
    'EXECUTE is no longer revoked from the client roles — a signed-in user could call the meter\n' +
      'directly and burn the shared global ceiling to zero for everyone (never touching OpenAI).',
  );
  assert.match(
    clean,
    /grant execute on function public\.record_receipt_scan\(uuid\) to service_role;/,
    'service_role lost EXECUTE on the meter — the Edge Function can no longer call it, so every scan\n' +
      'fails closed to manual entry.',
  );
});

test('the meter refuses the demo account before the lock and before any row (demo mode, 2026-08-27)', () => {
  // The meter runs as SERVICE ROLE on the demo user's behalf, so the
  // deny_demo_writes trigger — which keys on auth.uid() — cannot see it. This
  // check is the only thing between a published demo session and the OpenAI
  // bill. Before the lock, so a refused demo neither serialises nor records.
  const check = body.search(/public\.is_demo_user\(p_user_id\)/);
  const lock = body.search(/pg_advisory_xact_lock/);
  assert.ok(check !== -1, 'record_receipt_scan no longer refuses a demo account');
  assert.ok(check < lock, 'the demo refusal must precede the advisory lock');
  assert.match(body, /return 'demo'/, "the demo verdict is no longer 'demo' — receipt-scan/index.ts maps that string to 403");
});
