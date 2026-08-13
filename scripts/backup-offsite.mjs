/**
 * The second copy (F-169).
 *
 * Every backup this repo takes has lived in one folder on one machine — real
 * user emails, bcrypt hashes and photos. That survives a bad migration and a
 * bad script; it does not survive a dead disk, a theft or a fire. The dumps
 * were verified and the restore rehearsed, and none of that helps if there is
 * only one of them.
 *
 * WHAT THIS IS, AND WHAT IT TRUSTS. The archive is encrypted **here**, with
 * gpg symmetric AES-256, before it is written anywhere else. The destination
 * is a folder that something else syncs offsite — OneDrive on this machine —
 * so the sync service is a dumb pipe that only ever holds ciphertext. No
 * account to create, no API key, no vendor trusted with users' data.
 *
 * THE PASSPHRASE MUST NOT LIVE ONLY ON THIS MACHINE, and that is the whole
 * point rather than a footnote. Encrypting the offsite copy with a key that
 * exists only on the laptop you are protecting against losing leaves you with
 * an unreadable archive and a false sense of safety — strictly worse than
 * knowing you had no backup. Put it in a password manager, or on paper. This
 * script refuses to run without one and says so.
 *
 * Encryption is gpg rather than anything hand-rolled: it is installed, it is
 * authenticated (a corrupted archive fails to decrypt rather than yielding
 * garbage), and its KDF is not something this repo should be inventing.
 *
 *   npm run db:backup:offsite            # encrypt + copy + verify
 *   npm run db:backup:offsite -- --dest <path>
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, statSync, unlinkSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { PROD, BACKUP_ROOT, SECRETS_FILE, readSecret, pgTool, gpgTool, dumpFiles, pruneList, timestamp } from './backup-common.mjs';

const require = createRequire(import.meta.url);
const pg = require('pg');

/** Default destination: the OneDrive folder already syncing on this machine. */
const DEFAULT_DEST = join(homedir(), 'OneDrive', 'trippy-backups');

function destination() {
  const flag = process.argv.indexOf('--dest');
  return flag !== -1 && process.argv[flag + 1] ? process.argv[flag + 1] : DEFAULT_DEST;
}

async function main() {
  const passphrase = readSecret('BACKUP_PASSPHRASE');
  if (!passphrase) {
    console.error(
      `db:backup:offsite: no BACKUP_PASSPHRASE.\n\n` +
        `Add it to ${SECRETS_FILE} (gitignored) as:\n` +
        `  BACKUP_PASSPHRASE=<a long random passphrase>\n\n` +
        `AND STORE IT SOMEWHERE THAT IS NOT THIS MACHINE — a password manager, or paper.\n` +
        `An encrypted offsite backup whose key died with the laptop is not a backup;\n` +
        `it is an unreadable file and a false sense of safety.`,
    );
    process.exit(1);
  }

  if (!existsSync(BACKUP_ROOT)) {
    console.error(`db:backup:offsite: nothing to copy — ${BACKUP_ROOT} does not exist. Run npm run db:backup first.`);
    process.exit(1);
  }

  // Resolved rather than assumed on PATH: this machine has no standalone
  // GnuPG, only the copy Git for Windows ships.
  const gpg = gpgTool();
  if (!gpg) {
    console.error(
      'db:backup:offsite: gpg not found — not on PATH, and not at Git for Windows\'s usr/bin.\n' +
        'Install GnuPG (or Git for Windows), then re-run.',
    );
    process.exit(1);
  }

  const dest = destination();
  if (!existsSync(dest)) {
    mkdirSync(dest, { recursive: true });
  }

  const stamp = timestamp();
  // RELATIVE names, run from the parent directory. GNU tar reads a Windows
  // path as a remote host spec because of the drive colon -- "Cannot connect
  // to C: resolve failed" -- and --force-local is not available on the bsdtar
  // that Windows also ships. Never handing tar a path containing a colon works
  // on both.
  const parent = join(BACKUP_ROOT, '..');
  const archiveName = `trippy-backup-${stamp}.tar.gz`;
  const archive = join(parent, archiveName);
  const encrypted = join(dest, `${archiveName}.gpg`);

  console.log(`source:      ${BACKUP_ROOT}`);
  console.log(`destination: ${dest}`);

  try {
    // tar from the parent so the archive carries a single top-level folder,
    // which is what makes an accidental extraction tidy rather than a mess of
    // loose files in someone's home directory.
    execFileSync('tar', ['-czf', archiveName, 'trippy-backups'], { cwd: parent, stdio: 'pipe' });
    const rawSize = statSync(archive).size;
    console.log(`archived:    ${(rawSize / 1024 / 1024).toFixed(1)} MB`);

    // --batch --yes so it never prompts; the passphrase arrives on stdin
    // rather than as an argument, which would put it in the process list for
    // every other user on the machine to read.
    const enc = spawnSync(
      gpg.path,
      ['--batch', '--yes', '--symmetric', '--cipher-algo', 'AES256', '--passphrase-fd', '0', '--output', encrypted, archive],
      { input: passphrase, stdio: ['pipe', 'pipe', 'pipe'] },
    );
    if (enc.status !== 0) {
      console.error(`db:backup:offsite: gpg failed:\n${enc.stderr?.toString() ?? ''}`);
      process.exit(1);
    }
    console.log(`encrypted:   ${(statSync(encrypted).size / 1024 / 1024).toFixed(1)} MB → ${encrypted}`);

    // ---- verify, because an untested backup is not a backup ---------------
    //
    // This repo already learned that the hard way: the first restore rehearsal
    // found a silent data-loss mode that exited 0. So the archive is decrypted
    // back out and the newest dump inside it handed to pg_restore --list. A
    // file that cannot be read is not protection, however diligently it was
    // copied.
    const scratch = join(tmpdir(), `trippy-verify-${stamp}`);
    mkdirSync(scratch, { recursive: true });
    try {
      const dec = spawnSync(
        gpg.path,
        ['--batch', '--yes', '--decrypt', '--passphrase-fd', '0', '--output', join(scratch, 'roundtrip.tar.gz'), encrypted],
        { input: passphrase, stdio: ['pipe', 'pipe', 'pipe'] },
      );
      if (dec.status !== 0) {
        console.error(`db:backup:offsite: the encrypted archive does not decrypt:\n${dec.stderr?.toString() ?? ''}`);
        process.exit(1);
      }
      execFileSync('tar', ['-xzf', 'roundtrip.tar.gz'], { cwd: scratch, stdio: 'pipe' });

      const restoredDb = join(scratch, 'trippy-backups', 'db');
      const newest = dumpFiles(restoredDb).sort((a, b) => b.mtime - a.mtime)[0];
      if (!newest) {
        console.error('db:backup:offsite: the archive round-tripped but contains no dump.');
        process.exit(1);
      }
      // pgTool returns { path, version } or null — it probes PG_BIN, PATH and
      // the default install location rather than assuming one.
      const restore = pgTool('pg_restore');
      if (!restore) {
        console.error(
          'db:backup:offsite: pg_restore not found, so the archive cannot be verified.\n' +
            'Install the PostgreSQL 17 client tools or point PG_BIN at their bin directory.\n' +
            'Refusing to report an unverified copy as a backup.',
        );
        process.exit(1);
      }
      const listed = spawnSync(restore.path, ['--list', join(restoredDb, newest.name)], { stdio: 'pipe' });
      if (listed.status !== 0) {
        console.error(`db:backup:offsite: the restored dump is unreadable:\n${listed.stderr?.toString() ?? ''}`);
        process.exit(1);
      }
      const entries = listed.stdout.toString().split('\n').filter((l) => l && !l.startsWith(';')).length;
      console.log(`verified:    decrypted, extracted, ${newest.name} lists ${entries} TOC entries`);
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }

    // ---- prune, on the same schedule as the local copies ------------------
    const existing = readdirSync(dest)
      .filter((name) => name.endsWith('.tar.gz.gpg'))
      .map((name) => ({ name, mtime: statSync(join(dest, name)).mtime.getTime() }));
    const doomed = pruneList(existing);
    for (const name of doomed) unlinkSync(join(dest, name));
    if (doomed.length) console.log(`pruned:      ${doomed.length} old offsite archive(s)`);

    // ---- mark the newest recorded run as having a second copy -------------
    // Informational, and non-fatal on any error: the freshness alarm reads
    // ran_at only, and the offsite copy on disk is real whether or not the
    // flag lands. The password may legitimately be absent on a machine that
    // only ever runs the offsite half against synced dumps.
    const dbPassword = readSecret(PROD.passwordKey);
    if (dbPassword) {
      const client = new pg.Client({
        host: PROD.host,
        port: 5432,
        user: PROD.user,
        database: 'postgres',
        password: dbPassword,
        ssl: { rejectUnauthorized: false },
      });
      try {
        await client.connect();
        await client.query(
          'update backup_runs set offsite = true where id = (select id from backup_runs order by ran_at desc limit 1)',
        );
        console.log('offsite flag: newest backup_runs row marked');
      } catch (error) {
        console.error(`offsite flag NOT recorded: ${error.message}`);
      } finally {
        await client.end().catch(() => undefined);
      }
    }

    // `existing` was read AFTER the new archive was written, so it already
    // includes it — adding one counted it twice and reported 3 on a run that
    // left 2 files on disk.
    console.log(
      `\ndone. ${existing.length - doomed.length} archive(s) offsite.\n` +
        `Remember: without BACKUP_PASSPHRASE these files are unreadable — keep it somewhere that is not this machine.`,
    );
  } finally {
    if (existsSync(archive)) unlinkSync(archive);
  }
}

await main();
