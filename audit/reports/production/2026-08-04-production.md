# trippy production audit — 2026-08-04

**Auditor:** trippy-production-auditor · **Mode:** full (first run of this lane, round 13)
**Commit:** `248009e` · **Verified by execution:** `npm audit --omit=dev` (0 vulnerabilities),
`npm run db:which` / `npm run db:push:dry` (both markers present, dev up to date),
`npm run db:check-sync` (green), **production migration state measured by relinking**
(`db:link:prod` → `db:status` → `db:link:dev`, read-only, link restored and confirmed),
DNS resolution of `itrippy.net`'s mail records
(`audit/probes/archive/production/2026-08-04-f168-deliverability-dns.mjs`), the GitHub
branch-protection API, and the live Supabase pricing/backup docs fetched today rather than
remembered. Not run (owned by other lanes, commit unchanged since round 12 verified them): lint,
typecheck, specs, build, RLS probes.

## Summary

The code lanes are in better shape than the operations around them. If this had 200 users today,
the sharpest failures are: **user data cannot be restored** — no backup exists on the apparent
free plan, no restore has ever been rehearsed, and storage objects (the photos) are excluded from
database backups on *every* plan; **nobody would find out** something broke — no uptime check, no
alerting, client errors die in the user's own console (F-044), and free-tier server logs evaporate
after 1 day; and **production already disagrees with the repo** — it is 2 migrations behind dev, so
two findings the ledger marks `fixed` (F-151, F-161) are still live in production, which is the
release process failing silently while stakes are zero. The single most important structural point:
several launch prerequisites everyone has mentally filed under "waiting on the hosting decision"
are not actually blocked by it — error monitoring, backups, DMARC, legal drafting and a
migration-parity check can all proceed today.

## Verification run

```
npm audit --omit=dev                → found 0 vulnerabilities
npm run db:which                    → linked to: iyajwrexifaeqqnkepvy
npm run db:link:prod && db:status   → …{"local":"20260804162302","remote":""},
                                       {"local":"20260804170419","remote":""}   ← the drift
npm run db:link:dev && db:which     → linked to: iyajwrexifaeqqnkepvy  (restored)
npm run db:push:dry                 → DRY RUN banner + "dryRun": true, upToDate (dev)
npm run db:check-sync               → matches (policies…indexes, grants)
node …/2026-08-04-f168-deliverability-dns.mjs:
  DKIM  resend._domainkey.itrippy.net → present
  SPF   send.itrippy.net              → v=spf1 include:amazonses.com ~all
  MX    send.itrippy.net              → feedback-smtp.us-east-1.amazonses.com
  DMARC _dmarc.itrippy.net            → ENOTFOUND        ← F-168's measurable half
gh api repos/nvaline/trippy/branches/main/protection → 403
  "Upgrade to GitHub Pro or make this repository public to enable this feature."
git tag --list                      → (empty)
supabase.com docs (fetched today):  "We automatically back up all Pro, Team, and Enterprise
  Plan projects on a daily basis." … "We recommend that free tier plan projects regularly
  export their data using the Supabase CLI db dump command" … "Database backups do not
  include objects you store via the Storage API. Restoring an old backup does not restore
  objects you deleted after that backup."
supabase.com/pricing (fetched today): log retention 1 day (Free) / 7 (Pro) / 28 (Team).
```

Not verifiable from here: which plan either Supabase project is on (needs the dashboard; nothing
in the repo records it — that gap is part of H1), and F-168's actual spam placement (needs a real
production send to a real inbox, which this run's rules forbid — the DNS half was measured
instead).

## Findings

### HIGH

#### H1. There is no data-durability story: no backups, no rehearsed restore, and the photos are outside database backups on any plan  ·  F-169
- **Where:** nowhere — which is the finding. `grep -ri backup` across the repo matches only the
  auditor roster lines in `CLAUDE.md`/`AUDITOR-CONVENTIONS.md`. No runbook, no plan record, no
  restore procedure, no storage-bucket copy strategy.
- **Evidence:** Supabase's own docs, fetched today: automatic daily backups exist for **Pro plans
  and above**; free-tier projects are told to run `supabase db dump` themselves — which this
  machine cannot do (`CLAUDE.md`: no Docker, `db dump` fails). And on *every* plan: *"Database
  backups do not include objects you store via the Storage API… Restoring an old backup does not
  restore objects you deleted after that backup."* The `media` bucket — the app's emotional core —
  is therefore unprotected even after a Pro upgrade unless something copies it. The repo does not
  record which plan production is on, so nobody can state its backup posture without dashboard
  access.
- **Why it matters:** work backwards from failure: a migration corrupts a table, or a bad sweep
  empties the bucket (the delete sweep in `experience.service.ts:273-301` is a live, tested code
  path that removes storage objects in bulk). Today the answer to "restore it" is: there is
  nothing to restore from, and nobody has ever tried. An untested backup is a hypothesis; an
  absent one is a promise to lose data.
- **Fix sketch:** before the first real user: (1) upgrade production to Pro *or* schedule an
  off-site `pg_dump` from a machine that can run one; (2) decide and implement a `media`/`avatars`
  bucket copy (even a weekly scripted download is infinitely better than none); (3) write
  `docs/backups.md` — plan, frequency, retention, and the restore steps; (4) rehearse one restore
  into a scratch project and record the date it worked. (1) is a $25/mo decision, none of it is
  blocked on hosting.
- **Confidence:** CONFIRMED for the repo's silence and the platform behaviour (docs quoted above);
  PLAUSIBLE for the free-plan assumption (unrecorded — itself part of the finding).
- **Effort:** M
- **Severity note, stated honestly:** production holds zero user data today by design, so nothing
  can currently be lost — that is why this is HIGH and not CRITICAL. It becomes CRITICAL the day
  the first real user exists, because an unrecoverable loss has unbounded cost. It is
  **must-have-before-any-real-user**, first row of the launch-blocker table's durability entries.

### MEDIUM

#### M1. Production is two migrations behind dev, nothing notices, and the ledger's `fixed` rows are only true of dev  ·  F-170
- **Where:** production project `mbbgexgpxcljjukjkgav` migration history vs
  `supabase/migrations/` (19 local, 17 remote).
- **Evidence:** measured this run: `db:status` against production returns
  `{"local":"20260804162302","remote":""}` and `{"local":"20260804170419","remote":""}` — the
  round-11 indexes (F-151) and the `handle_new_user` truncation (F-161). Both rows sit in the
  ledger as `fixed`, verified against **dev**. Production still runs the un-truncated trigger: if
  signups were re-enabled today, the measured signup-500 (F-161's probe: HTTP 500,
  `profiles_display_name_length` violation) exists in production while the audit memory says it's
  gone. `CLAUDE.md`'s Verified working section still reads "17 migrations… no migration has been
  added", which is now false (docs-lane handoff).
- **Why it matters:** not for today's users (there are none, and signups are off) but for what it
  proves: "apply to dev, verify, then switch and apply to production" is discipline with no
  tripwire, and it has now drifted silently within 24 hours of the last parity check. The same
  gap, post-launch, is how a client that assumes an index or a fixed trigger meets a database that
  has neither.
- **Fix sketch:** immediate: `npm run db:link:prod && npm run db:push:dry`, confirm the two, push,
  link back (owner-confirmed, per CLAUDE.md's rule). Structural: a CI job with a
  `SUPABASE_ACCESS_TOKEN` secret that runs `supabase migration list` against **both** refs and
  fails on local/remote mismatch — parity becomes a check instead of a memory. Also note in the
  fix that pushing cannot be "rolled back": every migration here is forward-only, so ordering
  (schema before the client that needs it, never a drop before the client stops using it) is the
  only rollback story the database has — worth one paragraph in CLAUDE.md's migration section
  when the CI check lands.
- **Confidence:** CONFIRMED (executed against production, read-only).
- **Effort:** S

#### M2. Nothing watches production: no uptime check, no alerting, and server logs are gone after one day  ·  F-171
- **Where:** the whole observability surface. Client half already on the ledger as F-044
  (`app-error-handler.ts:19-21` — `console.error`, nothing leaves the device). This row is the
  server half: no availability monitoring, no alert channel, and free-tier **log retention of
  1 day** (pricing page, fetched today), so an incident reported "last weekend" is uninvestigable
  — the API/Postgres logs no longer exist.
- **Evidence:** no monitoring/alerting configuration exists anywhere in the repo or (per the
  recorded dashboard state in CLAUDE.md) in either project; the scale lane's handoff adds that
  free-tier projects **pause after 1 week of inactivity** — and production, with zero users, is
  exactly the project that generates no activity. It responded to `db:status` today, so it is not
  paused *now*; nothing would notice or announce it when it does.
- **Why it matters:** monitoring is data, alerting is someone finding out. A bug that throws on
  every page load for a subset of users is invisible until someone emails (F-044); this row means
  even *total downtime* has the same detection story, and the forensic record for anything not
  caught within 24 hours is already destroyed.
- **Fix sketch:** today, host not needed: a free uptime monitor (e.g. any 5-minute pinger) against
  `https://mbbgexgpxcljjukjkgav.supabase.co/auth/v1/health`, alerting to the owner's email — this
  also keeps the project un-paused as a side effect. When a host exists, add the app URL. Log
  retention rides the Pro upgrade already argued in H1 (7 days). Wiring the F-044 error handler to
  a real sink (Sentry's free tier works from a static origin — a DSN needs no host) closes the
  client half; that swap is the one named place the handler was built to be.
- **Confidence:** CONFIRMED for what exists (nothing) and the retention number; PLAUSIBLE for the
  pause applying (plan unrecorded, same caveat as H1).
- **Effort:** S

#### M3. The legal surface is zero: no privacy policy, no terms, no data-export path — for an app that collects photos, location, emails and payment handles  ·  F-172
- **Where:** absent everywhere: no route, template or document contains a privacy policy or terms
  (`grep -rni "privacy|terms"` across `src/` matches nothing relevant); no export mechanism
  exists in the app or as a runbook.
- **Evidence:** what the app holds per user: email (the account), display name, avatar, photos,
  free-text chat/comments, payment handles, expense amounts, and typed location text. What leaves
  it: location queries + origin to Nominatim, and trip/expense names to Venmo/PayPal (both on
  `ACCEPTED.md` — this row is the *disclosure obligation*, not a re-report). The auth roadmap's
  own D2 already lists "a hosted privacy policy and a data-deletion callback" as missing
  infrastructure. A deletion request today is unhonourable by the application — that half is
  F-129 (auth) and F-162 (code); an *access/export* request has no path either, which no existing
  row covers.
- **Why it matters:** these become obligations the moment there is one real user (an EU user makes
  them legally enforceable ones), and none of them can be satisfied retroactively in a hurry. The
  policy also decides open questions other rows defer to it — `ACCEPTED.md`'s deleted-comments
  retention entry explicitly waits on "the app gains a privacy policy (which may impose the TTL)".
- **Fix sketch:** draft privacy policy + ToS now (drafting is blocked on nothing; hosting them is
  the same static-host decision as everything else); write a manual export runbook (per-user SQL
  across the ~18 tables referencing `profiles`, plus their storage folders) and a manual deletion
  runbook (dashboard auth-user delete + the F-162 FK inventory); link policy/ToS from signup.
  Must-have-before-any-real-user; the *self-serve* versions are before-scale.
- **Confidence:** CONFIRMED (absence verified by grep and route walk).
- **Effort:** M (drafting + runbooks; self-serve flows are separate, larger work)

#### M4. F-168 verified as far as this run can: the DNS half of deliverability is measurably missing — no DMARC record on `itrippy.net`  ·  F-168 (existing row, this lane's to verify)
- **Where:** DNS for `itrippy.net`; production SMTP is Resend, sender `no-reply@itrippy.net`
  (CLAUDE.md auth-config table).
- **Evidence:** the archive probe (output above): DKIM present at `resend._domainkey.itrippy.net`
  and aligned (d=itrippy.net); SPF present on the Resend return-path (`send.itrippy.net`,
  amazonses include); **`_dmarc.itrippy.net` → ENOTFOUND**. So SPF and DKIM pass but no DMARC
  policy exists, on a freshly registered domain (zone SOA serial is 1) — exactly the posture
  Gmail/Yahoo's post-2024 sender requirements penalise, and consistent with the owner's observed
  spam placement.
- **What verification still needs that this run doesn't have:** the placement itself. Re-testing
  it requires a production email send to a real inbox (a signup confirmation or reset), which
  creates production rows and sends mail — outside this run's rules. Owner-run: one signup to a
  Gmail seed inbox after the DNS fix, read the `Authentication-Results` header.
- **Fix sketch:** publish `_dmarc.itrippy.net TXT "v=DMARC1; p=none; rua=mailto:<owner-inbox>"`
  (monitoring mode — safe, cannot reject legitimate mail), re-test placement, then ratchet toward
  `p=quarantine` once reports are clean. Expect some residual warmup time on a cold domain
  regardless. Status: **stays open, MEDIUM**, cause now measured rather than assumed.
- **Confidence:** CONFIRMED for the DNS state (measured, probe archived); the placement remains
  owner-observed.
- **Effort:** S

### LOW

#### L1. No abuse ceiling beyond auth: one member can fill the shared bucket, and PostgREST calls are unmetered  ·  F-173
- **Where:** bucket definitions (`schema.sql`, `storage.buckets` inserts): `media` 15 MB/object,
  `avatars` 5 MB/object — the *only* ceilings. No per-user or per-experience quota, no object
  count limit, no write rate limit anywhere (auth endpoints have Supabase's own limits — that
  surface is F-139, auth lane).
- **Evidence:** the media INSERT policy checks membership, nothing else; 67 uploads of 15 MB by
  one member exhausts the free tier's 1 GB for every user of the app, and a buggy client retry
  loop does it by accident. Not executed (it would be true by construction and would consume dev
  quota to prove).
- **Why it matters:** low today — every user arrives via an invite from someone who trusts them —
  but it is the cost-control sibling of F-164: the scarcest quota in the system has no
  per-principal bound.
- **Fix sketch:** a per-experience cap enforced where writes happen (a count/size check inside a
  definer RPC or policy subquery on `media` insert); anything finer-grained (true rate limiting)
  honestly needs the edge tier the app deliberately doesn't have, and should wait for evidence of
  abuse.
- **Confidence:** CONFIRMED for the config values (read); PLAUSIBLE for the loop (not executed).
- **Effort:** M

#### L2. Interrupted photo operations leave two unreconciled states, and nothing ever lists orphans  ·  F-174
- **Where:** `timeline-photo.store.ts:232-249` (upload: storage object first, `media` row second);
  `photo-detail.component.ts:456-466` (delete: storage object first, row second — deliberately,
  the comment records the RLS-subquery reason: once the row is gone, the storage DELETE policy's
  lookup fails and the object becomes unremovable).
- **Evidence:** the states an interruption can leave: (a) upload dies between the two writes → an
  orphaned object no UI shows, counting against the app's scarcest quota (F-164) until the whole
  *experience* is deleted — the folder-driven sweep (`experience.service.ts:273-301`) is the only
  reconciliation and only runs then; (b) delete dies between the two → a ghost `media` row that
  renders as a broken image forever. Neither state is counted, listed, or repaired anywhere.
- **Why it matters:** each needs a failure in a narrow window, so LOW — but both are invisible
  when they happen, and (a) accumulates cost silently. The delete-side ordering is correct given
  the RLS constraint; the gap is that nothing reconciles, not that the order is wrong.
- **Fix sketch:** an owner-run orphan report (list each experience folder, diff against
  `media.storage_path`) documented alongside H1's backup runbook; for (b), have the timeline
  filter rows whose sign attempt failed rather than rendering a dead `<img>` — which also covers
  any historical ghost.
- **Confidence:** CONFIRMED (both orderings read directly; unambiguous).
- **Effort:** S

### INFO

#### I1. `main` cannot be protected on the current GitHub plan, CI is advisory, and nothing is ever tagged  ·  F-175
- **Where:** GitHub repo `nvaline/trippy` (private, free plan).
- **Evidence:** branch-protection API returns 403 *"Upgrade to GitHub Pro or make this repository
  public to enable this feature."* `ci.yml` runs on every push and PR (both jobs verified green on
  a real runner, round 1 era) but nothing can require it before merge; `git tag --list` is empty,
  so no build is identifiable as "the release" — today that costs nothing because nothing
  deploys.
- **Why it matters:** the day a host exists and deploys track `main`, an unprotected `main` with
  advisory CI means a broken push deploys. Filed INFO now so the constraint (plan, not
  configuration) is on record before that day.
- **Fix sketch:** when hosting lands: either GitHub Pro / public repo for required checks, or make
  the deploy step itself run the verify suite first (deploy-from-CI makes CI the gate regardless
  of branch protection). Start tagging (`v0.x`) when the first deploy happens.
- **Confidence:** CONFIRMED (API response quoted).
- **Effort:** S

**Genuinely clean, stated positively rather than filed:** `npm audit --omit=dev` — 0
vulnerabilities, 10 production dependencies, all actively maintained, `package-lock.json` +
`npm ci` pin CI builds; secret hygiene — the only committed keys are the two publishable keys
(on `ACCEPTED.md`), `.env.audit` is gitignored, the Resend SMTP credential lives only in the
dashboard, and a public-repo event tomorrow would require rotating nothing; environment separation
— `db:which`/`db:push:dry` both work as documented (executed), `fileReplacements` verified in
`angular.json`, dev/prod storage keys distinct; the payment surface has not drifted —
`payment-links.ts` is still a pure string builder, no funds, no credentials, no API calls.

## The launch-blocker table (mandatory artifact)

Ordered by what must happen first. **A = must-have before any real user; B = must-have before
scale.** Items marked ⚡ are *not* blocked on the hosting decision and can start today.

| # | blocker | why it blocks | smallest thing that unblocks it | blocked on |
|---|---|---|---|---|
| 1 | ⚡ Production schema parity (F-170) — **A** | prod still runs two known-fixed defects; every later step assumes the schema the repo describes | `db:link:prod` → `db:push:dry` → push → relink (10 min, owner-confirmed) | nothing |
| 2 | ⚡ Backups + one rehearsed restore + a bucket copy (F-169) — **A** | first user's data is otherwise unrecoverable; cost unbounded | Pro upgrade on production + `docs/backups.md` + one restore drill + scripted bucket pull | a $25/mo decision |
| 3 | ⚡ Error monitoring off-device (F-044's monitoring half) — **A** | a crash affecting every user on a route is invisible until someone emails | Sentry (or similar) free-tier DSN dropped into `AppErrorHandler` — the single named place it was built for | nothing — a DSN needs no host |
| 4 | ⚡ DMARC + placement re-test (F-168) — **A** | confirmation email in spam ≈ no confirmation email; signups die at step one | one `_dmarc` TXT record (`p=none` + rua), then one owner-run seed-inbox test | DNS access only |
| 5 | ⚡ Privacy policy + ToS drafted; export/deletion runbooks (F-172, with F-129/F-162) — **A** | obligations exist from user one; deletion/export requests currently unhonourable | draft the two documents; two runbooks (manual is fine at launch) | drafting: nothing; hosting the pages: same decision as #6 |
| 6 | **The hosting decision** (F-118, F-044) — **A** | gates the deployed origin, Site URL, sign-in re-enable, SPA rewrite, CSP/security headers, custom domain, deploy+rollback pipeline, and (per `docs/mobile-evaluation.md`) future universal links | pick any static host; add the origin to Site URL + redirect list; wire deploy-from-CI so CI becomes the gate (F-175) | a decision — everything above it deliberately does not wait for it |
| 7 | ⚡ Uptime check + alert channel (F-171) — **A** | downtime/pause detection is currently "a user emails"; also keeps the free project un-paused | free pinger on the Supabase health endpoint → owner email; add app URL after #6 | nothing for the Supabase half |
| 8 | Sign-in rollout bundle (F-118 close-out, F-135 dead-end, signups on) — **A** | production auth is deliberately off; the "check your inbox" branch has never run against a live production signup | after #6: real Site URL, signups on, one full signup walked on production before announcing | #6, #4 |
| 9 | Photo cost controls (F-164, F-165 — scale lane's rows) — **B** | free tier holds ~1.5 trips; first bill shock is photos | client-side downscale + thumbnails (scale report's sketch) | nothing, but survivable at friends-and-family volume |
| 10 | Storage abuse cap (F-173) + orphan report (F-174) — **B** | one member or one bug can consume the shared quota invisibly | per-experience cap; owner-run orphan diff | nothing |
| 11 | Log retention ≥ 7 days (rides #2's Pro upgrade) — **B** | week-old reports become investigable | included in Pro | #2 |

What the hosting decision does *not* block — the answer to "what can proceed": rows 1–5 and 7
above, which is most of the A-list. The decision's true blast radius is #6's cell plus row 8, and
`CLAUDE.md` already names it the most-blocking decision; the un-named half this round adds is that
five of the seven other launch blockers were implicitly waiting behind it for no technical reason.

## Regression pass

This lane owns no `fixed` rows (first run; F-168 was pre-assigned and is verified above, still
open). Adjacent rows re-verified:

| ID | Re-verified how | Result |
|---|---|---|
| F-044 (open, pre-split) | read `app-error-handler.ts` — still `console.error` only; no CSP/headers/host anywhere | still open; its monitoring half is launch-blocking and **not** host-blocked (table row 3) |
| F-166 (fixed, scale) | DNS shows the Resend config is real (DKIM/SPF/MX records live); CLAUDE.md records the dashboard half | holds — its residue is F-168 |
| F-118 (open, auth) | not re-measured (the `verify` probes are the auth lane's); CLAUDE.md's recorded state unchanged | unchanged, still gated on hosting |
| F-129 / F-162 (open, auth/code) | referenced by M3; no deletion/export path appeared since | still open, consumed as inputs to F-172 |

Nothing regressed. One ledger-accuracy note filed as M1 rather than a regression: F-151/F-161 are
correctly `fixed` against dev, but production does not yet contain either fix.

## Handoffs

- **docs:** `CLAUDE.md` "Verified working" says "17 migrations… no migration has been added" —
  19 exist and production has 17 (F-170's evidence); the section needs its re-verification ritual.
- **auth:** when production signups re-open, F-135's "check your inbox" dead-end becomes the very
  first screen every real user sees while F-168 is still tuning — those two compound.
- **scale:** the Pro-upgrade decision (H1 here) changes the free-tier ceilings their whole report
  is priced against; worth a one-line re-baseline when it happens.
- **code:** F-174's ghost-row case would be cheaply absorbed by having the timeline filter rows
  whose sign attempt failed (they already track per-row sign results in `signRows`).

## Since the last report

First report in this lane. Inherited items resolved: the scale lane's two production handoffs
(free-tier pause → folded into F-171; SMTP-as-launch-item → F-166 verified fixed, residue F-168
verified and still open). Pre-assigned F-168 verified to the limit of this run's rules (DNS half
CONFIRMED missing; placement half needs an owner-run send). New: F-169 (HIGH), F-170/F-171/F-172
(MEDIUM), F-173/F-174 (LOW), F-175 (INFO).
