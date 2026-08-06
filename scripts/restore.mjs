// Restore a backup produced by scripts/backup.mjs into the LINKED project.
//
// F-169's other half. A backup nobody can restore is a file, not a backup —
// and writing the restore path during the incident is how a recoverable outage
// becomes a permanent one.
//
// **This has never been run against a live database.** No `.env.audit` password
// existed when it was written, so it is reasoned-correct, not proven-correct.
// Rehearsing it against dev is the outstanding item; docs/backup-restore.md
// says how, and that rehearsal is what would let F-169 actually close.
//
// Safety, in the order it applies:
//
//   1. Dry run is the DEFAULT. Writing needs `--confirm`, spelled out.
//   2. The linked ref is printed first and named PRODUCTION when it is, for
//      the same reason db:push does: the link is global state and there is no
//      per-command target.
//   3. A table that already has rows is skipped unless `--truncate` is given.
//      Restoring into live data is how you turn a partial loss into a total
//      one.
//   4. Everything runs in ONE transaction with constraints deferred, so a
//      failure leaves the database exactly as it was rather than half-restored.
//
//   npm run db:restore -- --from backups/<dir>              # dry run
//   npm run db:restore -- --from backups/<dir> --confirm    # actually write

import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';

const REF_FILE = 'supabase/.temp/project-ref';
const URL_FILE = 'supabase/.temp/pooler-url';
const SECRETS_FILE = '.env.audit';

const PROD_REF = 'mbbgexgpxcljjukjkgav';
const DEV_REF = 'iyajwrexifaeqqnkepvy';

// ---------------------------------------------------------------------------
// Pure helpers (unit-tested in restore.test.mjs)
// ---------------------------------------------------------------------------

/**
 * Build a parameterised multi-row INSERT for one table.
 *
 * Parameterised rather than string-built: the values came out of Postgres as
 * JSON and go back through node-pg's own encoder, so jsonb, arrays, numerics
 * and nulls survive without this script inventing an escaping scheme.
 *
 * Column list comes from the union of keys across rows, not from row 0 — a
 * row whose nullable column was omitted would otherwise shift every later
 * row's values by one position.
 */
export function buildInsert(table, rows) {
  if (rows.length === 0) return null;

  const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))].sort();
  const values = [];
  const tuples = rows.map((row) => {
    const placeholders = columns.map((column) => {
      values.push(row[column] === undefined ? null : row[column]);
      return `$${values.length}`;
    });
    return `(${placeholders.join(', ')})`;
  });

  const columnList = columns.map((c) => `"${c}"`).join(', ');
  return {
    text: `insert into "${table}" (${columnList}) values ${tuples.join(', ')}`,
    values,
    columns,
  };
}

/**
 * Split rows into batches so one enormous table cannot exceed Postgres's
 * 65535-parameter limit for a single statement.
 */
export function batchRows(rows, columnCount, maxParameters = 60000) {
  if (rows.length === 0) return [];
  const perBatch = Math.max(1, Math.floor(maxParameters / Math.max(1, columnCount)));
  const batches = [];
  for (let i = 0; i < rows.length; i += perBatch) {
    batches.push(rows.slice(i, i + perBatch));
  }
  return batches;
}

/** Validate a backup directory before touching the database. */
export function readManifest(dir) {
  const path = join(dir, 'manifest.json');
  if (!existsSync(path)) {
    throw new Error(`${dir} has no manifest.json — is it a backup directory?`);
  }
  const manifest = JSON.parse(readFileSync(path, 'utf8'));
  if (!Array.isArray(manifest.restoreOrder) || manifest.restoreOrder.length === 0) {
    throw new Error(`${path} has no restoreOrder — refusing to guess the table order`);
  }
  const missing = manifest.restoreOrder.filter((t) => !existsSync(join(dir, `${t}.json`)));
  if (missing.length > 0) {
    throw new Error(`${dir} is incomplete — missing ${missing.join(', ')}`);
  }
  return manifest;
}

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

function argValue(flag) {
  const index = process.argv.indexOf(flag);
  return index !== -1 ? process.argv[index + 1] : null;
}

async function main() {
  const confirm = process.argv.includes('--confirm');
  const truncate = process.argv.includes('--truncate');
  const from = argValue('--from');

  if (!from) {
    const available = existsSync('backups') ? readdirSync('backups').sort().reverse() : [];
    console.error(
      'db:restore: --from <backup directory> is required.\n\n' +
        (available.length
          ? `Available:\n${available.map((d) => `  backups/${d}`).join('\n')}`
          : 'No backups/ directory yet — run `npm run db:backup` first.'),
    );
    process.exit(1);
  }

  const manifest = readManifest(from);
  const ref = readFileSync(REF_FILE, 'utf8').trim();
  const label = ref === PROD_REF ? 'PRODUCTION' : ref === DEV_REF ? 'dev' : 'UNKNOWN PROJECT';

  console.log(`db:restore: linked to ${ref} (${label})`);
  console.log(`  backup:   ${from}`);
  console.log(`  taken:    ${manifest.takenAt} from ${manifest.project}`);
  console.log(`  mode:     ${confirm ? 'WRITING' : 'DRY RUN — nothing will be written'}\n`);

  if (manifest.project !== ref) {
    console.log(
      `note: this backup came from ${manifest.project} and you are restoring into ${ref}.\n`,
    );
  }

  const { key, password } = databasePassword(ref);
  if (!password) {
    console.error(`db:restore: no database password for ${ref}. Add ${key} to ${SECRETS_FILE}.`);
    process.exit(1);
  }

  const url = new URL(readFileSync(URL_FILE, 'utf8').trim());
  url.password = password;
  const client = new pg.Client({
    connectionString: url.toString(),
    ssl: { rejectUnauthorized: false },
  });
  await client.connect();

  try {
    await client.query('begin');
    // Deferred so tables can be written in any order and circular FKs resolve
    // at commit rather than mid-restore.
    await client.query('set constraints all deferred');

    let inserted = 0;
    let skipped = 0;

    for (const table of manifest.restoreOrder) {
      const rows = JSON.parse(readFileSync(join(from, `${table}.json`), 'utf8'));
      const { rows: existing } = await client.query(
        `select count(*)::int as count from "${table}"`,
      );

      if (existing[0].count > 0 && !truncate) {
        console.log(
          `  SKIP  ${table.padEnd(32)} has ${existing[0].count} rows — pass --truncate to replace`,
        );
        skipped++;
        continue;
      }
      if (existing[0].count > 0 && truncate && confirm) {
        await client.query(`delete from "${table}"`);
      }

      const batches = batchRows(rows, Object.keys(rows[0] ?? {}).length);
      for (const batch of batches) {
        const statement = buildInsert(table, batch);
        if (!statement) continue;
        if (confirm) await client.query(statement.text, statement.values);
      }
      inserted += rows.length;
      console.log(`  ${confirm ? 'WROTE' : 'would'} ${table.padEnd(32)} ${String(rows.length).padStart(6)} rows`);
    }

    if (confirm) {
      await client.query('commit');
      console.log(`\nCommitted. ${inserted} rows restored, ${skipped} tables skipped.`);
    } else {
      await client.query('rollback');
      console.log(
        `\nDry run complete: ${inserted} rows would be restored, ${skipped} tables skipped.\n` +
          'Re-run with --confirm to write.',
      );
    }
  } catch (error) {
    await client.query('rollback').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

if (process.argv[1] && process.argv[1].endsWith('restore.mjs')) {
  main().catch((error) => {
    console.error(`db:restore: ${error.message ?? error}`);
    console.error('Nothing was committed.');
    process.exit(1);
  });
}
