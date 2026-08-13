// Backs up production (F-169): a verified pg_dump of the public, auth and
// storage schemas, plus a mirror of the storage buckets' actual files —
// which no Supabase plan's database backup includes.
//
// Production-only by design. The one thing this must never do is dump dev
// believing it dumped production, so the connection target is a constant,
// not the global link state.
//
// The dump keeps privileges: schema.sql declares explicit grant/revoke atoms
// (db:check-sync compares them), and a restore that silently dropped a
// revoke would recreate a table more exposed than the one that was lost.
// --no-owner only, since every object is owned by postgres on both sides.
//
// The mirror never deletes local files. A remote wipe — the disaster this
// exists for — must not propagate into the last copy on the next run.
//
// Usage:
//   npm run db:backup             # dump + verify + mirror + prune
//   npm run db:backup -- --db-only   # skip the storage mirror (explicitly)

import { mkdirSync, writeFileSync, readFileSync, existsSync, statSync, unlinkSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { createRequire } from 'node:module';
import {
  PROD,
  BUCKETS,
  BACKUP_ROOT,
  SECRETS_FILE,
  readSecret,
  pgTool,
  runPgTool,
  rowCounts,
  pruneList,
  dumpFiles,
  timestamp,
} from './backup-common.mjs';

const require = createRequire(import.meta.url);
const pg = require('pg');
const { createClient } = require('@supabase/supabase-js');

const DB_DIR = join(BACKUP_ROOT, 'db');
const STORAGE_DIR = join(BACKUP_ROOT, 'storage');

async function main() {
  const dbOnly = process.argv.includes('--db-only');

  const password = readSecret(PROD.passwordKey);
  if (!password) {
    console.error(
      `db:backup: no database password for ${PROD.ref}.\n\n` +
        `Add it to ${SECRETS_FILE} (gitignored) as:\n  ${PROD.passwordKey}=<the project's database password>\n\n` +
        "It's under Project Settings → Database → Database password in the dashboard.",
    );
    process.exit(1);
  }

  const dump = pgTool('pg_dump');
  const restore = pgTool('pg_restore');
  if (!dump || !restore) {
    console.error(
      'db:backup: pg_dump/pg_restore not found.\n' +
        'Install the PostgreSQL 17 command-line tools, or point PG_BIN at their bin directory.',
    );
    process.exit(1);
  }

  console.log(`backing up: ${PROD.name} (${PROD.ref})`);
  console.log(`using: ${dump.version}`);

  mkdirSync(DB_DIR, { recursive: true });

  // ---- 1. dump ----------------------------------------------------------
  const stamp = timestamp();
  const dumpPath = join(DB_DIR, `trippy-${PROD.name}-${stamp}.dump`);

  const dumped = runPgTool(
    dump.path,
    [
      '-h', PROD.host, '-p', '5432', '-U', PROD.user, '-d', 'postgres',
      '--format=custom', '--no-owner',
      '--schema=public', '--schema=auth', '--schema=storage',
      '--file', dumpPath,
    ],
    password,
  );
  if (!dumped.ok) {
    console.error(`db:backup: pg_dump failed (exit ${dumped.status}):\n${dumped.stderr}`);
    process.exit(1);
  }

  // ---- 2. verify the archive before trusting it -------------------------
  // An empty or truncated file is the failure mode that only surfaces on
  // restore day; pg_restore --list parses the whole TOC, so it catches it now.
  const size = statSync(dumpPath).size;
  const listed = runPgTool(restore.path, ['--list', dumpPath], password);
  const tocEntries = listed.stdout.split('\n').filter((l) => /^\d+;/.test(l.trim())).length;
  if (!listed.ok || tocEntries === 0) {
    console.error(`db:backup: dump verification failed — pg_restore --list found no entries.\n${listed.stderr}`);
    process.exit(1);
  }

  // ---- 3. manifest: what the database held at dump time -----------------
  const client = new pg.Client({
    host: PROD.host,
    port: 5432,
    user: PROD.user,
    database: 'postgres',
    password,
    ssl: { rejectUnauthorized: false },
  });
  await client.connect();
  let counts;
  let serverVersion;
  try {
    counts = await rowCounts(client);
    serverVersion = (await client.query('show server_version')).rows[0].server_version;
  } finally {
    await client.end();
  }

  const manifest = {
    project: PROD.ref,
    takenAt: new Date().toISOString(),
    serverVersion,
    pgDumpVersion: dump.version,
    dumpFile: `trippy-${PROD.name}-${stamp}.dump`,
    dumpBytes: size,
    tocEntries,
    rowCounts: counts,
  };
  writeFileSync(join(DB_DIR, `trippy-${PROD.name}-${stamp}.manifest.json`), JSON.stringify(manifest, null, 2));

  const totalRows = Object.values(counts).reduce((a, b) => a + b, 0);
  console.log(`dump: ${manifest.dumpFile} (${(size / 1024).toFixed(0)} kB, ${tocEntries} TOC entries, ${totalRows} rows across ${Object.keys(counts).length} tables)`);

  // ---- 4. storage mirror ------------------------------------------------
  if (dbOnly) {
    console.log('storage mirror: SKIPPED (--db-only)');
  } else {
    const serviceRole = readSecret(PROD.serviceRoleKey);
    if (!serviceRole) {
      // Failing, not warning: a backup that quietly omits the photos would
      // read as green until the day the photos are what's lost.
      console.error(
        `db:backup: database dump succeeded, but the storage mirror needs the service-role key.\n\n` +
          `Add it to ${SECRETS_FILE} (gitignored) as:\n  ${PROD.serviceRoleKey}=<service_role key>\n\n` +
          "It's under Project Settings → API keys in the dashboard. Or run with --db-only to skip deliberately.",
      );
      process.exit(1);
    }

    const supabase = createClient(PROD.url, serviceRole, { auth: { persistSession: false } });
    for (const bucket of BUCKETS) {
      const stats = await mirrorBucket(supabase, bucket, join(STORAGE_DIR, bucket));
      console.log(
        `storage mirror: ${bucket} — ${stats.remote} remote, ${stats.downloaded} downloaded, ${stats.unchanged} unchanged` +
          (stats.failed ? `, ${stats.failed} FAILED` : ''),
      );
      if (stats.failed > 0) process.exitCode = 1;
    }
  }

  // ---- 5. prune ---------------------------------------------------------
  const doomed = pruneList(dumpFiles(DB_DIR).map((f) => ({ ...f, mtime: f.mtime })));
  for (const name of doomed) {
    unlinkSync(join(DB_DIR, name));
    const manifestTwin = join(DB_DIR, name.replace(/\.dump$/, '.manifest.json'));
    if (existsSync(manifestTwin)) unlinkSync(manifestTwin);
  }
  if (doomed.length) console.log(`pruned ${doomed.length} old dump(s)`);

  // ---- 6. record the run (F-169's dead-man's switch) ---------------------
  // One row in backup_runs per fully-healthy run, written over the same
  // direct connection the dump used — no client role can. uptime.yml reads
  // the age through hours_since_last_backup() and alerts past 48h, so THE
  // ALARM IS THE ABSENCE OF THIS WRITE: skipped on any failure (mirror
  // included), and a recording problem warns rather than failing the backup —
  // both err toward the alarm firing, never toward silencing it.
  if (process.exitCode === 1) {
    console.error('run NOT recorded: the storage mirror had failures, and a recorded run claims a healthy backup.');
  } else {
    const recorder = new pg.Client({
      host: PROD.host,
      port: 5432,
      user: PROD.user,
      database: 'postgres',
      password,
      ssl: { rejectUnauthorized: false },
    });
    try {
      await recorder.connect();
      await recorder.query(
        'insert into backup_runs (dump_bytes, toc_entries, total_rows) values ($1, $2, $3)',
        [size, tocEntries, totalRows],
      );
      console.log('run recorded in backup_runs');
    } catch (error) {
      // Loud but non-fatal: the backup itself succeeded, and an unrecorded
      // run reads as stale to the watcher — the safe direction. The likely
      // cause worth naming: the backup_runs migration not applied yet, which
      // is normal for exactly one run (the backup taken BEFORE pushing it).
      console.error(`run NOT recorded in backup_runs: ${error.message}`);
    } finally {
      await recorder.end().catch(() => undefined);
    }
  }

  console.log(`done → ${BACKUP_ROOT}`);
  console.log('note: this folder holds real user data (emails, password hashes, photos). Treat it like production.');
}

/**
 * Incremental mirror of one bucket. The list API returns folders as entries
 * with a null id, so the walk recurses into those and downloads the rest.
 * A state file remembers size+updated_at per object; matching entries are
 * skipped, changed ones re-downloaded.
 */
async function mirrorBucket(supabase, bucket, dir) {
  mkdirSync(dir, { recursive: true });
  const statePath = join(dir, '.mirror-state.json');
  const state = existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : {};

  const remote = [];
  const queue = [''];
  while (queue.length) {
    const prefix = queue.shift();
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await supabase.storage.from(bucket).list(prefix, { limit: 1000, offset });
      if (error) throw new Error(`listing ${bucket}/${prefix}: ${error.message}`);
      for (const entry of data) {
        const path = prefix ? `${prefix}/${entry.name}` : entry.name;
        if (entry.id === null) queue.push(path);
        else remote.push({ path, size: entry.metadata?.size ?? null, updatedAt: entry.updated_at ?? null });
      }
      if (data.length < 1000) break;
    }
  }

  const stats = { remote: remote.length, downloaded: 0, unchanged: 0, failed: 0 };
  for (const object of remote) {
    const known = state[object.path];
    const localPath = join(dir, ...object.path.split('/'));
    if (known && known.size === object.size && known.updatedAt === object.updatedAt && existsSync(localPath)) {
      stats.unchanged++;
      continue;
    }
    const { data, error } = await supabase.storage.from(bucket).download(object.path);
    if (error) {
      console.error(`  download failed: ${bucket}/${object.path}: ${error.message}`);
      stats.failed++;
      continue;
    }
    mkdirSync(dirname(localPath), { recursive: true });
    writeFileSync(localPath, Buffer.from(await data.arrayBuffer()));
    state[object.path] = { size: object.size, updatedAt: object.updatedAt };
    stats.downloaded++;
  }

  writeFileSync(statePath, JSON.stringify(state, null, 2));
  return stats;
}

if (process.argv[1]?.endsWith('db-backup.mjs')) {
  await main();
}
