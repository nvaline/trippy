#!/usr/bin/env node
// Regenerates src/app/core/database.types.ts from the linked Supabase project.
//
// This is the backstop for the largest remaining "two copies of the same fact"
// surface in the repo (F-152). Before it, every `.from().select()` returned
// effectively `any` and each store asserted a hand-copied row shape through
// `unknown` — so renaming a column in a migration left `npm run typecheck`
// green while the app broke at runtime.
//
// Run it after any migration that changes a table, in the same commit, exactly
// like `supabase/schema.sql`. `db:check-sync` guards the reference file;
// `tsc` guards this one.
//
// Generates from the *linked* project, and prints which one — a schema is a
// schema, so dev and production should produce identical output. If they do
// not, that difference is itself the finding.

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const OUT = 'src/app/core/database.types.ts';
const REF_FILE = 'supabase/.temp/project-ref';

const ref = existsSync(REF_FILE) ? readFileSync(REF_FILE, 'utf8').trim() : '(not linked)';
console.log(`generating types from: ${ref}`);

let generated;
try {
  generated = execFileSync(
    'npx',
    ['supabase', 'gen', 'types', 'typescript', '--linked', '--schema', 'public'],
    { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, shell: process.platform === 'win32' },
  );
} catch (error) {
  console.error('gen-types: the Supabase CLI failed.');
  console.error(error.stderr?.toString() ?? error.message);
  process.exit(1);
}

// A generator that emits nothing on a bad connection would otherwise quietly
// truncate the file to a header and let tsc "pass" against no types at all.
if (!generated.includes('export type Database')) {
  console.error('gen-types: output does not contain `export type Database` — refusing to write.');
  process.exit(1);
}

const header = `// GENERATED FILE — do not edit by hand.
//
// Regenerate with \`npm run db:gen-types\` after any migration that changes a
// table. Hand edits are lost on the next run, and a hand-maintained copy of the
// schema is the exact problem this file exists to remove (F-152).
//
// Last generated from: ${ref}

`;

writeFileSync(OUT, header + generated);

const tables = (generated.match(/^\s{6}\w+: \{$/gm) ?? []).length;
console.log(`wrote ${OUT} (${header.split('\n').length + generated.split('\n').length} lines, ~${tables} tables)`);
