---
name: db-migrations
description: Changing trippy's Supabase schema or RLS policies — versioned migrations in supabase/migrations, the db:* npm scripts, the global project link, keeping schema.sql and database.types.ts in sync, seeding dev, and the dry-run trap. Use when adding or altering a table, policy, function, index or trigger, regenerating database types, or pushing schema changes to dev or production.
---

# Database migrations

Safety-critical rules from this runbook are ALSO kept resident in CLAUDE.md ("Deploy and database
tripwires"); this file is the full detail.


The Supabase CLI is a devDependency. Schema/RLS changes go through versioned migrations in
`supabase/migrations/`, **not** by pasting SQL into the dashboard:

```
npm run db:new -- <name>   # create supabase/migrations/<timestamp>_<name>.sql
npm run db:which           # which project is currently linked
npm run db:status          # local vs remote migration history
npm run db:push            # apply pending migrations to the linked project
npm run db:push:dry        # preview what db:push would apply, without applying it
npm run db:seed            # seed dev with test data (refuses anything that isn't dev)
npm run db:seed:dry        # preview the seed
npm run db:link:dev        # switch the link to dev
npm run db:link:prod       # switch the link to production
npm run db:gen-types       # regenerate database.types.ts — after any table change
npm run db:check-live      # does the LINKED project's real schema match schema.sql? (F-178)
npm run db:check-parity    # do BOTH projects have every migration in the repo? (F-170)
```

**The link is global state** in `supabase/.temp/project-ref` — there is no per-command target. So
`db:push` applies to whatever was linked last, which is the one genuinely dangerous thing about this
setup. `db:status` and `db:push` print the linked ref first for that reason. Apply to dev, verify,
then switch and apply to production.

Confirm with the user before pushing to production. `npm run db:push:dry` shows what would be
applied without applying it — a real dry run prints a `DRY RUN: migrations will *not* be pushed`
banner and `"dryRun": true`. If you don't see both, it wasn't one.

**Never dry-run by forwarding the flag** (`npm run db:push -- --dry-run`). In PowerShell the `--`
separator doesn't survive, and because `--dry-run` is also a valid *npm* flag, npm silently swallows
it instead of erroring — which once pushed a production migration for real (2026-08-03) in the
belief it was a preview. The wrapper now detects the swallowed flag via `npm_config_dry_run` and
**refuses with exit 1** instead of pushing, but treat that as a tripwire, not a workflow. The same
trap does not affect `db:new -- <name>`, whose argument is positional rather than a flag npm
recognises. `db:push` itself is a wrapper (`scripts/db-push.mjs`) that forwards flags explicitly, so
invoking it directly — `node scripts/db-push.mjs --dry-run` — works from any shell.

`db:seed` and `db:seed:dry` route through the same wrapper for the same reason, behind
`scripts/seed-guard.mjs`, which refuses to seed anything that isn't dev.

**After editing `seed.sql`, `db:seed` silently does nothing.** The CLI hashes each seed file into
the remote's `supabase_migrations.seed_files` and executes only files it has never recorded; an
edited file gets a "hash update" and its SQL never runs, while the command still says "Finished".
To re-seed after an edit, first run `delete from supabase_migrations.seed_files;` in the **dev**
project's SQL editor, then `npm run db:seed` — and trust it only if the output contains
"Seeding data from supabase/seed.sql...". Full instructions live at the top of `seed.sql`.

Docker is **not** installed here. `db:new`, `db:push`, `db:status` and `migration repair` all connect
straight to the remote and work fine. `db pull`, `db diff` and `db dump` need a shadow database and
will fail — don't reach for them.

`supabase/schema.sql` is no longer the source of truth. It's the annotated reference: one readable
file with the reasoning behind every table and policy, which migrations don't preserve. Keep it in
sync **in the same commit as the migration** — the migrations are what's real.

That sync is enforced, not remembered:

```
npm run db:check-sync      # also runs in CI
```

It compares the objects each side declares — policies, functions, named constraints, extensions,
tables, **indexes**, and grant/revoke atoms (per privilege, object and role) — and fails naming exactly what's
missing from which side. It compares **two files**, never a file to a database: for that, run
`npm run db:check-live` (below), which reads `information_schema.columns`, `pg_policies` and
`pg_indexes` from the *linked* project. Constraints in `schema.sql` must be
**named** (`constraint foo_length check (...)`) or the check can't see them. This exists because the
hand-sync promise lasted exactly one migration before the file went stale.

> This paragraph read "only the probes do that" until 2026-08-07 (**F-198**) — true when written,
> falsified by the fix documented twelve lines below it, and left standing in the direction that
> discourages using the fix. If you change what a check covers, the sentence describing its limits
> is part of the change.

**That caveat is not theoretical, and it cost real time on 2026-08-04.** Both databases were carrying
an object no migration declared — dev a `media.thumb_path` column, production a `default auth.uid()`
on `itinerary_item_attendees.invited_by` — with `db:check-sync`, `tsc`, `db:status` and CI all green
throughout. The dev one surfaced only because a new migration adding the same column failed with
`42701`; the production one only because that prompted a manual `gen types` diff of the two projects.
Both are reconciled (F-176, F-177), and the check that would have caught them now exists:

```
npm run db:check-live     # compares the LINKED project's real schema to schema.sql
```

It reads `information_schema.columns`, `pg_policies` and `pg_indexes` from the linked project and
diffs them against what `schema.sql` declares — columns (type, nullability, default), policy names,
index names. Since `db:check-sync` already proves `schema.sql` and the migrations agree, matching the
live database against `schema.sql` gives live-vs-migrations transitively, without replaying SQL.

Three things to know before relying on it:

- **It checks whatever is linked**, and prints the ref first for the same reason `db:push` does. To
  cover both projects you run it twice, either side of a link switch.
- **It needs a database password**, in `.env.audit` as `SUPABASE_DB_PASSWORD_DEV` /
  `SUPABASE_DB_PASSWORD_PROD` (Project Settings → Database → Database password). The pooler URL
  `supabase link` writes carries only the user and host; the CLI keeps the password in the OS
  credential store, which this script deliberately does not read.
- **It cannot run in CI**, for that reason — so F-178 is *reduced, not closed*. Getting it into CI
  means database credentials in repo secrets, a decision nobody has made. `npm run test:scripts`
  (its unit tests) does run in CI; the live check does not.

Scope is columns, policies and indexes. Constraints, functions, grants and extensions are not
compared — each normalises badly (Postgres rewrites check expressions and reformats function bodies)
and a noisy check gets ignored, which is worse than no check. Both projects were verified clean by it
on 2026-08-04: **124 columns, 53 policies, 14 indexes**, identical on each.

**The link is global state, which is why parity needs its own check.**

```
npm run db:check-parity   # both projects, by constant — never the linked one
```

`db:status` answers for whatever was linked last, so it can only ever describe one project and
*which* one depends on `supabase/.temp/project-ref`. Nothing compared the two until 2026-08-10, and
production spent that session **four migrations behind** while every local check stayed green —
`db:check-parity` caught it on its first run (F-170).

It names both refs by constant and never reads the link (the pooler host differs per project, so
"read the linked pooler URL" would be quietly wrong here), reports **both** directions — a version a
database has and the repo does not means SQL was applied by hand, the F-176/F-177 shape — and exits
non-zero on drift so it works as a gate before a deploy.

It needs database passwords, so like `db:check-live` it **cannot run in CI**. Run it before pushing
to production, and again afterwards. Its own invariants are pinned by `test:scripts`, which can.

**Before any production push:** `npm run db:backup` first, then link, then `db:push:dry` and confirm
*both* the `DRY RUN` banner and `"dryRun": true`, then push, then `db:check-live` and
`db:check-parity` against production — then **switch the link back to dev**. Leaving it on
production is how the next `db:push` goes somewhere nobody intended.

Why this matters: before migrations existed, changes were hand-applied with no record. A block of
policy fixes was handed over as SQL, believed applied, and silently wasn't — leaving the client
calling an RPC that didn't exist. Nothing could have detected that. Don't go back to that workflow.

**A migration that changes a table also changes the TypeScript.** Regenerate in the same commit:

```
npm run db:gen-types       # rewrites src/app/core/database.types.ts from the linked project
```

`src/app/core/database.types.ts` is generated — never hand-edit it — and the Supabase client is
typed with it (`SupabaseClient<Database>`), so a renamed or dropped column becomes a **build
failure** instead of a runtime one. Before this existed, every `.from().select()` returned
effectively `any` and each store asserted its own hand-copied row shape through `as unknown as`,
which meant `npm run typecheck` stayed green while the app broke (F-152). Verified by simulation: a
renamed column produces 8 type errors.

Two consequences worth knowing:

- **`schema.sql` and `database.types.ts` are guarded by different things.** `db:check-sync` compares
  the reference against the migrations; `tsc` compares the *client code* against the generated
  types. Neither checks the other, and neither reads the live database — only the probes do.
- **Columns constrained by `check (x in (…))` rather than a Postgres enum arrive as `string`.** The
  narrowing lives in `src/app/core/db-enums.ts` and `theme-preference.ts`, one function per column,
  each falling back to the column's default. Add a value to a check constraint and that is the file
  to update.

If you ever do need the user to run SQL directly (something migrations can't express, or a one-off
inspection query):

- Give the SQL as a plain markdown code block in the chat response — never via the Bash tool (e.g. `cat <<'EOF' ... EOF`), since the tool-call wrapper can get copy-pasted along with the actual command and produce a confusing syntax error.
- Present the complete statement in its own fenced block, not interleaved with explanation or split across multiple partial snippets, and only ask the user to run it after that block.
- Every time you ask the user to run a migration — including a repeat ask later in the same conversation — reprint the full SQL again. Never say "run the SQL above" or "the command I gave earlier."

## Additive-first once a native (store) build ships — the version-lever doctrine (WP-A5)

Today every client deploys with the database: the web app is rebuilt and published from the same
`main` a migration lands on, so a breaking schema change and the client that needs it go out
together. **A bundled native client breaks that assumption.** An App Store / Play build lives on
phones for weeks against a forward-only-migrating schema, so a migration that drops a column,
renames one, or tightens a policy can strand every installed copy — F-181's stale-*chunk* problem
transposed into a stale-*client* one.

The brake is `client_requirements` (the version lever, AS-23): a per-platform `min_build` the native
app reads at launch, blocking itself behind the forced-upgrade screen when it is below the floor. It
exists so that, **the day the first native build ships, this becomes doctrine:**

- **Migrations are additive-first.** Add columns/tables/policies; do not drop or rename anything a
  shipped native build still reads, and do not narrow a policy a shipped build depends on, in the
  same migration that assumes the new shape.
- **A genuinely breaking change is a THREE-step dance, not one migration:** (1) ship a native build
  that tolerates both shapes; (2) raise `min_build` by migration and wait out the fleet (the old
  builds force-upgrade themselves); (3) only then land the destructive migration. Raising the floor
  is the one legitimate write to `client_requirements`, and it is a migration — never a runtime
  call (the table revokes writes from every client role).
- **The web still deploys with the database and is never gated** (`environment.nativeBuild` is null
  on web), so none of this constrains web-only work. It binds the moment a versioned binary is in
  users' hands.

Until a native build ships this is dormant — the floors sit at 0 and nothing reads them — but the
lever is deliberately in place *first*, because the first breaking migration after launch is exactly
when it is too late to add.

