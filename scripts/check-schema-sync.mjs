// Asserts that supabase/schema.sql describes the same objects the migrations create.
//
// schema.sql is an annotated reference, not the source of truth, kept on the
// promise that it would be hand-synced with every migration. It went stale on
// the very next one — missing all 14 length constraints and the pgcrypto
// extension — which is what this script exists to stop.
//
// It compares object *names*: policies, functions, named constraints,
// extensions and tables. Not a SQL parser, and it doesn't need to be — a name
// appearing on one side and not the other is exactly the drift worth catching.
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
  return found;
}

const migrationSql = readdirSync(MIGRATIONS_DIR)
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((f) => readFileSync(join(MIGRATIONS_DIR, f), 'utf8'))
  .join('\n');

const fromMigrations = objectsIn(migrationSql);
const fromReference = objectsIn(readFileSync(REFERENCE, 'utf8'));

const problems = [];
for (const kind of Object.keys(PATTERNS)) {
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

console.log(`${REFERENCE} matches ${MIGRATIONS_DIR} (policies, functions, constraints, extensions, tables).`);
