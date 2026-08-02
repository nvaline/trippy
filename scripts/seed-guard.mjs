// Refuses to seed unless the CLI is linked to the dev project.
//
// `supabase db push --include-seed` is one flag away from writing seed data
// into whichever project happens to be linked, and the link is global state in
// supabase/.temp — there is no per-command target. This is the check that makes
// `npm run db:seed` safe to run without thinking about it first.
//
// Deliberately not a guard inside seed.sql: SQL can't tell which project it's
// connected to. An earlier version tried to infer it from whether the database
// held real data, which is a different question — the dev project accumulates
// hand-made test data too, and that is not a reason to refuse.

import { readFileSync } from 'node:fs';

const DEV_PROJECT_REF = 'iyajwrexifaeqqnkepvy';

let linked;
try {
  linked = readFileSync('supabase/.temp/project-ref', 'utf8').trim();
} catch {
  console.error('No linked Supabase project. Run `npm run db:link:dev` first.');
  process.exit(1);
}

if (linked !== DEV_PROJECT_REF) {
  console.error(
    `Refusing to seed: linked to "${linked}", but seeding is only allowed against dev ` +
      `("${DEV_PROJECT_REF}").\n` +
      'Run `npm run db:link:dev` first, and `npm run db:link:prod` when you are done.',
  );
  process.exit(1);
}

console.log(`Seed target OK: ${linked} (dev)`);
