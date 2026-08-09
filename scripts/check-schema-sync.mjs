// Asserts that supabase/schema.sql describes the same objects the migrations create.
//
// schema.sql is an annotated reference, not the source of truth, kept on the
// promise that it would be hand-synced with every migration. It went stale on
// the very next one — missing all 14 length constraints and the pgcrypto
// extension — which is what this script exists to stop.
//
// It compares object *names*: policies, functions, named constraints,
// extensions, tables — and grant/revoke atoms, because column-level grants
// became the only thing pinning six columns (F-059) and were the one
// load-bearing statement this script couldn't see. Not a SQL parser, and it
// doesn't need to be — a name appearing on one side and not the other is
// exactly the drift worth catching.
//
// Chosen over "fail if a commit adds a migration without touching schema.sql":
// data-only migrations legitimately change no schema, so that rule needs an
// escape hatch, and an escape hatch people use reflexively enforces nothing.
//
// Note this compares two files in the repo. It proves they agree with each
// other, not that either agrees with the live database — that would need
// `supabase db diff`, which needs Docker.

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const MIGRATIONS_DIR = 'supabase/migrations';
const REFERENCE = 'supabase/schema.sql';

/** Strips line comments so commented-out SQL never counts as a real object. */
const stripComments = (sql) =>
  sql
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n');

const PATTERNS = {
  policy: /\b(create|drop)\s+policy\s+(?:if\s+exists\s+)?"([^"]+)"/gi,
  function: /\b(create|drop)\s+(?:or\s+replace\s+)?function\s+(?:if\s+exists\s+)?(?:public\.)?(\w+)/gi,
  constraint: /\b(?:add\s+)?(constraint|drop\s+constraint)\s+(\w+)/gi,
  extension: /\b(create|drop)\s+extension\s+(?:if\s+not\s+exists\s+)?(\w+)/gi,
  table: /\b(create|drop)\s+table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?(\w+)/gi,
  // Added with F-151's migration. Without this the checker could not see
  // indexes at all, so the annotated reference could silently drift on exactly
  // the objects that finding adds. Handles the optional UNIQUE and
  // CONCURRENTLY qualifiers so a future index of either kind is still tracked.
  index:
    /\b(create|drop)\s+(?:unique\s+)?index\s+(?:concurrently\s+)?(?:if\s+(?:not\s+)?exists\s+)?(?:public\.)?(\w+)/gi,
};

/**
 * Replays create/drop in statement order and returns what survives.
 *
 * Order matters and per-file accumulation is wrong: several migrations drop and
 * recreate the same policy within one file, and an "add all creates, subtract
 * all drops" pass concludes the policy no longer exists. That was a real bug in
 * the first version of this script.
 */
function objectsIn(sql) {
  const found = {};
  for (const [kind, pattern] of Object.entries(PATTERNS)) {
    const alive = new Set();
    for (const [, verb, name] of stripComments(sql).matchAll(pattern)) {
      if (verb.toLowerCase().startsWith('drop')) {
        alive.delete(name);
      } else {
        alive.add(name);
      }
    }
    found[kind] = alive;
  }
  found.grant = grantAtomsIn(sql);
  return found;
}

// grant/revoke on tables and functions. Each statement decomposes into one
// atom per role — `revoke update on media from anon, authenticated` is two
// atoms, so schema.sql may fold what separate migrations state one role at a
// time. Privileges keep their column list (a column grant and a broad grant
// are different things); function objects keep their argument signature.
const GRANT_STATEMENT =
  /\b(grant|revoke)\s+([a-z]+(?:\s*\([^)]*\))?(?:\s*,\s*[a-z]+(?:\s*\([^)]*\))?)*)\s+on\s+((?:table\s+|function\s+)?[\w.]+(?:\s*\([^)]*\))?)\s+(?:to|from)\s+([\w,\s]+?)\s*;/gi;

/**
 * `drop function` WITH its argument signature, which the `function` pattern
 * above deliberately does not capture (it tracks bare names, so a replaced
 * function stays one object).
 *
 * Needed because Postgres discards an object's privileges along with the
 * object, and grant atoms are keyed by signature. Without this, changing a
 * function's signature orphans the old signature's atoms forever: the
 * migrations declare them, the reference cannot (the object is gone), and
 * `schema.sql` would have to keep describing grants on a function that no
 * longer exists to stay "in sync". Found when update_experience dropped its
 * p_name parameter.
 */
const DROP_FUNCTION_SIGNATURE = /\bdrop\s+function\s+(?:if\s+exists\s+)?(?:public\.)?(\w+\s*\([^)]*\))/gi;

/**
 * The same problem one object down: a **column** takes its column-level grants
 * with it when it is dropped.
 *
 * `grant select (username) on profiles` is an atom keyed by the column, so
 * dropping `profiles.username` orphaned it forever — the migrations declare it,
 * `schema.sql` cannot (the column is gone), and the only way to be "in sync"
 * was to write `revoke select (username)` into a reference that no longer
 * declares a username. Found on 2026-08-09, the first time a column carrying
 * its own grant was dropped; F-186 introduced column grants and nothing had
 * removed one since.
 *
 * Captures the table and the column so only that column's atoms are retired —
 * the table's other column grants must survive.
 */
const DROP_COLUMN = /\balter\s+table\s+(?:if\s+exists\s+)?(?:public\.)?(\w+)\s+drop\s+column\s+(?:if\s+exists\s+)?(\w+)/gi;

const normalizeSpace = (s) => s.toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Replays grant/revoke in statement order; a grant atom supersedes a prior
 * revoke atom for the same (privilege, object, role) and vice versa, mirroring
 * the create/drop replay above. Revokes are first-class atoms rather than
 * deletions of tracked grants: most revokes here strip privileges Supabase
 * granted outside these files (default table grants, the explicit anon EXECUTE
 * on functions — F-057), so "revoke removes a grant" would make exactly those
 * lines invisible to the comparison.
 */
function grantAtomsIn(sql) {
  const stripped = stripComments(sql);
  const alive = new Map();

  // Both statement kinds replayed in source order, since a drop must retire
  // only the atoms declared before it — a function dropped and recreated with
  // the same signature keeps the grants that follow.
  const events = [
    ...[...stripped.matchAll(GRANT_STATEMENT)].map((m) => ({ at: m.index, grant: m })),
    ...[...stripped.matchAll(DROP_FUNCTION_SIGNATURE)].map((m) => ({ at: m.index, drop: m })),
    ...[...stripped.matchAll(DROP_COLUMN)].map((m) => ({ at: m.index, dropColumn: m })),
  ].sort((a, b) => a.at - b.at);

  for (const event of events) {
    if (event.drop) {
      const target = normalizeSpace(event.drop[1]);
      for (const key of [...alive.keys()]) {
        if (key.includes(` on ${target} :: `)) {
          alive.delete(key);
        }
      }
      continue;
    }

    if (event.dropColumn) {
      const table = normalizeSpace(event.dropColumn[1]);
      const column = normalizeSpace(event.dropColumn[2]);
      for (const key of [...alive.keys()]) {
        // Keys look like `select(username) on profiles :: authenticated`, so
        // the column list is what distinguishes this column's grants from the
        // table's other ones.
        if (key.includes(`(${column}) on ${table} :: `)) {
          alive.delete(key);
        }
      }
      continue;
    }

    const [, verb, privileges, object, roles] = event.grant;
    const target = normalizeSpace(object.replace(/\b(table|function)\s+/i, '').replace(/\bpublic\./i, ''));
    for (const privilege of privileges.split(/,(?![^(]*\))/)) {
      for (const role of roles.split(',')) {
        const key = `${normalizeSpace(privilege).replace(/\s*\(\s*/, '(').replace(/\s*\)\s*/, ')')} on ${target} :: ${normalizeSpace(role)}`;
        alive.set(key, verb.toLowerCase());
      }
    }
  }

  return new Set([...alive].map(([key, verb]) => `${verb} ${key}`));
}

const migrationSql = readdirSync(MIGRATIONS_DIR)
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((f) => readFileSync(join(MIGRATIONS_DIR, f), 'utf8'))
  .join('\n');

const fromMigrations = objectsIn(migrationSql);
const fromReference = objectsIn(readFileSync(REFERENCE, 'utf8'));

const problems = [];
for (const kind of Object.keys(fromMigrations)) {
  for (const name of [...fromMigrations[kind]].sort()) {
    if (!fromReference[kind].has(name)) {
      problems.push(`  missing from ${REFERENCE}:  ${kind} ${name}`);
    }
  }
  for (const name of [...fromReference[kind]].sort()) {
    if (!fromMigrations[kind].has(name)) {
      problems.push(`  in ${REFERENCE} but no migration creates it:  ${kind} ${name}`);
    }
  }
}

if (problems.length > 0) {
  console.error(`${REFERENCE} is out of sync with ${MIGRATIONS_DIR}:\n`);
  console.error(problems.join('\n'));
  console.error(
    '\nschema.sql is the annotated reference for the deployed schema. Update it in the same commit as the migration.',
  );
  process.exit(1);
}

console.log(
  `${REFERENCE} matches ${MIGRATIONS_DIR} (policies, functions, constraints, extensions, tables, indexes, grants).`,
);
