# Backup and restore

**Status: partial. Read the "What is still missing" section before relying on any of this.**

Written 2026-08-05 in response to F-169. Production has held real user data since 2026-08-04.

## What was measured, not assumed

Measured 2026-08-05 with `supabase backups list --project-ref mbbgexgpxcljjukjkgav`:

```json
{"region":"us-west-2","walg_enabled":true,"pitr_enabled":false,"backups":[],"physical_backup_data":{}}
```

Read that carefully, because `walg_enabled: true` looks reassuring and is not:

- **`pitr_enabled: false`** — no point-in-time recovery. There is no "roll back to 14:32" option.
- **`backups: []`** — no restorable backup is exposed to us. Supabase takes its own daily backups on
  paid plans and surfaces them here; this list being empty is the finding.

So before today, the true recovery position for a dropped table, a bad migration, or a successful
attack was: **nothing**. That is what F-169 said, and measuring it confirmed it rather than
softening it.

## What exists now

```
npm run db:backup                          # dump the LINKED project
npm run db:backup -- --dry-run             # connect and count, write nothing
npm run db:restore -- --from backups/<dir>            # dry run (the default)
npm run db:restore -- --from backups/<dir> --confirm  # actually write
```

`scripts/backup.mjs` writes one JSON file per table plus a `manifest.json` into
`backups/<ref>_<timestamp>/`. The manifest records the project, the timestamp, and — the part that
matters at restore time — the **foreign-key-safe table order**, computed from the live schema rather
than hardcoded, so it cannot drift as tables are added.

`backups/` is gitignored. These files contain emails, message text and payment handles; committing
one would be a worse data incident than the one it protects against.

**The link is global state.** Both scripts print the linked ref first and label it `PRODUCTION`, for
the same reason `db:push` does — there is no per-command target, so `db:backup` dumps whatever
`supabase link` last pointed at. Run it twice, either side of a link switch, to cover both projects.

### Credentials

Both scripts need a database password in `.env.audit` (gitignored), keyed per project:

```
SUPABASE_DB_PASSWORD_DEV=...
SUPABASE_DB_PASSWORD_PROD=...
```

From Supabase dashboard → Project Settings → Database → Database password. This is the same
convention `db:check-live` uses, and for the same reason: the pooler URL `supabase link` writes
carries only the user and host, and the CLI keeps the password in the OS credential store, which
nothing in this repo reaches into.

### Why not `supabase db dump` or `pg_dump`

`supabase db dump` runs `pg_dump` inside a container and **fails without Docker**, which is not
installed on this machine — the same constraint `CLAUDE.md` records for `db pull` and `db diff`.
There is no local `pg_dump` either. So the backup is written in Node against the `pg` client the
repo already depends on for `db:check-live`, using `json_agg` so that Postgres does the serialising
and jsonb, arrays, numerics and timestamps round-trip through its own representation.

If Docker is ever installed, `supabase db dump` is the better tool and this script should be
reconsidered — it would capture schema, functions and grants too, which this one does not.

## What is still missing

This is the honest part, and none of it is a detail.

### 1. Photos are not backed up

The media bytes live in Supabase Storage, which is **excluded from database backups on every plan**,
including paid ones. `npm run db:backup` captures the `media` *rows* — captions, paths, who uploaded
what — but not a single image. After a storage loss those rows would restore pointing at objects
that no longer exist.

For a product whose first MVP promise is a shared photo timeline, this is the largest remaining
exposure. Fixing it means downloading every object, which needs a service-role key that this repo
deliberately does not hold, so it is a decision rather than an oversight.

### 2. Accounts are not backed up

`auth.users` is not captured. Restoring `public` rows into a project whose users are gone leaves
every `user_id` unresolved — the data would be there and nobody could sign in to it.

This was deliberate: copying password hashes onto a laptop in a gitignored folder is its own
vulnerability, and a worse one than the gap it closes. The real fix is a plan with managed backups,
not a local file.

### 3. Nothing is scheduled

Both scripts are manual. A backup that depends on someone remembering is a backup that stops
happening in week three. Automating it means database credentials in GitHub secrets — the same
decision `db:check-live` is blocked on (F-178), and the same one that would let the live-schema
check run in CI.

### 4. **The restore has never been rehearsed**

`scripts/restore.mjs` has never been run against a live database, because no database password
existed in the working copy when it was written. Its pure logic is unit-tested
(`npm run test:scripts` — column alignment, batching, manifest validation); its behaviour against
Postgres is reasoned, not observed.

**A backup you have not restored is a hypothesis.** F-169 named exactly this, and it cannot close
until the rehearsal below has been done.

## The rehearsal to run first

Against **dev**, not production, and before trusting any of this:

1. `npm run db:link:dev`
2. Put `SUPABASE_DB_PASSWORD_DEV` in `.env.audit`.
3. `npm run db:backup` — confirm the row counts match what dev actually holds.
4. Delete something recoverable in the dev dashboard (a seeded experience).
5. `npm run db:restore -- --from backups/<dir>` — read the dry run.
6. `npm run db:restore -- --from backups/<dir> --confirm --truncate`
7. Open the dev app and confirm the data is genuinely back and usable, not merely present.

Record the date and the outcome here when it is done. Until that line exists, this document
describes intent.

**Last rehearsed:** never.

## Safety properties of the restore

Worth knowing before an incident, since that is when it will be read:

- **Dry run is the default.** Writing requires `--confirm`.
- **A non-empty table is skipped** unless `--truncate` is passed, so a partial loss cannot be turned
  into a total one by a reflexive restore.
- **One transaction, constraints deferred.** A failure rolls back completely; there is no
  half-restored state to reason about at 3am.
- The linked ref is printed and labelled before anything happens.

## The decision this does not make

Everything above is a floor built from what the repo can do by itself. The actual durability
question — **a Supabase plan with daily backups and PITR** — costs money and is the owner's call.
Given production now holds real user data, the honest framing is that the current position is
"recoverable only from a manual dump somebody remembered to take", and paid backups plus storage
coverage is what changes that.

F-169 is therefore **reduced, not closed.**
