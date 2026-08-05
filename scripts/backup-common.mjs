// Shared machinery for db-backup.mjs and db-restore-rehearse.mjs (F-169).
//
// Both scripts are deliberately link-independent: they connect to a project
// named in code, never to "whatever supabase link left behind". The global
// link state is the one genuinely dangerous thing about the CLI workflow
// (see CLAUDE.md on db:push), and a backup that dumps the wrong project — or
// a rehearsal that restores into the wrong one — is that trap at its worst.
//
// The pooler hosts are per-project facts, not one shared constant: dev lives
// on aws-0-ca-central-1 and production on aws-1-us-west-2, which is exactly
// why a region assumption failed with XX000 the first time production was
// probed. Port 5432 is the session pooler; pg_dump cannot run through the
// transaction pooler on 6543.

import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { homedir } from 'node:os';

export const PROD = {
  name: 'production',
  ref: 'mbbgexgpxcljjukjkgav',
  host: 'aws-1-us-west-2.pooler.supabase.com',
  user: 'postgres.mbbgexgpxcljjukjkgav',
  url: 'https://mbbgexgpxcljjukjkgav.supabase.co',
  passwordKey: 'SUPABASE_DB_PASSWORD_PROD',
  serviceRoleKey: 'SUPABASE_SERVICE_ROLE_PROD',
};

export const DEV = {
  name: 'dev',
  ref: 'iyajwrexifaeqqnkepvy',
  host: 'aws-0-ca-central-1.pooler.supabase.com',
  user: 'postgres.iyajwrexifaeqqnkepvy',
  url: 'https://iyajwrexifaeqqnkepvy.supabase.co',
  passwordKey: 'SUPABASE_DB_PASSWORD_DEV',
  serviceRoleKey: 'SUPABASE_SERVICE_ROLE_DEV',
};

export const SECRETS_FILE = '.env.audit';

/** Buckets that hold real files. Supabase DB backups never include these. */
export const BUCKETS = ['avatars', 'media'];

/** Everything lands under here, outside the repo — dumps contain user emails,
 *  bcrypt hashes and photo files, so the tree is as sensitive as production. */
export const BACKUP_ROOT = process.env.TRIPPY_BACKUP_DIR ?? join(homedir(), 'trippy-backups');

/** Same parser check-live-schema.mjs uses; environment wins over the file. */
export function secretsFromEnvAudit(text) {
  const secrets = {};
  for (const line of text.split('\n')) {
    const match = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)$/);
    if (match) secrets[match[1]] = match[2].trim().replace(/^["']|["']$/g, '');
  }
  return secrets;
}

export function readSecret(key) {
  if (process.env[key]) return process.env[key];
  if (existsSync(SECRETS_FILE)) {
    const value = secretsFromEnvAudit(readFileSync(SECRETS_FILE, 'utf8'))[key];
    if (value) return value;
  }
  return null;
}

/**
 * pg_dump/pg_restore live outside npm. PG_BIN overrides; otherwise PATH, then
 * the default install location of the PostgreSQL 17 command-line tools this
 * repo's setup installed (client components only, no server).
 */
export function pgTool(name) {
  const candidates = [];
  if (process.env.PG_BIN) candidates.push(join(process.env.PG_BIN, `${name}.exe`), join(process.env.PG_BIN, name));
  candidates.push(name); // PATH
  candidates.push(`C:\\Program Files\\PostgreSQL\\17\\bin\\${name}.exe`);

  for (const candidate of candidates) {
    const probe = spawnSync(candidate, ['--version'], { encoding: 'utf8' });
    if (probe.status === 0) return { path: candidate, version: probe.stdout.trim() };
  }
  return null;
}

/**
 * Runs a pg tool with the password in the child environment only. Nothing
 * here may ever place credentials in argv (visible in Task Manager) or echo
 * them on failure — stderr from the tools is safe to surface, PGPASSWORD is
 * not, so the environment object never reaches any log statement.
 */
export function runPgTool(tool, args, password, opts = {}) {
  const result = spawnSync(tool, args, {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, PGPASSWORD: password, PGSSLMODE: 'require' },
    ...opts,
  });
  return {
    ok: result.status === 0,
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };
}

/** Tables whose row counts anchor the manifest. auth/storage are named
 *  explicitly; public is discovered live so new tables are never silently
 *  excluded from verification. */
export const FIXED_COUNT_TABLES = ['auth.users', 'auth.identities', 'storage.buckets', 'storage.objects'];

export async function rowCounts(client) {
  const { rows } = await client.query(
    `select table_name from information_schema.tables
     where table_schema = 'public' and table_type = 'BASE TABLE' order by table_name`,
  );
  const tables = [...rows.map((r) => `public.${r.table_name}`), ...FIXED_COUNT_TABLES];

  const counts = {};
  for (const table of tables) {
    const [schema, name] = table.split('.');
    // Identifiers can't be parameterised; both parts come from the catalog or
    // a fixed list above, never from input.
    const result = await client.query(`select count(*)::int as n from "${schema}"."${name}"`);
    counts[table] = result.rows[0].n;
  }
  return counts;
}

/** Differences between two manifest count maps, as printable lines. */
export function diffCounts(expected, actual) {
  const problems = [];
  for (const table of Object.keys(expected).sort()) {
    if (!(table in actual)) problems.push(`  ${table}: expected ${expected[table]}, table missing`);
    else if (expected[table] !== actual[table])
      problems.push(`  ${table}: expected ${expected[table]}, found ${actual[table]}`);
  }
  for (const table of Object.keys(actual).sort()) {
    if (!(table in expected)) problems.push(`  ${table}: not in the manifest (found ${actual[table]})`);
  }
  return problems;
}

/**
 * Which dump files to delete, given their timestamps. Keeps: everything from
 * the last 14 days, the newest per ISO week for 8 weeks, and the newest 3
 * unconditionally — so a long gap between runs can never prune the only
 * backups that exist. Pure, so the policy is unit-testable with fake dates.
 */
export function pruneList(files, now = new Date()) {
  const DAY = 24 * 60 * 60 * 1000;
  const sorted = [...files].sort((a, b) => b.mtime - a.mtime);
  const keep = new Set(sorted.slice(0, 3).map((f) => f.name));

  for (const file of sorted) {
    const age = now - file.mtime;
    if (age <= 14 * DAY) {
      keep.add(file.name);
      continue;
    }
    if (age <= 8 * 7 * DAY) {
      const week = isoWeekKey(new Date(file.mtime));
      const newestInWeek = sorted.find((f) => isoWeekKey(new Date(f.mtime)) === week);
      if (newestInWeek.name === file.name) keep.add(file.name);
    }
  }
  return sorted.filter((f) => !keep.has(f.name)).map((f) => f.name);
}

function isoWeekKey(date) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

/** Dump files in a directory, newest first, with their mtimes. */
export function dumpFiles(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith('.dump'))
    .map((name) => ({ name, mtime: statSync(join(dir, name)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime);
}

export function timestamp(date = new Date()) {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
}
