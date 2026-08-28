# Measured state

**Generated — do not edit.** Run `npm run state` to refresh; it takes a few minutes because it
runs the real suite and a real production build. Anything less would be an estimate.

Measured on **DESKTOP-MD20NM9** (win32), 2026-08-28, at commit `84b5423`.

A measurement names its machine because the two differ — see CLAUDE.md, "The two machines".
Every number here is true of that commit on that machine and nothing more; re-run rather than
believe a stale one. **UNMEASURED is not zero and not a pass** — it means this run could not
measure it, and the reason is given.

| | measured | how |
|---|---|---|
| Specs | 1507 | `npm run test:ci` |
| Script tests | 246 | `npm run test:scripts` |
| Bundle (initial) | 615.96 kB raw / 153.68 kB transfer | `npm run build` |
| Migrations in the repo | 80 | `supabase/migrations/*.sql` |
| Indexes declared | 32 | `grep -c '^create index' supabase/schema.sql` |
| Ledger findings | 334 (290 fixed, 35 open, 6 obsolete, 2 accepted, 1 regressed) | `npm run audit:check-ledger` |
| Migration parity | dev 80/80, production 80/80 | `npm run db:check-parity` |
| Live schema (columns / policies / indexes) | **UNMEASURED** — deliberately not run here — it reads supabase/.temp/project-ref, so it answers only for whatever was linked last, and the link is global state this command must not change. Run it per project, checking `npm run db:which` first. | `npm run db:check-live` |
