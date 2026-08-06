// Logical backup of the LINKED Supabase project's application data.
//
// F-169. Production holds real user data from 2026-08-04, and measured on
// 2026-08-05 it has `pitr_enabled: false` and an empty physical-backup list —
// so an accidental `delete from experiences`, a bad migration, or a successful
// attack is unrecoverable. Nothing in the repo said so, and nothing produced a
// copy of anything. `grep -ril backup` matched one line: the auditor roster.
//
// This is a floor, and it is important to know exactly how high it is:
//
//   - It backs up the `public` schema's rows. That is experiences, members,
//     media *rows*, expenses, splits, comments, messages, itinerary, ideas,
//     reactions, notifications, profiles.
//   - It does NOT back up the photos. Media bytes live in Supabase Storage,
//     which is excluded from database backups on every plan, and reaching them
//     needs a service-role key this repo deliberately does not hold. The
//     `media` rows restore pointing at objects that may no longer exist.
//   - It does NOT back up `auth.users`. Restoring rows whose `user_id` no
//     longer resolves to an account is a real limit, and copying password
//     hashes onto a laptop is a worse risk than the one being mitigated.
//
// See docs/backup-restore.md for what to do with the output, and for the
// decisions (PITR, storage) that this script cannot make.
//
// Credentials follow the same convention as scripts/check-live-schema.mjs:
// `.env.audit`, keyed per project, never the OS credential store.
//
//   npm run db:backup            # dump the linked project
//   npm run db:backup -- --dry-run   # connect, count rows, write nothing

import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';

const REF_FILE = 'supabase/.temp/project-ref';
const URL_FILE = 'supabase/.temp/pooler-url';
const SECRETS_FILE = '.env.audit';
const OUTPUT_ROOT = 'backups';

const DEV_REF = 'iyajwrexifaeqqnkepvy';
const PROD_REF = 'mbbgexgpxcljjukjkgav';

// ---------------------------------------------------------------------------
// Pure helpers (unit-tested in backup.test.mjs)
// ---------------------------------------------------------------------------

/** Directory name for one run: sortable, and it names the project it came from. */
export function backupDirName(ref, date) {
  const stamp = date.toISOString().replace(/[:.]/g, '-').replace('T', '_').slice(0, 19);
  return `${ref}_${stamp}`;
}

/**
 * Order tables so a restore never violates a foreign key.
 *
 * Kahn's algorithm over the FK graph: a table is emitted only once everything
 * it references has been. Self-references are ignored — a row pointing at its
 * own table is a within-table ordering problem, not a between-table one, and
 * the restore defers constraint checking anyway.
 *
 * A cycle between two tables cannot be ordered at all, so the remaining tables
 * are appended and named, rather than silently dropped, so the restore can be
 * told to defer constraints for exactly those.
 */
export function topologicalOrder(tables, dependencies) {
  const remaining = new Set(tables);
  const ordered = [];
  const cyclic = [];

  const dependsOn = new Map(tables.map((t) => [t, new Set()]));
  for (const { table, references } of dependencies) {
    if (table === references) continue;
    if (!dependsOn.has(table) || !remaining.has(references)) continue;
    dependsOn.get(table).add(references);
  }

  while (remaining.size > 0) {
    const ready = [...remaining]
      .filter((t) => [...dependsOn.get(t)].every((dep) => !remaining.has(dep)))
      .sort();

    if (ready.length === 0) {
      cyclic.push(...[...remaining].sort());
      ordered.push(...[...remaining].sort());
      break;
    }
    for (const table of ready) {
      ordered.push(table);
      remaining.delete(table);
    }
  }

  return { ordered, cyclic };
}

/** Double-quote an identifier for interpolation into SQL. */
export function quoteIdent(name) {
  if (!/^[a-z_][a-z0-9_]*$/i.test(name)) {
    // Everything here comes from information_schema, so this is a tripwire for
    // a bug in this script rather than a user-input path.
    throw new Error(`refusing to interpolate suspicious identifier: ${name}`);
  }
  return `"${name}"`;
}

/**
 * Is this backup complete enough to be called one?
 *
 * A backup that silently captured zero tables — wrong schema, revoked grants —
 * looks identical to a successful run of an empty database unless something
 * says otherwise out loud.
 */
export function summarize(manifest) {
  const tables = Object.entries(manifest.tables);
  const rows = tables.reduce((total, [, count]) => total + count, 0);
  return {
    tableCount: tables.length,
    rowCount: rows,
    empty: tables.length === 0,
    warnings: [
      ...(tables.length === 0 ? ['no tables were captured — check the connection and grants'] : []),
      ...(rows === 0 && tables.length > 0 ? ['every table is empty — is this the right project?'] : []),
    ],
  };
}

// ---------------------------------------------------------------------------
// Credentials — mirrors check-live-schema.mjs deliberately
// ---------------------------------------------------------------------------

function databasePassword(ref) {
  const key = ref === PROD_REF ? 'SUPABASE_DB_PASSWORD_PROD' : 'SUPABASE_DB_PASSWORD_DEV';
  if (process.env[key]) return { key, password: process.env[key] };

  if (existsSync(SECRETS_FILE)) {
    for (const line of readFileSync(SECRETS_FILE, 'utf8').split('\n')) {
      const match = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)$/);
      if (match && match[1] === key) {
        const value = match[2].trim().replace(/^["']|["']$/g, '');
        if (value) return { key, password: value };
      }
    }
  }
  return { key, password: null };
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  const dryRun = process.argv.includes('--dry-run');

  // F-058's trap, same as scripts/db-push.mjs: `--dry-run` is also a valid npm
  // flag, so `npm run db:backup -- --dry-run` can have it swallowed before it
  // reaches argv — npm exports it as npm_config_dry_run instead. Here the
  // consequence is milder than db:push's (a backup only reads), but a "dry run"
  // that silently writes a file full of real user data to disk is exactly the
  // surprise this repo has already paid for once.
  if (process.env.npm_config_dry_run === 'true' && !dryRun) {
    console.error(
      'db:backup: npm swallowed a --dry-run flag, so this would have written a real backup.\n' +
        'Run it directly instead:  node scripts/backup.mjs --dry-run',
    );
    process.exit(1);
  }

  if (!existsSync(REF_FILE) || !existsSync(URL_FILE)) {
    console.error(
      'db:backup: no linked project. Run `npm run db:link:dev` or `npm run db:link:prod` first.',
    );
    process.exit(1);
  }

  const ref = readFileSync(REF_FILE, 'utf8').trim();
  const poolerUrl = readFileSync(URL_FILE, 'utf8').trim();
  const label = ref === PROD_REF ? 'PRODUCTION' : ref === DEV_REF ? 'dev' : 'UNKNOWN PROJECT';

  // Same reason db:push and db:check-live print it: the link is global state in
  // supabase/.temp, and there is no per-command target.
  console.log(`db:backup: linked to ${ref} (${label})${dryRun ? ' — DRY RUN' : ''}\n`);

  const { key, password } = databasePassword(ref);
  if (!password) {
    console.error(
      `db:backup: no database password for ${ref}.\n\n` +
        `Add ${key} to ${SECRETS_FILE} (gitignored):\n` +
        `  Supabase dashboard → Project Settings → Database → Database password\n\n` +
        `The pooler URL the CLI writes carries only the user and host; the password\n` +
        `lives in the OS credential store, which this script deliberately does not read.`,
    );
    process.exit(1);
  }

  const url = new URL(poolerUrl);
  url.password = password;

  const client = new pg.Client({
    connectionString: url.toString(),
    ssl: { rejectUnauthorized: false },
  });

  await client.connect();

  try {
    const { rows: tableRows } = await client.query(`
      select table_name
      from information_schema.tables
      where table_schema = 'public' and table_type = 'BASE TABLE'
      order by table_name
    `);
    const tables = tableRows.map((r) => r.table_name);

    const { rows: fkRows } = await client.query(`
      select
        tc.table_name       as table,
        ccu.table_name      as references
      from information_schema.table_constraints tc
      join information_schema.constraint_column_usage ccu
        on ccu.constraint_name = tc.constraint_name
       and ccu.constraint_schema = tc.constraint_schema
      where tc.constraint_type = 'FOREIGN KEY'
        and tc.table_schema = 'public'
        and ccu.table_schema = 'public'
    `);

    const { ordered, cyclic } = topologicalOrder(tables, fkRows);

    const startedAt = new Date();
    const dir = join(OUTPUT_ROOT, backupDirName(ref, startedAt));
    if (!dryRun) mkdirSync(dir, { recursive: true });

    const manifest = {
      project: ref,
      label,
      takenAt: startedAt.toISOString(),
      // What a restore needs to know, recorded with the data rather than in a
      // doc that can drift away from it.
      restoreOrder: ordered,
      cyclicTables: cyclic,
      excluded: {
        'storage objects': 'media bytes are not in the database; see docs/backup-restore.md',
        'auth.users': 'accounts are not captured; user_id references restore unresolved',
      },
      tables: {},
    };

    for (const table of ordered) {
      // json_agg lets Postgres do the serialising, so jsonb, arrays, numerics
      // and timestamps round-trip through its own text representation rather
      // than through whatever this script would have invented.
      const { rows } = await client.query(
        `select coalesce(json_agg(t), '[]'::json) as data from ${quoteIdent(table)} t`,
      );
      const data = rows[0].data;
      manifest.tables[table] = data.length;

      if (!dryRun) {
        writeFileSync(join(dir, `${table}.json`), JSON.stringify(data, null, 1));
      }
      console.log(`  ${table.padEnd(32)} ${String(data.length).padStart(6)} rows`);
    }

    const summary = summarize(manifest);
    if (!dryRun) {
      writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
    }

    console.log(
      `\n${summary.tableCount} tables, ${summary.rowCount} rows` +
        (dryRun ? ' — dry run, nothing written' : ` → ${dir}`),
    );
    if (cyclic.length > 0) {
      console.log(
        `\nnote: circular foreign keys among ${cyclic.join(', ')} — restore these with ` +
          `constraints deferred.`,
      );
    }
    for (const warning of summary.warnings) {
      console.warn(`\nWARNING: ${warning}`);
    }
    if (summary.warnings.length > 0) process.exit(1);

    console.log(
      '\nThis covers database rows only. Photos are NOT included — see docs/backup-restore.md.',
    );
  } finally {
    await client.end();
  }
}

// Only run when invoked directly, so the unit tests can import the helpers.
if (process.argv[1] && process.argv[1].endsWith('backup.mjs')) {
  main().catch((error) => {
    console.error(`db:backup: ${error.message ?? error}`);
    process.exit(1);
  });
}
