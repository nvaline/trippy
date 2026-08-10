/**
 * Does each live project have the migrations this repo holds? (F-170)
 *
 * The finding is not "production is behind" — it is that **nothing notices**.
 * `db:status` answers for whatever was linked last, so it can only ever tell
 * you about one project, and the answer changes depending on global state in
 * `supabase/.temp/project-ref`. Nothing has ever compared the two, which is how
 * production spent this session four migrations behind while every local check
 * stayed green.
 *
 * So this is **link-independent and hard-targeted**, the same property
 * `db:backup` and `db:restore:rehearse` have: both projects are named by
 * constant, no flag can retarget it, and it reads only
 * `supabase_migrations.schema_migrations`.
 *
 * WHAT IT CANNOT DO, stated plainly because the ledger row depends on it: this
 * needs database passwords, so it **cannot run in CI** — the same wall
 * `db:check-live` hit (F-178). Getting it there means credentials in repo
 * secrets, a decision nobody has made. It makes the drift visible on demand; it
 * does not *enforce* anything. F-170 is reduced by this, not closed.
 *
 * A migration history is also not a schema. Two projects can agree here and
 * still differ — that happened on 2026-08-04, in both directions at once
 * (F-176, F-177). `db:check-live` is the one that compares a file to a
 * database; run both.
 */

import { readFileSync, readdirSync, existsSync } from 'node:fs';
import pg from 'pg';

const SECRETS_FILE = '.env.audit';
const MIGRATIONS_DIR = 'supabase/migrations';

/**
 * Named by constant, never by the link. The pooler host differs per project
 * (dev is ca-central, production us-west), which is exactly the sort of detail
 * that makes "just read the linked pooler URL" quietly wrong for a check whose
 * whole job is to look at both.
 */
const PROJECTS = [
  {
    name: 'dev',
    ref: 'iyajwrexifaeqqnkepvy',
    host: 'aws-0-ca-central-1.pooler.supabase.com',
    passwordKey: 'SUPABASE_DB_PASSWORD_DEV',
  },
  {
    name: 'production',
    ref: 'mbbgexgpxcljjukjkgav',
    host: 'aws-1-us-west-2.pooler.supabase.com',
    passwordKey: 'SUPABASE_DB_PASSWORD_PROD',
  },
];

function secret(key) {
  if (process.env[key]) {
    return process.env[key];
  }
  if (!existsSync(SECRETS_FILE)) {
    return null;
  }
  // Split on either line ending: a CRLF line is invisible to a /(.*)$/ match
  // and reports a credential that is plainly present as missing.
  for (const line of readFileSync(SECRETS_FILE, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z_0-9]+)\s*=\s*(.*?)\s*$/);
    if (match && match[1] === key) {
      const value = match[2].replace(/^["']|["']$/g, '');
      if (value) return value;
    }
  }
  return null;
}

/** The migration versions this repo holds, in order. */
function localVersions() {
  return readdirSync(MIGRATIONS_DIR)
    .filter((name) => name.endsWith('.sql'))
    .map((name) => name.split('_')[0])
    .sort();
}

/** What a project has actually applied. */
async function remoteVersions(project) {
  const password = secret(project.passwordKey);
  if (!password) {
    return { error: `no password — add ${project.passwordKey} to ${SECRETS_FILE}` };
  }

  const client = new pg.Client({
    host: project.host,
    port: 5432,
    user: `postgres.${project.ref}`,
    database: 'postgres',
    password,
    ssl: { rejectUnauthorized: false },
  });

  try {
    await client.connect();
    const { rows } = await client.query(
      'select version from supabase_migrations.schema_migrations order by version',
    );
    return { versions: rows.map((row) => row.version) };
  } catch (error) {
    // Never log the password or the parsed connection parts: together they are
    // full database credentials.
    return { error: error.code ?? error.message };
  } finally {
    await client.end().catch(() => undefined);
  }
}

/** `20260810172953` → `20260810172953_delete_my_account.sql`, for a readable report. */
function fileFor(version) {
  return readdirSync(MIGRATIONS_DIR).find((name) => name.startsWith(`${version}_`)) ?? version;
}

async function main() {
  const local = localVersions();
  console.log(`repo: ${local.length} migrations in ${MIGRATIONS_DIR}\n`);

  let failed = false;

  for (const project of PROJECTS) {
    const result = await remoteVersions(project);
    if (result.error) {
      console.error(`${project.name} (${project.ref}): could not read migration history — ${result.error}`);
      failed = true;
      continue;
    }

    const applied = new Set(result.versions);
    const missing = local.filter((version) => !applied.has(version));
    // The other direction matters too: a version the database has and the repo
    // does not means someone applied SQL that is not in version control, which
    // no amount of local checking would ever surface.
    const unknown = result.versions.filter((version) => !local.includes(version));

    if (missing.length === 0 && unknown.length === 0) {
      console.log(`${project.name} (${project.ref}): up to date — ${result.versions.length}/${local.length}`);
      continue;
    }

    failed = true;
    console.log(`${project.name} (${project.ref}): ${result.versions.length}/${local.length} applied`);
    for (const version of missing) {
      console.log(`  MISSING  ${fileFor(version)}`);
    }
    for (const version of unknown) {
      console.log(`  UNKNOWN  ${version} — applied here but not in this repo`);
    }
  }

  if (failed) {
    console.log(
      '\nA project is out of step with the repo.\n' +
        'To apply: npm run db:link:prod (or :dev), npm run db:push:dry, then npm run db:push.\n' +
        'Back production up first — see the db-backup skill. The link is global state, so\n' +
        'switch it back afterwards.\n\n' +
        'Note this compares migration HISTORIES. Two projects can agree here and still have\n' +
        'different schemas (F-176/F-177); npm run db:check-live is the one that compares a\n' +
        'file to a database.',
    );
    process.exit(1);
  }

  console.log('\nEvery project has every migration this repo holds.');
}

await main();
