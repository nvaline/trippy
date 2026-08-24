# Measured state

**Generated — do not edit.** Run `npm run state` to refresh; it takes a few minutes because it
runs the real suite and a real production build. Anything less would be an estimate.

Measured on **DESKTOP-MD20NM9** (win32), 2026-08-24, at commit `1d61799` **(working tree dirty)**.

A measurement names its machine because the two differ — see CLAUDE.md, "The two machines".
Every number here is true of that commit on that machine and nothing more; re-run rather than
believe a stale one. **UNMEASURED is not zero and not a pass** — it means this run could not
measure it, and the reason is given.

| | measured | how |
|---|---|---|
| Specs | 1395 | `npm run test:ci` |
| Script tests | 197 | `npm run test:scripts` |
| Bundle (initial) | 608.64 kB raw / 151.14 kB transfer | `npm run build` |
| Migrations in the repo | 71 | `supabase/migrations/*.sql` |
| Indexes declared | 31 | `grep -c '^create index' supabase/schema.sql` |
| Ledger findings | 302 (251 fixed, 42 open, 6 obsolete, 2 accepted, 1 regressed) | `npm run audit:check-ledger` |
| Migration parity | dev 71/71, production 71/71 | `npm run db:check-parity` |
| Live schema (columns / policies / indexes) | **UNMEASURED** — deliberately not run here — it reads supabase/.temp/project-ref, so it answers only for whatever was linked last, and the link is global state this command must not change. Run it per project, checking `npm run db:which` first. | `npm run db:check-live` |
