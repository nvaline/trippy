---
name: db-backup
description: Backing up and restoring trippy's production database and storage — npm run db:backup, the restore rehearsal into dev, what pg_dump omits (publications, storage files), and why a restore silently un-hardens privileges. Use when running or verifying a backup, rehearsing a restore, or actually restoring production.
---

# Backups and restore (F-169)


Two commands, built and first exercised 2026-08-05:

```
npm run db:backup             # verified pg_dump of production + storage-file mirror
npm run db:backup -- --db-only   # skip the storage mirror, explicitly
npm run db:restore:rehearse   # prove the newest dump restores, end to end, into dev
```

`db:backup` dumps production's `public`, `auth` and `storage` schemas (custom format, privileges
kept — schema.sql declares explicit grant/revoke atoms and a restore must not resurrect a table
more exposed than the one that was lost), verifies the archive with `pg_restore --list`, writes a
row-count manifest alongside it, mirrors the `avatars` and `media` buckets incrementally, and
prunes old dumps (everything ≤14 days, newest per ISO week to 8 weeks, newest 3 unconditionally).
The mirror **never deletes local files**: a remote wipe is the disaster this exists for, and it
must not propagate into the last copy. **Supabase's own database backups exclude storage files on
every plan** — the mirror is not an optimization, it is the only copy of the photos.

Both scripts are **link-independent and hard-targeted**: backup connects to production by
constant, the rehearsal restores into dev by constant, and no flag can retarget either. The two
projects live on different poolers (dev `aws-0-ca-central-1`, production `aws-1-us-west-2`, both
Postgres 17.6 via the session pooler on 5432 — pg_dump cannot use the transaction pooler on 6543).
Needs the PostgreSQL 17 client tools (installed 2026-08-05, command-line tools only; `PG_BIN`
overrides the location) and, beyond the existing `.env.audit` keys, `SUPABASE_SERVICE_ROLE_PROD`
for the mirror. Everything lands in `~\trippy-backups\`, which holds real user emails, bcrypt
hashes and photos — **treat that folder like production itself**, and it is the thing to copy
offsite, encrypted, when an offsite destination is chosen (still open).

The rehearsal dumps dev first, restores the production dump into dev, verifies **every table's
row count** against the manifest, then restores dev from its own dump and verifies the round-trip
— two full restores per run, dev ends byte-identical (`db:check-live` green afterwards). Restore
order is load-bearing and documented in `scripts/db-restore-rehearse.mjs`; the real-restore
procedure for a dead production project is the same sequence into a fresh project. Three lessons
the first rehearsal (2026-08-05) actually caught, which is the point of rehearsing:

- **A combined `-t users -t identities` data-only restore loses every identity row** — pg_restore
  emits tables in TOC order, identities landed before users, and the FK discarded them silently
  (exit 0, "1 error ignored"). One invocation per table, in FK order. Row counts were the arbiter,
  not the exit code.
- `ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin` statements in the dump fail as non-superuser
  (11 ignored errors per restore). The *failures* are harmless — the target already has those
  defaults — but do not read that as "privileges are fine after a restore". Those very defaults are
  what re-grants ALL on every re-created object; see the next bullet.
- **pg_dump with `--schema` filters never dumps publications**, so a restore silently detaches
  every table from `supabase_realtime` and realtime stops. The rehearsal snapshots and re-adds
  membership; a real restore must do the same (the script's `restorePublication` is the reference).
- **A restore cannot narrow a privilege, so it silently un-hardens the database** (F-215, found
  2026-08-05 and the reason the security probes finally ran). `--clean` re-CREATEs every object,
  Supabase's default privileges grant ALL on it to `anon`/`authenticated`, and pg_dump's ACL output
  is **purely additive** — verified in the dumps: not one `REVOKE` for any public table. So a
  revoke the migrations made can come back. Measured, not assumed, and **not uniform**: `profiles`
  regained SELECT and `comments` regained UPDATE, while `media`'s revoked UPDATE survived — no
  mechanism examined explains that mix, so treat the blast radius of any given restore as unknown
  and *verify* rather than reason about it. On dev this re-exposed the payment handles (undoing
  F-186) and gave `anon` EXECUTE on eight definer functions (F-057), while the rehearsal printed
  PASSED — row counts were the only thing verified, and **counts cannot see a permission**. The
  rehearsal now re-applies `schema.sql`'s grant/revoke atoms after each restore and *verifies* them
  (`applyDeclaredGrants` / `verifyPrivileges`); **a real restore must run that step too**, or it
  rebuilds production with its hardening removed. Contrast the publication defect above: that one
  fails closed and visibly, this one fails open and silently.

Still open after 2026-08-05: no offsite copy, no automation (runs when run — by decision, after
meaningful data or schema changes), and restores log every user out (sessions are deliberately not
restored). F-169 is reduced, not closed.

