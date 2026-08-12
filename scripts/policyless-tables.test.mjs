import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * A table with RLS and no policies must also have no client privileges (F-276).
 *
 * "RLS on, zero policies" is a deliberate design here, used for anything only
 * definer functions may touch — the two deletion archives, the removal record,
 * the funnel counters, the sweeper's log. RLS with no policy denies everything,
 * so the table is unreadable, and that is the FIRST spelling.
 *
 * The second is a declared `revoke`, and four of the five tables never had it.
 * Measured as a signed-in user, the difference is exactly the one this
 * repository keeps relearning:
 *
 *   deleted_comments       SUCCEEDED rows=0     <- RLS filtered it
 *   deleted_chat_messages  refused 42501        <- the privilege is absent
 *
 * Neither leaks anything today. The reason both spellings are required is
 * **F-215**: a restore re-CREATEs every object, Supabase's default privileges
 * grant ALL on it to `anon`/`authenticated`, and pg_dump's ACL output is purely
 * additive — so only a *declared* revoke comes back. A database restored from
 * backup returns with the first spelling intact and the second gone, and the
 * only thing then standing between a future narrow policy and a readable
 * archive is that nobody writes one.
 *
 * This check reads `schema.sql`, which `db:check-sync` already proves agrees
 * with the migrations — so it covers both without replaying SQL. It cannot see
 * the live database; `db:check-live`'s scope is columns, policies and indexes,
 * and grants are visible to neither. That gap is why the F-146 rollout verified
 * its archive's privileges with a direct query, and why this exists.
 */

const HERE = fileURLToPath(new URL('.', import.meta.url));
const SCHEMA = join(HERE, '..', 'supabase', 'schema.sql');

/**
 * Comments stripped first. House rule since 2026-08-10 and reaffirmed twice
 * since: a guard that reads source must strip prose, or a paragraph explaining
 * a policy counts as one.
 */
const schema = readFileSync(SCHEMA, 'utf8').replace(/--[^\n]*/g, '');

/**
 * Multi-line tolerant on purpose. Most policies here are written
 * `create policy "name"` with `on <table>` on the following line, and a
 * single-line pattern silently reports that `experiences` and `profiles` have
 * no policies at all — which is how the first draft of this check produced a
 * list of fourteen tables instead of five.
 */
const tablesWithPolicies = new Set(
  [...schema.matchAll(/create policy\s+"[^"]*"\s+on\s+(?:public\.)?(\w+)/g)].map((m) => m[1]),
);

const rlsTables = new Set(
  [...schema.matchAll(/alter table (?:public\.)?(\w+) enable row level security/g)].map((m) => m[1]),
);

/** Every `revoke … on table public.X from …` naming a client role. */
const revoked = new Map();
for (const match of schema.matchAll(/revoke\s+([^;]*?)\s+on table public\.(\w+)\s+from\s+([^;]*);/g)) {
  const [, privileges, table, roles] = match;
  if (!/\b(anon|authenticated)\b/.test(roles)) continue;
  const existing = revoked.get(table) ?? '';
  revoked.set(table, `${existing} ${privileges.toLowerCase()}`);
}

const policyless = [...rlsTables].filter((t) => !tablesWithPolicies.has(t)).sort();

test('the parse found policies where they obviously exist', () => {
  // Guards the guard. If the policy pattern breaks, every table looks
  // policyless and this file starts demanding revokes on `experiences` — or,
  // worse, a later loosening makes everything look covered and it demands
  // nothing at all.
  for (const table of ['experiences', 'profiles', 'chat_messages', 'media']) {
    assert.ok(
      tablesWithPolicies.has(table),
      `${table} has policies in schema.sql but the parse missed them — the pattern is wrong`,
    );
  }
  assert.ok(policyless.length > 0, 'no policyless tables found at all — the RLS pattern is wrong');
  assert.ok(
    policyless.length < rlsTables.size / 2,
    `${policyless.length} of ${rlsTables.size} RLS tables look policyless, which means the policy parse is broken`,
  );
});

test('every policyless table revokes select from clients', () => {
  // SELECT is the one that matters most: these tables hold a deleted comment's
  // original text, a deleted chat message's, who removed whom, and the
  // sweeper's log.
  for (const table of policyless) {
    const privileges = revoked.get(table);
    assert.ok(
      privileges && /\bselect\b/.test(privileges),
      `${table} has RLS with no policies but no declared \`revoke select … from anon, authenticated\` ` +
        `(F-276).\n    RLS alone is one spelling; a restore re-grants ALL and only a declared revoke ` +
        `comes back (F-215).\n    Add:  revoke select, insert, update, delete on table public.${table} ` +
        `from anon, authenticated;`,
    );
  }
});

test('every policyless table revokes the write privileges too', () => {
  for (const table of policyless) {
    const privileges = revoked.get(table) ?? '';
    for (const privilege of ['insert', 'update', 'delete']) {
      assert.ok(
        new RegExp(`\\b${privilege}\\b`).test(privileges),
        `${table} has RLS with no policies but does not revoke ${privilege.toUpperCase()} from ` +
          `clients (F-276). Only definer functions should ever write it.`,
      );
    }
  }
});
