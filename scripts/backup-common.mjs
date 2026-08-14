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
 * Locates gpg the way pgTool locates the Postgres tools: PATH first, then the
 * copy Git for Windows ships (gpg 2.4.x under usr/bin) — present on this
 * machine while no standalone GnuPG is, which is what made the offsite step
 * unrunnable here until this resolver existed (F-169).
 */
export function gpgTool() {
  const candidates = ['gpg', 'C:\\Program Files\\Git\\usr\\bin\\gpg.exe'];
  for (const candidate of candidates) {
    const probe = spawnSync(candidate, ['--version'], { encoding: 'utf8' });
    if (probe.status === 0) return { path: candidate, version: probe.stdout.split('\n')[0].trim() };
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

/**
 * The grant/revoke statements supabase/schema.sql declares, in file order.
 *
 * A restore cannot be trusted to carry these. pg_dump's ACL output is purely
 * additive — it emits GRANTs and no REVOKE for public tables — while
 * `pg_restore --clean` re-CREATEs every object, at which point Supabase's
 * ALTER DEFAULT PRIVILEGES hand anon and authenticated ALL over again. Nothing
 * in the dump can narrow that back, so every privilege a migration revoked
 * comes back on restore. That is F-215: it silently un-hardened dev on
 * 2026-08-05, including F-186's payment-handle scoping and F-057's anon
 * EXECUTE revokes.
 *
 * schema.sql is the source read rather than the migrations because
 * db:check-sync already proves the two agree, and one readable file beats
 * replaying 23 of them. Statements are replayed verbatim in order: grants and
 * revokes are idempotent, so applying them to an already-correct project is a
 * no-op.
 */
export function declaredGrantStatements(schemaSql) {
  const withoutComments = schemaSql
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n');

  // Anchored to the start of a line, NOT matched anywhere: schema.sql's
  // grant/revoke atoms all begin their own statement, while the word can also
  // appear inside a quoted POLICY NAME — `create policy "members can revoke
  // invites"` — where an unanchored match starts mid-identifier and produces
  // `revoke invites" on …`, which is not SQL. That exact statement broke the
  // 2026-08-14 rehearsal's re-hardening step (F-279): the policy split
  // postdated the previous rehearsal, so the extractor's dormant bug fired the
  // first time the file contained the keyword inside a name. The quoted-
  // identifier variant of the house rule about guards that read source.
  return [...withoutComments.matchAll(/^\s*(?:grant|revoke)\b[^;]*;/gim)]
    .map((match) => match[0].replace(/\s+/g, ' ').trim());
}

/**
 * Re-applies those statements. Returns them so a caller can log what it ran.
 * Ordering matters (a revoke then a narrower grant), hence sequential.
 */
export async function applyDeclaredGrants(client, schemaSql) {
  const statements = declaredGrantStatements(schemaSql);
  for (const statement of statements) {
    await client.query(statement);
  }
  return statements;
}

/**
 * The names schema.sql revokes something from, derived from the declared
 * statements rather than hardcoded, so a new RPC is covered the moment its
 * revoke/grant pair is added to the reference.
 */
export function guardedObjects(schemaSql) {
  const tables = new Set();
  const functions = new Set();

  for (const statement of declaredGrantStatements(schemaSql)) {
    if (!/^revoke/i.test(statement)) continue;
    const table = statement.match(/on table public\.(\w+)/i);
    if (table) tables.add(table[1]);
    const fn = statement.match(/on function public\.(\w+)/i);
    if (fn) functions.add(fn[1]);
  }

  return { tables: [...tables].sort(), functions: [...functions].sort() };
}

/**
 * Exactly which table privileges schema.sql's declared statements leave ABSENT
 * for anon/authenticated, and which guarded functions anon may nevertheless
 * execute — replayed in file order, because the file's own order is the
 * contract (a revoke then a narrower grant).
 *
 * This replaced a blanket rule ("a guarded table shows no SELECT/UPDATE at
 * all") on 2026-08-14, when the rehearsal's verify flagged five tables and
 * three functions that were all CORRECT: tables whose revoke covers only
 * UPDATE legitimately keep SELECT for RLS to govern (media, itinerary_items,
 * shopping_items…), and the three deliberately anon-executable RPCs
 * (recent_client_report_count, preview_experience_invite,
 * hours_since_last_backup) are *granted* to anon two lines below their revoke.
 * Every one of those objects postdates the previous rehearsal — the blanket
 * rule was never wrong while it was running, only while it wasn't.
 *
 * A COLUMN grant deliberately does not clear the table-level absence:
 * `grant select (id, display_name) on profiles` restores columns, not the
 * table privilege, and information_schema.table_privileges agrees.
 */
export function declaredAbsentPrivileges(schemaSql) {
  const absentTable = new Set(); // "table|PRIVILEGE|role"
  const guardedFunctions = new Set();
  const anonExecutableFunctions = new Set();

  const ROLES = ['anon', 'authenticated'];
  const PRIVS = ['select', 'insert', 'update', 'delete'];

  for (const statement of declaredGrantStatements(schemaSql)) {
    const lower = statement.toLowerCase();
    const isRevoke = lower.startsWith('revoke');
    const fn = lower.match(/on function public\.(\w+)/);
    const table = lower.match(/on table public\.(\w+)/);
    const head = lower.split(/\s+on\s+/)[0];
    const tail = lower.split(isRevoke ? / from /
      : / to /)[1] ?? '';
    const roles = tail.replace(/;$/, '').split(',').map((r) => r.trim());

    if (fn) {
      if (isRevoke) {
        guardedFunctions.add(fn[1]);
        if (roles.includes('anon') || roles.includes('public')) anonExecutableFunctions.delete(fn[1]);
      } else if (roles.includes('anon') || roles.includes('public')) {
        anonExecutableFunctions.add(fn[1]);
      }
      continue;
    }
    if (!table) continue;

    const privs = head.includes(' all') || head.includes('all ')
      ? PRIVS
      : PRIVS.filter((p) => head.includes(p));
    // `grant select (col, …)` is a COLUMN grant; the table privilege stays absent.
    const isColumnGrant = !isRevoke && /^\s*grant\s+\w+\s*\(/.test(lower);

    for (const priv of privs) {
      for (const role of ROLES) {
        const affects = roles.includes(role) || roles.includes('public');
        if (!affects) continue;
        const key = `${table[1]}|${priv.toUpperCase()}|${role}`;
        if (isRevoke) absentTable.add(key);
        else if (!isColumnGrant) absentTable.delete(key);
      }
    }
  }

  return { absentTable, guardedFunctions, anonExecutableFunctions };
}

/**
 * The privileges anon/authenticated actually hold on the objects schema.sql
 * restricts — the shape F-215 silently changed.
 *
 * Deliberately narrow: only the exact privileges the declared statements leave
 * absent (see declaredAbsentPrivileges). A whole-catalog ACL diff would report
 * Supabase's own objects and ACCEPTED.md's deliberate anon helpers as drift on
 * every run — and a noisy check gets ignored, which is worse than no check.
 */
export async function restrictedPrivileges(client, schemaSql) {
  const { absentTable, guardedFunctions, anonExecutableFunctions } = declaredAbsentPrivileges(schemaSql);
  const tables = [...new Set([...absentTable].map((key) => key.split('|')[0]))];

  const { rows: tableRows } = await client.query(
    `select table_name, grantee, privilege_type
       from information_schema.table_privileges
      where table_schema = 'public'
        and table_name = any($1)
        and privilege_type in ('SELECT', 'INSERT', 'UPDATE', 'DELETE')
        and grantee in ('anon', 'authenticated')
      order by table_name, grantee, privilege_type`,
    [tables],
  );
  const held = tableRows.filter((r) => absentTable.has(`${r.table_name}|${r.privilege_type}|${r.grantee}`));

  // `anon=` catches the explicit grant Supabase's defaults hand every new
  // function; `{=X` catches execute left open to PUBLIC. Both are what the
  // declared revokes exist to remove — except where a declared grant hands
  // execute back to anon on purpose.
  const flaggableFunctions = [...guardedFunctions].filter((fn) => !anonExecutableFunctions.has(fn));
  const { rows: functionRows } = await client.query(
    `select p.proname
       from pg_proc p
      where p.pronamespace = 'public'::regnamespace
        and p.proname = any($1)
        and (p.proacl is null or p.proacl::text like '%anon=%' or p.proacl::text like '{=X%')
      order by p.proname`,
    [flaggableFunctions],
  );

  return {
    tableGrants: held.map((r) => `${r.table_name}.${r.privilege_type} -> ${r.grantee}`),
    functionsExecutableByAnon: functionRows.map((r) => r.proname),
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
