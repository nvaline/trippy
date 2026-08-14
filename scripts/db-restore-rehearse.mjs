// Restore rehearsal (F-169's "no restore ever rehearsed" clause).
//
// Proves the newest production dump actually restores, end to end, into the
// dev project — then puts dev back exactly as it was from its own dump taken
// at the start. One run therefore exercises TWO full restores, and dev ends
// unchanged (probe users, seed data and all).
//
// The target is the DEV constant and nothing else. There is no flag, argument
// or environment variable that can point this at production: a rehearsal that
// could restore INTO production is a bigger hazard than the one it rehearses.
//
// Restore order is load-bearing, and is the procedure a real disaster restore
// into a fresh project would follow (a fresh project already has the auth and
// storage schemas installed, which is why those two are data-only):
//
//   1. truncate auth.users cascade    — also clears public rows that FK users
//   2. auth data: users, THEN identities, one pg_restore each — a combined
//      -t list restores in TOC order, which puts identities first and loses
//      every row to the users FK. Sessions stay empty: restores log everyone
//      out, which is correct
//   3. public, --clean --if-exists    — full schema + data + policies + grants
//   4. truncate + restore storage.objects data (bucket rows already exist)
//   5. re-apply schema.sql's grant/revoke atoms — a restore can only ADD
//      privileges, never remove them (F-215, see below)
//   6. re-add tables to supabase_realtime — pg_dump with --schema filters
//      never dumps publications, so realtime membership must be reapplied
//
// Steps 5 and 6 exist for the same reason: pg_dump does not carry the thing,
// so the restore has to put it back. Step 5's version is the more dangerous of
// the two, because it fails *open*. pg_dump's ACL output is purely additive —
// GRANTs and not a single REVOKE for public tables — while --clean re-CREATEs
// every object, at which point Supabase's ALTER DEFAULT PRIVILEGES grant ALL
// on it to anon and authenticated. Nothing in the dump narrows that back, so
// every privilege a migration revoked returns. On 2026-08-05 that silently
// handed dev's payment handles back to every signed-in user (undoing F-186)
// and restored anon EXECUTE on eight security-definer functions (F-057), while
// the rehearsal reported PASSED — because row counts were the only thing being
// verified. A real restore into a fresh project must run step 5 too, or it
// rebuilds production with its hardening removed.
//
// Verification is row counts against the dump's manifest, not "it exited 0":
// pg_restore ignores individual errors by default, so the counts are the
// arbiter of whether the data made it. Since F-215 it is also privileges —
// verifyPrivileges() below — because counts cannot see a permission.

import { mkdirSync, writeFileSync, statSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import {
  DEV,
  BACKUP_ROOT,
  SECRETS_FILE,
  readSecret,
  pgTool,
  runPgTool,
  rowCounts,
  diffCounts,
  dumpFiles,
  timestamp,
  applyDeclaredGrants,
  restrictedPrivileges,
} from './backup-common.mjs';

const SCHEMA_REFERENCE = 'supabase/schema.sql';

const require = createRequire(import.meta.url);
const pg = require('pg');

const DB_DIR = join(BACKUP_ROOT, 'db');
const REHEARSAL_DIR = join(BACKUP_ROOT, 'rehearsals');

async function main() {
  const argDump = argValue('--dump');

  const password = readSecret(DEV.passwordKey);
  if (!password) {
    console.error(`db:restore:rehearse: no ${DEV.passwordKey} in ${SECRETS_FILE}.`);
    process.exit(1);
  }

  const dump = pgTool('pg_dump');
  const restore = pgTool('pg_restore');
  if (!dump || !restore) {
    console.error('db:restore:rehearse: pg_dump/pg_restore not found (install PostgreSQL 17 client tools or set PG_BIN).');
    process.exit(1);
  }

  // ---- locate the production dump to rehearse --------------------------
  const candidates = dumpFiles(DB_DIR).filter((f) => f.name.includes('-production-'));
  const dumpName = argDump ?? candidates[0]?.name;
  if (!dumpName) {
    console.error(`db:restore:rehearse: no production dump found in ${DB_DIR}. Run "npm run db:backup" first.`);
    process.exit(1);
  }
  const dumpPath = argDump ?? join(DB_DIR, dumpName);
  const manifestPath = dumpPath.replace(/\.dump$/, '.manifest.json');
  if (!existsSync(manifestPath)) {
    console.error(`db:restore:rehearse: ${manifestPath} is missing — cannot verify a restore without its manifest.`);
    process.exit(1);
  }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));

  console.log(`rehearsing into: ${DEV.name} (${DEV.ref})`);
  console.log(`dump under test: ${dumpName ?? dumpPath}`);

  mkdirSync(REHEARSAL_DIR, { recursive: true });
  const stamp = timestamp();
  const log = { startedAt: new Date().toISOString(), dump: dumpName ?? dumpPath, steps: [] };

  // ---- safety net: dev's own state, dumped first ------------------------
  const devDumpPath = join(REHEARSAL_DIR, `dev-pre-${stamp}.dump`);
  const devPre = await withClient(password, rowCounts);
  const safety = runPgTool(
    dump.path,
    ['-h', DEV.host, '-p', '5432', '-U', DEV.user, '-d', 'postgres', '--format=custom', '--no-owner',
     '--schema=public', '--schema=auth', '--schema=storage', '--file', devDumpPath],
    password,
  );
  if (!safety.ok || statSync(devDumpPath).size === 0) {
    console.error(`db:restore:rehearse: could not take dev's safety dump; aborting before touching anything.\n${safety.stderr}`);
    process.exit(1);
  }
  log.steps.push({ step: 'dev safety dump', file: devDumpPath, bytes: statSync(devDumpPath).size });
  console.log(`dev safety dump taken (${(statSync(devDumpPath).size / 1024).toFixed(0)} kB) — dev will be restored from it afterwards`);

  const publication = await withClient(password, snapshotPublication);
  log.steps.push({ step: 'publication snapshot', tables: publication.length });

  // ---- restore production's dump into dev -------------------------------
  console.log('restoring production dump into dev...');
  await applyDump(restore.path, dumpPath, password, log);

  const afterProd = await withClient(password, rowCounts);
  const prodProblems = diffCounts(manifest.rowCounts, afterProd);
  log.steps.push({ step: 'verify vs production manifest', problems: prodProblems });
  if (prodProblems.length) {
    console.error('\nrestored dev does NOT match the production manifest:\n' + prodProblems.join('\n'));
    console.error(
      '\nIf the mismatch is a whole table, dev and production schemas may have diverged\n' +
        '(a migration applied to one and not the other) — check "npm run db:status" on both.\n' +
        'Dev is currently holding PRODUCTION data; continuing to restore dev from its safety dump.',
    );
    process.exitCode = 1;
  } else {
    console.log(`verified: all ${Object.keys(manifest.rowCounts).length} table counts match the production manifest ✓`);
  }
  await verifyPrivileges(password, log, 'the production restore');

  // ---- put dev back ------------------------------------------------------
  console.log('restoring dev from its safety dump...');
  await applyDump(restore.path, devDumpPath, password, log);
  await withClient(password, (client) => restorePublication(client, publication));

  const afterRestore = await withClient(password, rowCounts);
  const devProblems = diffCounts(devPre, afterRestore);
  log.steps.push({ step: 'verify dev round-trip', problems: devProblems });
  if (devProblems.length) {
    console.error('\ndev did NOT round-trip cleanly:\n' + devProblems.join('\n'));
    console.error(`dev's pre-rehearsal dump is kept at ${devDumpPath} — do not delete it until dev is verified.`);
    process.exitCode = 1;
  } else {
    console.log(`verified: dev round-tripped — all ${Object.keys(devPre).length} table counts match its pre-rehearsal state ✓`);
  }
  await verifyPrivileges(password, log, 'the dev round-trip');

  log.finishedAt = new Date().toISOString();
  log.ok = process.exitCode !== 1;
  const logPath = join(REHEARSAL_DIR, `rehearsal-${stamp}.json`);
  writeFileSync(logPath, JSON.stringify(log, null, 2));
  console.log(`${log.ok ? 'REHEARSAL PASSED' : 'REHEARSAL FAILED'} — log: ${logPath}`);
}

/** The six-step restore sequence documented at the top of this file. */
async function applyDump(pgRestore, dumpPath, password, log) {
  await withClient(password, (client) => client.query('truncate auth.users cascade'));
  // profiles must be emptied EXPLICITLY, and the reason is a removed
  // constraint: this cascade used to reach profiles through its FK to
  // auth.users, but F-243 deliberately dropped that FK (deletion anonymises
  // rather than cascades) — so profiles now SURVIVES the truncate, and
  // handle_new_user, firing per COPYed user below, collides with the surviving
  // ids and aborts the whole COPY. Measured 2026-08-14: "1 error ignored" and
  // ZERO users restored. Its own cascade clears the ~26 profile-FK'd tables,
  // every one of which the public restore below recreates from the dump.
  await withClient(password, (client) => client.query('truncate table public.profiles cascade'));

  // One invocation per table, in FK order. A single `-t users -t identities`
  // restore emits the tables in TOC order, which put identities first and
  // discarded every row on the users FK — found by the first rehearsal run.
  step(log, 'auth data: users', runPgTool(pgRestore, [
    ...devConn(), '--data-only', '-n', 'auth', '-t', 'users', dumpPath,
  ], password));
  step(log, 'auth data: identities', runPgTool(pgRestore, [
    ...devConn(), '--data-only', '-n', 'auth', '-t', 'identities', dumpPath,
  ], password));

  // DROP TABLE public.media fails inside the -n public restore — measured, and
  // named by Postgres itself: the storage.objects policy "uploader can delete
  // their media file" subqueries public.media, storage policies are not in the
  // drop set, and a table another schema's policy depends on cannot drop. The
  // table therefore SURVIVES --clean while its PK/FK constraints drop in their
  // own statements — so without this truncate every restore APPENDS its rows
  // (6 became 36 became 66 across the 2026-08-14 runs) and the duplicate ids
  // then break the PK's re-creation, which cascades into "no unique
  // constraint" on every FK pointing here. Emptied first, the surviving table
  // takes the COPY exactly and every constraint rebuilds clean. The cascade
  // only reaches tables the restore recreates anyway.
  await withClient(password, (client) => client.query('truncate table public.media cascade'));

  step(log, 'public schema + data', runPgTool(pgRestore, [
    ...devConn(), '--clean', '--if-exists', '--no-owner', '-n', 'public', dumpPath,
  ], password));

  await withClient(password, (client) => client.query('truncate storage.objects'));
  step(log, 'storage.objects data', runPgTool(pgRestore, [
    ...devConn(), '--data-only', '-n', 'storage', '-t', 'objects', dumpPath,
  ], password));

  // A restore cannot narrow a privilege (see backup-common's
  // declaredGrantStatements). Without this the restored project silently loses
  // every revoke its migrations ever made — F-215.
  const schemaSql = readFileSync(SCHEMA_REFERENCE, 'utf8');
  const applied = await withClient(password, (client) => applyDeclaredGrants(client, schemaSql));
  log.steps.push({ step: 're-apply declared grants', statements: applied.length });
  console.log(`  re-applied ${applied.length} declared grant/revoke statements from ${SCHEMA_REFERENCE}`);
}

/**
 * Fails the rehearsal if anon/authenticated hold a privilege schema.sql
 * revokes. Row counts prove the data survived; this proves the *permissions*
 * did, which is the half that silently did not on 2026-08-05.
 */
async function verifyPrivileges(password, log, label) {
  const schemaSql = readFileSync(SCHEMA_REFERENCE, 'utf8');
  const held = await withClient(password, (client) => restrictedPrivileges(client, schemaSql));
  const problems = [
    ...held.tableGrants.map((g) => `restricted table privilege held: ${g}`),
    ...held.functionsExecutableByAnon.map((f) => `function executable by anon/PUBLIC: ${f}()`),
  ];

  log.steps.push({ step: `verify privileges (${label})`, problems });
  if (problems.length) {
    console.error(`\nprivileges after ${label} do NOT match ${SCHEMA_REFERENCE}:\n` + problems.join('\n'));
    process.exitCode = 1;
  } else {
    console.log(`verified: no restricted privilege held by anon/authenticated after ${label} ✓`);
  }
}

/** pg_restore treats per-object errors as warnings and keeps going; that is
 *  wanted here (auth owns objects we can't drop), so failures surface via the
 *  count verification, and stderr is logged for the rehearsal record. */
function step(log, name, result) {
  const ignored = result.stderr.match(/errors ignored on restore: (\d+)/)?.[1] ?? '0';
  log.steps.push({ step: name, exit: result.status, errorsIgnored: Number(ignored) });
  if (Number(ignored) > 0) {
    console.log(`  ${name}: ${ignored} error(s) ignored by pg_restore (see rehearsal log; counts are the arbiter)`);
    log.steps.at(-1).stderrTail = result.stderr.split('\n').slice(-30).join('\n');
  }
}

function devConn() {
  return ['-h', DEV.host, '-p', '5432', '-U', DEV.user, '-d', 'postgres'];
}

async function withClient(password, fn) {
  const client = new pg.Client({
    host: DEV.host,
    port: 5432,
    user: DEV.user,
    database: 'postgres',
    password,
    ssl: { rejectUnauthorized: false },
  });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

async function snapshotPublication(client) {
  try {
    const { rows } = await client.query(
      `select schemaname, tablename from pg_publication_tables where pubname = 'supabase_realtime'`,
    );
    return rows;
  } catch {
    return [];
  }
}

/** Dropping a table removes it from its publications, and restoring it does
 *  not put it back — without this, realtime silently stops after a restore.
 *  The same step belongs in a REAL restore; it is documented in CLAUDE.md. */
async function restorePublication(client, snapshot) {
  const { rows: current } = await client.query(
    `select schemaname, tablename from pg_publication_tables where pubname = 'supabase_realtime'`,
  );
  const have = new Set(current.map((r) => `${r.schemaname}.${r.tablename}`));
  for (const { schemaname, tablename } of snapshot) {
    if (have.has(`${schemaname}.${tablename}`)) continue;
    await client.query(`alter publication supabase_realtime add table "${schemaname}"."${tablename}"`);
    console.log(`  re-added to supabase_realtime: ${schemaname}.${tablename}`);
  }
}

function argValue(flag) {
  const at = process.argv.indexOf(flag);
  return at !== -1 ? process.argv[at + 1] : undefined;
}

if (process.argv[1]?.endsWith('db-restore-rehearse.mjs')) {
  await main();
}
