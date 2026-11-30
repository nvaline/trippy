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

**On Supabase Free (portfolio mode, from 2026-11-30) this is the only backup there is.** Free gets
no automatic backups — Supabase's own FAQ says to dump with the CLI and keep copies offsite — so
there is no platform restore to fall back on, and the nightly task below is the whole safety net.
Free also **pauses** a project after 7 days of low activity; a paused project can be resumed from
the dashboard for up to a year after it paused (Supabase docs, read 2026-11-30), and after that only
a downloaded backup restores it. A paused production also fails the backup itself, which the
dead-man's switch would report. UptimeRobot's database keep-alives (the `deploy` skill) keep both
projects active.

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

## Automation and the dead-man's switch (2026-08-13)

The backup runs itself now — a Windows Scheduled Task on the owner's desktop, daily at 03:30:

```
npm run backup:task:dry     # print what would be registered, change nothing
npm run backup:task:setup   # register (or replace) the task, then read it back
```

`scripts/backup-task.ps1` is what the task executes: `db:backup`, then `db:backup:offsite` only
when `BACKUP_PASSPHRASE` is present in `.env.audit` (its absence logs SKIP, not FAIL — a machine
without the passphrase can still take the local backup). Log at
`~\trippy-backups\logs\backup-task.log`. Three things learned registering it, each measured:

- **An S4U principal needs an elevated shell to register** ("Access is denied" from a normal one),
  so the default is Interactive — runs while logged on, and a locked screen counts. The gap (a
  reboot nobody logged into) is exactly what the staleness alarm below catches. `-ServiceMode`
  selects S4U from an elevated shell.
- **An Interactive task opens its console in the user's session.** The task's first-ever run died
  0xC000013A — console terminated — which is what a mystery PowerShell window at 03:30 invites.
  The action carries `-WindowStyle Hidden`.
- **gpg is not on this machine's PATH**; `gpgTool()` in `backup-common.mjs` resolves Git for
  Windows's bundled copy (2.4.7) the way `pgTool` resolves Postgres.

**Failure is visible without anyone reading that log.** Every fully-healthy `db:backup` records a
row in `backup_runs` (direct postgres write; RLS on, zero policies, client roles revoked — F-276's
pattern), `hours_since_last_backup()` exposes the age as a bare integer to anon — the SECOND
deliberate anon-EXECUTE exception, `recent_client_report_count`'s footing exactly, accepted in
`audit/ACCEPTED.md` — and `uptime.yml` fails past **48h**, which tolerates one slept night
(`StartWhenAvailable` catches those on wake) and pages on two. An empty table reads 999999, so
"never backed up" alarms rather than coalescing into silence. The recording is deliberately
non-fatal in both directions that matter: a mirror failure skips the write (the alarm fires), and
a write failure never fails the backup (the dump is real either way).

`BACKUP_PASSPHRASE` was added to this machine's `.env.audit` the same day and the complete path
proven through the real scheduler — offsite encrypted, copied, round-trip verified, newest
`backup_runs` row `offsite = true`. One more measured trap: **the scheduled task runs whatever is
checked out** — with `main` checked out before PR #51 merged, `backup-task.ps1` did not exist in
the working tree and the task died `0xFFFD0000` having logged nothing. A task pointing into a git
working tree inherits its branch state.

The passphrase's off-machine escrow was owner-confirmed the same evening. F-169 **closed
2026-08-13** on its stated condition (the uptime alarm's first green run against production).
Restores still log every user out — recorded as the design decision it is.

## The 2026-08-14 rehearsal: four dormant defects in one morning

The first rehearsal since 2026-08-05 (~20 migrations of drift) failed four different ways before
passing — each defect dormant since its trigger landed, each of which would have fired during a
REAL production restore. Full story in `audit/fixes/2026-08-14.md`; the operational facts:

- **F-279**: the grant re-application's extractor matched `revoke` inside the policy NAME
  `"members can revoke invites"` and crashed the restore mid-flight. Anchored to line starts now.
  If a rehearsal ever dies between "restoring production dump into dev" and "restoring dev from
  its safety dump", **the crashed run's own `dev-pre-*.dump` is the only healthy snapshot — a
  fresh run would snapshot the corruption as its new safety net.** Repair from the OLD dump.
- **F-280**: the privilege verify's blanket rule false-alarmed on every guarded object added
  since it was written. It is now a precise absence model (`declaredAbsentPrivileges`), and the
  real schema's anon-executable set is pinned to exactly the three ACCEPTED.md exceptions.
- **F-281**: `DROP TABLE public.media` fails in every `-n public` restore (a `storage.objects`
  policy depends on the table), the survivor loses its PK, and data ACCUMULATES across restores.
  `applyDump` truncates media first now. Same survival applies to `is_experience_member` /
  `is_experience_admin` — they keep pre-restore BODIES on a restore into a live project.
- **F-282 (HIGH)**: `truncate auth.users cascade` stopped clearing `profiles` when F-243 removed
  the FK, so `handle_new_user` collided with surviving ids and the auth COPY died wholesale —
  **zero users, reported as "1 error ignored"**. `applyDump` truncates profiles explicitly now.
  A real recovery would have shipped a database nobody can sign in to.

The standing lesson: **a recovery path exercises couplings nothing else exercises and decays at
the speed of everyone else's fixes — F-243 was correct, complete, probed, and still broke the
restore, because no probe restores.** Rehearse on a schedule, not after incidents; run 4 passed
all four verifications.

**2026-08-17: rehearsed again, PASSED CLEAN on the first run** — the current measurement. This was
the first rehearsal since the push-delivery / version-lever / blocking work landed (~6 migrations
past 2026-08-14), against a fresh production dump (`trippy-production-20260817T152547Z.dump`,
414 kB, 128 rows across 35 tables). All 35 table counts matched the manifest across both restores,
including the three new tables (`device_push_tokens`, `push_send_runs`, `client_requirements`); no
restricted privilege leaked to `anon`/`authenticated` after either restore, so F-215's hardening
survives a restore for the enlarged surface (the new definer functions + grants, the fail-open
push trigger, the RLS-zero-policy tables); the `supabase_realtime` publication re-added; **107**
grant/revoke atoms re-applied; dev round-tripped byte-identical (`db:check-live` green, baseline
41/41 after). No new dormant defects — the four 2026-08-14 fixes held. Log:
`~/trippy-backups/rehearsals/rehearsal-20260817T152619Z.json`.

