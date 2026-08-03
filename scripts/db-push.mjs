// Wrapper for `supabase db push --linked`. Used by db:push, db:push:dry,
// db:seed and db:seed:dry — each of those passes its own flags as arguments
// rather than relying on npm to forward them.
//
// That distinction is the point. `npm run db:push -- --dry-run` never reached
// the CLI: in PowerShell the `--` separator doesn't survive to npm, and since
// `--dry-run` is also a valid npm flag, npm swallows it silently instead of
// forwarding or erroring. The push then reported `"dryRun": false` and applied
// the migration for real, which is how a production push happened on
// 2026-08-03 while it was believed to be a preview. A safety check that
// doesn't run is worse than no safety check, so the flags are forwarded
// explicitly here and the dry-run variants are their own npm scripts.
//
// The ref print stays exactly where db:which had it — first, before anything
// touches the remote — because the link is global state and `db:push` applies
// to whatever was linked last.

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

const REF_FILE = 'supabase/.temp/project-ref';

if (!existsSync(REF_FILE)) {
  console.error(
    `db:push: no project is linked (${REF_FILE} is missing).\n` +
      'Run "npm run db:link:dev" or "npm run db:link:prod" first.',
  );
  process.exit(1);
}

console.log(`linked to: ${readFileSync(REF_FILE, 'utf8').trim()}`);

// shell: true so npx resolves on Windows too, where it is a .cmd. Arguments
// come from the developer's own command line and are forwarded verbatim.
const args = process.argv.slice(2);

// F-058: when npm swallows --dry-run (PowerShell mangles the `--` separator,
// and --dry-run is also a valid npm flag), the flag never reaches argv — but
// npm does export it as npm_config_dry_run. Without this guard that exact
// invocation pushed a production migration while believed to be a preview.
// The args check keeps db:push:dry and db:seed:dry working: they pass the
// flag positionally, so npm never sees it.
if (process.env.npm_config_dry_run === 'true' && !args.includes('--dry-run')) {
  console.error(
    'db:push: npm swallowed a --dry-run flag, so this would have pushed for real.\n' +
      'Use "npm run db:push:dry" (or "node scripts/db-push.mjs --dry-run") instead.',
  );
  process.exit(1);
}
const result = spawnSync('npx', ['supabase', 'db', 'push', '--linked', ...args], {
  stdio: 'inherit',
  shell: true,
});

if (result.error) {
  console.error(`db:push: could not run the Supabase CLI — ${result.error.message}`);
  process.exit(1);
}

process.exit(result.status ?? 1);
