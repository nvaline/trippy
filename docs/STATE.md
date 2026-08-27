# Measured state

**Generated — do not edit.** Run `npm run state` to refresh; it takes a few minutes because it
runs the real suite and a real production build. Anything less would be an estimate.

Measured on **DESKTOP-MD20NM9** (win32), 2026-08-27, at commit `f9c8968` **(working tree dirty)**.

A measurement names its machine because the two differ — see CLAUDE.md, "The two machines".
Every number here is true of that commit on that machine and nothing more; re-run rather than
believe a stale one. **UNMEASURED is not zero and not a pass** — it means this run could not
measure it, and the reason is given.

| | measured | how |
|---|---|---|
| Specs | 1480 | `npm run test:ci` |
| Script tests | 211 | `npm run test:scripts` |
| Bundle (initial) | 611.57 kB raw / 152.33 kB transfer | `npm run build` |
| Migrations in the repo | 79 | `supabase/migrations/*.sql` |
| Indexes declared | 32 | `grep -c '^create index' supabase/schema.sql` |
| Ledger findings | 332 (285 fixed, 37 open, 6 obsolete, 2 accepted, 2 regressed) | `npm run audit:check-ledger` |
| Migration parity | dev 79/79, production 79/79 | `npm run db:check-parity` |
| Live schema (columns / policies / indexes) | **UNMEASURED** — deliberately not run here — it reads supabase/.temp/project-ref, so it answers only for whatever was linked last, and the link is global state this command must not change. Run it per project, checking `npm run db:which` first. | `npm run db:check-live` |
