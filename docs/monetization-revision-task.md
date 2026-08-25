# MZ revision task — verify the monetization roadmap against the repo and rewrite it

`docs/monetization-revision-task.md`. Written 2026-08-24 from the web interface, without repository access. This file is a task, not a plan. Read it once, do the work in §5, produce the single output described in §6, and then this file can be deleted.

Two drafts were written without seeing the code and are **embedded in this file, not committed to the repo**: the draft roadmap (Appendix E — MZ-nn rows, decision gate, deploy trains) and the draft handoff (Appendix F — CLAUDE.md lines, an ACCEPTED.md entry, area-note stubs). They contain assumptions that the repo can confirm or retire. Your job is to produce one new file, `docs/monetization-roadmap.md`, whose every row is grounded in something you read or ran. Nothing named `docs/monetization-*` exists yet; this task file is the only input.

---

## 1. Ground rules for this task

- **Read-only against production. Dev-only for anything executed.** No `db:push` to any project without the owner. No deploys. No `git add -A`. No paid calls (do not exercise `receipt-scan` with a real key). Probes run against dev only, as `scripts/audit-probe.mjs` already enforces.
- **Do not start building.** No migrations, no dependencies, no billing code, no analytics client. The output is a document. If a fix is one line and obviously safe, note it as a proposed row; do not make it.
- **Do not edit CLAUDE.md, audit/ACCEPTED.md, or audit/FINDINGS.md.** Produce the proposed text for each as an appendix of the output; the owner applies it. `scripts/claude-md-size.test.mjs` and `check-ledger.mjs` will judge those edits when they happen; write them to pass.
- **Name the machine** for anything measured (`node scripts/whereami.mjs` first). "Read in schema.sql" needs no machine; "probe returned" does.
- **Cite, don't paraphrase, when a house rule or finding is the reason for a row.** Use F-nnn ids where the ledger has one. Where the draft invented a rule, say so and replace it with the repo's.
- Follow the PR conventions in CLAUDE.md for the branch that carries the output: What changed / How to verify / Risks / New dependencies (None).
- **File naming follows docs/ as it stands:** lowercase kebab-case, `<topic>-roadmap.md` / `<topic>-evaluation.md` / `<topic>-technical-plan.md`, flat under `docs/` except `areas/` and `build-log/`. So: `docs/monetization-roadmap.md` (the output), `docs/monetization-test-log.md` (weekly notes during the test), `docs/monetization-decision.md` (the day-60 memo). `STATE.md` is the one uppercase exception and it is measured, not written — do not add another.

---

## 2. The concerns, so the rewrite keeps them

These are the substantive findings of the evaluation. The repo can change their *status*; it should not silently drop them. Carry each into the rewrite with a current status and the evidence.

**C-01 Demand is unproven.** No billing, no funnel, no one ever asked to pay. `docs/STATE.md` has the current scale. Engineering quality (the ledger, the probe suite) is independent of demand — do not let the former stand in for the latter.

**C-02 The category is saturated by free products.** Tripsil, WePlanify, AvoSquado and a dozen 2025–26 entrants ship trippy's bundle free; Wanderlog ($39.99/yr) and Splitwise (~$3/mo) own itinerary and money. Competing on feature count is not available. The plan competes on one persona and one event.

**C-03 Usage is episodic.** Subscriptions churn structurally; per-transaction fees punish small recurring prices. The unit is a per-event pass, web-billed, no store billing in the test.

**C-04 Published documents block the plan.** Terms say "free of charge"; the privacy policy promises no analytics. Both must change, with versioning and re-acceptance, before billing or funnel telemetry ships. The OpenAI biconditional guard is the pattern for keeping the policy honest.

**C-05 User media and chat carry operator liability.** Content report → review → remove, DMCA agent and takedown, evidence preservation and a documented reporting procedure for apparent illegal content, retention policy, export-all and a shutdown commitment. Blocking (built for App Store 1.2) is a user's tool, not the operator's.

**C-06 Egress, not storage, is the binding cost.** Free-tier limits must be sized against views × per-photo bytes, not photo count alone; Supabase Pro with the spend cap belongs on before any promotion; cost telemetry must be weekly and dated (F-256).

**C-07 F-265 blocks the chosen wedge.** Bach-party groups are iPhone-heavy with mixed viewers; an HEVC `.mov` that uploads and doesn't play is a product failure at the exact moment the pass is being justified.

**C-08 Guest friction can kill the loop.** If every invitee must create a full account, activation collapses. Whether link/anonymous access is possible without widening the auth boundary (F-134, docs/areas/auth-boundary.md) decides the shape of MZ-42.

**C-09 Billing must respect the boundaries the repo already has.** Hosted Stripe Checkout by redirect so the CSP and inline-script hash stay untouched (verify:deploy); the webhook as an Edge Function whose caller check is signature verification (the inverse of receipt-scan's `auth.getUser`), idempotent on the Stripe event id, entitlement written by a definer function whose membership check is the whole boundary (F-193); receipts from Stripe, not Resend, because auth email is 30/hour project-wide and fails silently; migration before client (F-146); realtime publication only where something binds (F-286).

**C-10 The deploy budget shapes the schedule.** Three published production deploys a day, measured by `deploys:today`. The plan is expressed as trains; docs/audit/scripts/supabase-only merges are free.

**C-11 The gate must be fixed before the test.** GO/NO-GO numbers were set 2026-08-24 (Appendix E §6). Do not change them in the rewrite unless the owner says so; do record if a metric is unmeasurable as written and propose the nearest measurable substitute.

---

## 3. Assumption register

Each assumption was made without repo access. For each: confirm, retire, or refine it from the named files, and record the result in the rewrite (see §6 for the format). "MZ rows" are the rows in the draft roadmap in Appendix E that the answer moves.

| id | Assumption in the draft | Files that decide it | MZ rows |
|---|---|---|---|
| A-01 | Experience deletion does not (or is not proven to) cascade to storage objects and thumbnails | `docs/areas/timeline-media.md`, `docs/areas/edge-functions.md` (storage-sweep), `supabase/schema.sql`, `audit/FINDINGS.md`, `npm run audit:e2e:account-deletion` (dev) | MZ-15 |
| A-02 | No per-event media quota or video length cap exists; video may not be handled at all | `image-downscale.ts`, `docs/areas/timeline-media.md`, `schema.sql` (any quota column/policy), FINDINGS on F-265 | MZ-13, MZ-14 |
| A-03 | Receipt images reach OpenAI with EXIF intact; API retention setting unknown | `supabase/functions/receipt-scan/index.ts`, `docs/areas/edge-functions.md`, privacy policy source | MZ-16 |
| A-04 | Signed-URL expiry is not aligned with the egress model; avatars bucket public by acceptance | `docs/areas/timeline-media.md`, `audit/ACCEPTED.md` | MZ-20 |
| A-05 | A content-report → admin-review → remove path does not exist; only blocking does | `docs/areas/profile-identity.md`, `docs/areas/chat.md`, `schema.sql` (any reports table), `docs/app-store-roadmap.md` (AS rows on 1.2) | MZ-11 |
| A-06 | Rate limits exist only on receipt scans; invites/uploads/chat are unlimited | `schema.sql` policies, `docs/areas/password-policy.md`, `docs/areas/chat.md`, edge-functions.md | MZ-12 |
| A-07 | No funnel/analytics table exists; error reporting (F-180) is the only client telemetry | `schema.sql`, `package.json` deps, `public/_headers` (CSP connect-src), privacy policy source, the biconditional guard script | MZ-21, MZ-23, MZ-31 |
| A-08 | The privacy policy's OpenAI line is guarded by a biconditional that can be copied for analytics | the guard under `scripts/*.test.mjs` (find it by its OpenAI reference), privacy policy source | MZ-31 |
| A-09 | Hosted Checkout by redirect needs no CSP change; Stripe.js would | `public/_headers`, `netlify.toml`, `.claude/skills/deploy/SKILL.md` | MZ-26 |
| A-10 | The "organizer" role exists as a distinct role that can gate purchase; roles/ownership transfer are as F-144 describes | `schema.sql`, `docs/areas/profile-identity.md`, `audit:e2e:role-management` (dev) | MZ-28, MZ-35 |
| A-11 | Entitlement columns can live on `experiences`; a new `stripe_events` table would be caught by the policyless-tables guard | `schema.sql`, `scripts/policyless-tables.test.mjs`, `.claude/skills/db-migrations/SKILL.md` | MZ-25, MZ-33 |
| A-12 | Link/anonymous guest access is feasible without widening the redirect boundary | `docs/areas/auth-boundary.md`, `docs/auth-roadmap.md`, `docs/areas/profile-identity.md`, `audit/ACCEPTED.md` (F-134) | MZ-42 |
| A-13 | Settle-up export exists in some form; a "PDF settle-up statement" is incremental | `docs/areas/expenses.md` | §2 tier table |
| A-14 | Calendar export exists (ICS) and can be part of export-all | `docs/areas/itinerary.md` | MZ-24 |
| A-15 | The four Edge Functions' caller-check patterns are as CLAUDE.md summarises; a fifth follows them | `docs/areas/edge-functions.md`, `supabase/functions/*/index.ts` | MZ-27 |
| A-16 | Supabase auth email limit (30/hour) means transactional receipts must not use it; Resend is SMTP for auth only | `docs/areas/dns-deliverability.md`, `docs/areas/password-policy.md` | MZ-29 |
| A-17 | `deploys:today`, `check:deploy`, `verify:deploy`, `db:push:dry`, `db:check-sync`, `db:gen-types`, `audit:*` names are as cited | `package.json` | §4 trains, every verification column |
| A-18 | The retention story is absent (no read-only/delete-after policy for inactive events) | `schema.sql`, `docs/areas/timeline-media.md`, privacy policy source | MZ-18 |
| A-19 | There is no existing cost-telemetry job beyond F-256's one-off measurement | `package.json` scripts, `docs/areas/auditing.md`, `.github/workflows/*.yml`, the desktop's Scheduled Tasks (owner) | MZ-22 |
| A-20 | The store roadmaps' row format is the one to match | `docs/play-store-roadmap.md`, `docs/app-store-roadmap.md` | whole file |
| A-21 | The draft's cited house rules and F-ids are accurate (F-106, F-134, F-146, F-173, F-180, F-193, F-209, F-215, F-240, F-243, F-256, F-265, F-286, F-296) | `audit/FINDINGS.md`, `docs/build-log/README.md` | every citation |
| A-22 | Competitor pricing and claims (Wanderlog $39.99/yr, Splitwise ~$3/mo Pro, Tripsil/WePlanify/AvoSquado free) are current | web — re-fetch if you have search; otherwise mark "as of 2026-08-24, unverified by repo" | §0 |

---

## 4. Reading order

Read in this order; stop when an assumption is decided and move on. Skim large files for the sections named.

**Tier 1 — decides rows**
1. `docs/STATE.md`
2. `supabase/schema.sql` — experiences, membership, roles, policies, grants, any reports/quota/telemetry tables
3. `audit/ACCEPTED.md` — payment links, avatars bucket, F-134
4. `audit/FINDINGS.md` — status of every F-id in A-21; anything open on media, deletion, cost, moderation
5. `docs/areas/timeline-media.md`, `docs/areas/edge-functions.md`, `docs/areas/profile-identity.md`, `docs/areas/auth-boundary.md`, `docs/areas/expenses.md`
6. Privacy policy and terms source; the OpenAI biconditional guard; `scripts/policyless-tables.test.mjs`
7. `public/_headers`, `netlify.toml`, `package.json`

**Tier 2 — sharpens**
8. `docs/play-store-roadmap.md`, `docs/app-store-roadmap.md`, `docs/mobile-evaluation.md`
9. `docs/areas/auditing.md`, `.claude/skills/probes/SKILL.md`, `.claude/skills/db-migrations/SKILL.md`, `.claude/skills/deploy/SKILL.md`
10. `supabase/functions/receipt-scan/index.ts`, `image-downscale.ts`
11. `docs/areas/dns-deliverability.md`, `docs/areas/password-policy.md`, `docs/areas/chat.md`, `docs/areas/itinerary.md`

**Tier 3 — context**
12. `docs/build-log/README.md` (index only), `docs/claude-md-restructure.md`, `docs/auth-roadmap.md`, `.claude/agents/*.md` frontmatter, `src/app/experiences/payment-links.ts`, remaining `docs/areas/`

---

## 5. Verification protocol

For each assumption in §3, produce one of:

- **Confirmed** — cite the file and line/section (or the probe and its output, with machine). The row keeps its status.
- **Retired** — the repo already does it. Cite the evidence. Move the row to *done* or delete it and note the deletion in the change log.
- **Refined** — partly true. Rewrite the row to what is actually missing.
- **Undecidable from files** — say what would decide it (a dev-only probe you propose, an owner dashboard look, a machine-bound check) and leave the row *verify first*.

Rules that apply while verifying, from the house rules:

- A probe whose setup failed can still satisfy its own assertion; verify setup and cleanup by re-read. PostgREST returns 204 for an update RLS filtered to zero rows.
- Only the live database proves a policy. Reading `schema.sql` tells you intent; if a row's status depends on what a policy *permits*, propose the probe rather than asserting from the file.
- Before recording that a tool cannot run, try running it (dev only).
- `db:check-live` sees columns, policies and indexes, never grants.
- Strip comments before reading source for any guard-related claim.

---

## 6. Output contract — one file

Write **`docs/monetization-roadmap.md`** as a new file. Its starting material is Appendix E (draft roadmap) and Appendix F (draft handoff) of this task; fold the handoff content into the output's appendices as described below. One file, in the row format of the store roadmaps. When it is committed, delete this task file in the same PR.

Required sections, in order:

1. **Header** — written date, "revised <date> against the repository by Claude Code on <machine>", the same not-legal-advice line, and the ledger rule (F-209): ids here, status of defects only in FINDINGS.
2. **§0 The decision** — keep the decision and the wedge from Appendix E §0; correct any competitor or pricing claim you could verify; mark the rest "unverified by repo."
3. **§1 Evaluation against the repository** — the concerns C-01…C-11 each with current status and evidence. This replaces Appendix E §1 ("corrected against CLAUDE.md").
4. **§2 Model and pricing** — unchanged unless the repo contradicts a limit (e.g., a quota mechanism already exists with different units). Note where the free-tier limit must be expressed to match the enforcement point you found.
5. **§3 Workstreams** — the MZ rows, renumbered only if you must; every row carries `status`, `why` (with F-id or file citation), and `verification` naming a real command from `package.json` or a probe you specify. Add a short `evidence` note where the status changed. Keep the A–F grouping.
6. **§4 Order of work in deploy trains** — rebuilt from the surviving rows; migration-first ordering; free vs. app-touching merges called out.
7. **§5 Metrics** and **§6 Decision gate** — verbatim from Appendix E §5–6 unless a metric is unmeasurable, in which case propose the substitute and flag it for the owner.
8. **§7 Where things go when they ship** — build-log, area notes (rewritten in place), `npm run state`, and the two-line CLAUDE.md rule.
9. **§8 Change log** — every assumption A-01…A-22 with its outcome (confirmed / retired / refined / undecidable) and the evidence, one line each. This is the part the owner will read first.
10. **§9 Questions for the owner** — anything only a human can decide or look up: dashboard settings, Scheduled Tasks, plan upgrades, legal questions, the machine-bound checks.
11. **Appendix A — CLAUDE.md insertion** — the two lines and the read-first rows, written to pass `claude-md-size.test.mjs`. Do not apply.
12. **Appendix B — ACCEPTED.md entry** — the merchant/pass entry with a Scope: line consistent with the existing payment-link entry's wording. Do not apply.
13. **Appendix C — area-note stubs** — `billing.md`, `moderation.md`, `telemetry.md` outlines, adjusted to what exists (if a reports table or telemetry job already exists, the stub says where it lives).
14. **Appendix D — proposed probes and guards** — for every MZ row whose verification is "a probe you specify," a name in the `audit:*` family, the accounts it needs (dev1–3 vs dev4–6 per machine), what it writes, what it re-reads, and cleanup.

Length: whatever the rows need. No measurements of the app except those you took, each dated and machine-named. No history — reasoning that is per-feature goes to the build log when a feature ships, not here.

---

## 7. Acceptance criteria for this task

- Every A-nn in §3 appears in §8 with an outcome and evidence.
- No row's `verification` cites a command that is not in `package.json` or an `audit:*` probe defined in Appendix D.
- No F-id is cited that FINDINGS.md does not contain; if the draft cited one wrongly, §8 says so.
- Nothing was pushed, deployed, or spent. `git status` shows only the new `docs/monetization-roadmap.md`, the deletion of this task file, and any placeholders you chose to create for `docs/monetization-test-log.md` and `docs/monetization-decision.md`.
- The PR body follows CLAUDE.md's conventions and lists the machine the verification ran on.

---

## Appendix E — Draft roadmap (written 2026-08-24 without repository access; not committed anywhere)

Everything below is input to §5, not a plan to execute. Rows, ids and the gate are the starting point for the rewrite.

### Draft: Monetization roadmap (MZ-nn)

Written 2026-08-24. The plan for whether trippy can charge money, and for what has to be true before it does. Same shape as docs/play-store-roadmap.md (PS-nn) and docs/app-store-roadmap.md (AS-nn): ids live here, deliberately outside the audit ledger. A row that turns out to be a defect gets filed as an F-nnn in audit/FINDINGS.md and this row points at it; status for defects lives only in the ledger (F-209).

Nothing in this file is a measurement of the app. Numbers here are either fetched prices (dated) or gate thresholds (decided). App measurements belong in docs/STATE.md.

Not legal, tax or financial advice. Rows marked COUNSEL need a professional before money is accepted. Regulatory claims below were current on the date written; re-verify at MZ-01.

---

### 0. The decision this file records

Decided 2026-08-24: run a bounded, instrumented **60-day demand test** in one vertical, monetized by a **per-event pass** sold on the web through Stripe, after closing the liability gaps a paid product with user media must close. Do not build growth features until the gate in §6 passes. On a no-go, freeze feature work and keep the service running for existing users under the continuity commitments in MZ-24.

Why this shape and not another:

- Usage is episodic (one or two events a year per person), so subscriptions churn structurally and per-transaction fees punish small recurring prices — 13.6% effective at $2.99/mo against 4.6% billed annually (first-party fee schedules, fetched 2026-08-24). A per-event pass in the $12–19 range is the natural unit.
- Web billing before any store: the store tax is worst exactly where the money is (Apple 15% ≈ 3.3× Stripe at $29.99/yr). The PWA-first sequence in docs/mobile-evaluation.md already agrees.
- The category ("group trip planner") is saturated by free, actively-marketed 2025–26 entrants — Tripsil ships trippy's bundle (itinerary + expenses + chat + shared album) free on both stores; WePlanify and AvoSquado are free by design; Wanderlog ($39.99/yr Pro) and Splitwise (~$3/mo Pro) own the itinerary and money jobs. Sources are competitor roundups (self-promotional; treat traction claims as unverified). Winning on feature count is not available; the test is whether one persona pays for one event.
- Demand evidence is zero: ~51 rows / 27 tables on 2026-08-11 (docs/STATE.md is the current number), no billing, no funnel. Engineering quality — the ledger, the probe suite — measures execution, not demand, and the two are independent.

The wedge to test: **bachelor/bachelorette parties and destination-wedding guest groups.** One motivated buyer per event (maid of honor / best man), 6–14 mobile-first guests, high spend, and exactly the arrivals/drivers/money/photos sprawl trippy covers. Adjacent willingness-to-pay: organizers already buy itinerary templates on Etsy; Partiful covers invites but not money or a photo timeline. If it fails, the second wedge is recurring friend-group cabin/ski weeks.

---

### 1. Evaluation, corrected against CLAUDE.md (2026-08-24)

The first draft of this evaluation assumed gaps that the repo had already closed. Recorded so nobody re-derives the wrong list.

| Concern | State per CLAUDE.md / ledger | Standing |
|---|---|---|
| Image cost per photo | image-downscale.ts, ~194 KB/photo; avatars ~18 KB since 2026-08-11 | Done. Video caps and per-event quota: **verify** (MZ-14) |
| Account deletion cascade | audit:e2e:account-deletion (F-243) | Done for accounts. Experience → storage-object cascade: **verify** (MZ-15) |
| Receipt-scan cost/abuse | Rate-limited via receipt_scans, records before the paid call, fails open, user-called auth check (F-296/F-173); privacy policy names OpenAI under a biconditional | Done. EXIF strip and zero-retention API setting: **verify** (MZ-16) |
| Backups / restore | Nightly Scheduled Task (desktop), offsite half, restore rehearsal, F-215 re-harden rule | Done |
| Error reporting / uptime | F-180 shipped; F-171 correctly open (the cron missed the unstyled-CSS outage) | Done / open in ledger |
| Access control | RLS probe suite, thirteen auditor lanes, definer-function rules (F-193) | Done — stronger than what the draft proposed |
| CI supply chain | npm audit moderate incl. dev, SHA-pinned actions, persist-credentials: false, protected main with enforce_admins | Done |
| UGC controls | User blocking built (App Store 1.2) | Partial. Blocking is not report → review → remove (MZ-11) |
| Funnel instrumentation | None; privacy policy promises no analytics | Open (MZ-05, MZ-06) |
| Terms | "free of charge" | Open (MZ-02) |

Two things the draft missed that matter for the chosen wedge:

- **F-265** (an iPhone HEVC .mov uploads cleanly and is a dead player for part of the group). The persona is iPhone-heavy with mixed viewers. This is a pre-test blocker, not backlog: MZ-13.
- **Egress binds before storage** (CLAUDE.md, "What trippy costs"). Free-tier limits sized by photo count are a proxy; the real ceiling is views × ~194 KB against 5 GB/month on the free plan. Pro (250 GB egress, spend cap available) goes on before promotion: MZ-17.

---

### 2. Model and pricing (decided; revise once at day 30 on data)

| Tier | Limits |
|---|---|
| Free event | Up to 5 members; 60 photos, no video; expenses, splits and balances unlimited; itinerary/RSVP; chat; 3 receipt scans; CSV export; export-all |
| Event Pass — $14.99 one-time | Unlimited members; 2,000 photos; video ≤ 2 min/clip under a per-event storage quota (10 GB); unlimited scans under the existing per-user rate limit; PDF settle-up statement; calendar export for all; arrivals & rides board; custom event URL; event stays accessible after its end date |
| Organizer annual | Not in the test. Only if MZ-27 data supports it |

Rules the limits obey:

- Money features are never limited. That is the Splitwise complaint we are exploiting; a paywall at the moment of adding an expense inverts the pitch.
- Limits bind on members and media, enforced server-side (policy/RPC), with the UI limit derived from the same constant (house rule: derive the set from the source of truth). Every refusal is captioned beside the thing that refused (F-106, F-240).
- Anyone with the organizer role buys from inside the event; guests see "ask <organizer> to upgrade", never a wall at contribution time.
- Refunds: full within 14 days if fewer than 5 members joined; otherwise at the owner's discretion. Stated on the refund page, not discovered.
- Promo codes for the vertical communities (first 50 organizers) are attributed separately so paid conversion is not polluted.
- Payment links (Venmo/Cash App/PayPal) stay exactly as audit/ACCEPTED.md describes: trippy handles no member funds. The pass is a different thing — trippy is the merchant — and ACCEPTED.md gains an entry saying so (MZ-04).

---

### 3. Workstreams

Status: open · in progress · done · blocked (HUMAN) · accepted. Every row names how it is verified, and by which command where one exists. "Desktop" and "Mac" name the machine a measurement came from, per the standing convention.

#### A. Documents and business (HUMAN; COUNSEL where marked)

| id | what | status | why | verification |
|---|---|---|---|---|
| MZ-01 | Re-verify the regulatory claims this file relies on (DMCA agent registration, provider reporting duties for apparent CSAM, state breach-notification laws, CCPA thresholds, digital-goods sales tax) — COUNSEL | open | Written 2026-08-24; they rot | Dated note in this row |
| MZ-02 | Terms of Service v2: paid pass, refund policy, acceptable use, UGC licence limited to operating the service, age requirement, dispute terms per COUNSEL. Retire "free of charge" | open | Cannot charge under the current text | Published with effective date; prior version archived; existing users notified with 14 days' notice |
| MZ-03 | Privacy Policy v2: first-party funnel events and cookieless page analytics disclosed; sub-processor list (Supabase, OpenAI, Resend, komoot Photon, Nominatim, push vendors, Stripe); retention (MZ-18); rights-request contact | open | "No analytics" blocks MZ-05/06 | Guarded: extend the OpenAI biconditional pattern to analytics (MZ-31) |
| MZ-04 | audit/ACCEPTED.md entry: "trippy is the merchant for its own pass; member funds are still never handled" | open | Auditors will otherwise re-report the Stripe surface against the payment-link acceptance | Entry exists with a Scope: line |
| MZ-05 | DMCA: register a designated agent; publish policy page; intake (form + email), removal SLA, counter-notice, repeat-infringer termination — COUNSEL | open | Safe-harbour posture for user photos/video | Registration receipt on file; intake tested end-to-end with a staged notice |
| MZ-06 | Business basics: entity, EIN, bank, Stripe account, Stripe Tax; accountant question on nexus — COUNSEL | open | Personal liability once money moves | Stripe account live in test mode |
| MZ-07 | Trademark clearance for "trippy" / "itrippy" — COUNSEL | open | Common word; adjacent travel brands | Written result before any brand spend |
| MZ-08 | Legal pages are versioned in-app with effective dates and a re-acceptance prompt on next sign-in | open | Users must see the change | Spec covers prompt; archived versions reachable |

#### B. Liability and hardening (before any promotion)

| id | what | status | why | verification |
|---|---|---|---|---|
| MZ-11 | Content reports: "Report" on every photo, video, comment and chat message → admin queue; admin actions hide / remove / ban / export evidence; preservation procedure; documented reporting procedure for apparent illegal content — COUNSEL for the procedure | open | Blocking exists; review-and-remove does not | audit:e2e:content-report (3 accounts: reporter, reported, non-member); admin action re-read from the live database, not the 204 |
| MZ-12 | Rate limits on invites per user/hour, uploads per event/hour, chat messages per minute | open | Cost-DoS surfaces beyond receipt scans (F-296 pattern) | Probe that the limit refuses and the refusal is captioned |
| MZ-13 | HEVC/.mov: either transcode on upload or refuse with a caption naming the reason (F-265) | open | Wedge persona is iPhone-heavy | Upload probe with a real HEVC .mov on the Mac; playback verified on an Android viewer (desktop) |
| MZ-14 | Per-event media quota and video length cap, enforced server-side; quota shown in-event | open | Egress is the binding cost | Over-quota upload refused with caption; quota derived from the same constant as the UI |
| MZ-15 | Experience deletion cascades to storage objects and thumbnails | open — verify first | May already hold via storage-sweep; prove it | List the bucket before and after a staged deletion; re-read, never trust 204 |
| MZ-16 | Receipt scan: EXIF stripped before the call; API configured for no training / zero retention; both disclosed | open — verify first | Receipts carry names, last-4, locations | Function test on a fixture with EXIF; dashboard setting screenshot dated |
| MZ-17 | Supabase Pro on production with spend cap enabled; OpenAI hard monthly cap; Netlify plan decided on the deploys:today measurement, not the stale credit arithmetic (F-256) | blocked (HUMAN) | Free tiers pause; spend caps are Pro-only | Dashboard screenshots dated; weekly cost row (MZ-22) shows the plan |
| MZ-18 | Retention policy: inactive free events read-only after 18 months, deleted after 36 with two notices; published; job implemented | open | Storage growth and honesty | Job runs on dev against staged events; notices seen to arrive (DNS presence is not delivery) |
| MZ-19 | Incident runbook: detect → contain → notify (template) → vendor contacts → post-mortem. Printed copy on the desktop | open | 50-state breach notification | Tabletop once |
| MZ-20 | Signed-URL expiry for media re-checked against the egress model; avatars bucket remains public by acceptance (ACCEPTED.md) | open — verify | Public bucket is fine only at ~18 KB | Row cites the acceptance |

#### C. Instrumentation

| id | what | status | why | verification |
|---|---|---|---|---|
| MZ-21 | funnel_events table written by RPCs, keyed by experience_id and role, no PII beyond ids. Events: event_created, invite_link_created, invite_opened, member_joined, first_expense_added, first_photo_added, itinerary_item_added, pass_viewed, checkout_started, pass_purchased, settle_up_exported, event_reopened_after_end_date | open | Organizer buys, guests use; attribution must key on the event | Scripted run from create → purchase produces the full sequence; policyless-tables guard covers the table; realtime publication NOT added (nothing binds it) |
| MZ-22 | Weekly cost telemetry: Supabase usage + OpenAI spend written to a table, one-line email. Runs on the desktop beside the nightly backup | open | F-256: a recommendation was priced 15.8× stale | First weekly row exists and names its machine |
| MZ-23 | Cookieless page analytics (Plausible or self-hosted Umami) — only after MZ-03 | open | Landing-page funnel | CSP updated via the deploy skill; verify:deploy green; guard MZ-31 |
| MZ-24 | Export-all for organizers (expenses CSV, itinerary ICS, photos ZIP) in the free tier; public continuity commitment: 90 days' notice and an export window before any shutdown | open | Data-stewardship duty; also the answer to every sync request | Export produced for a staged trip and re-imported nowhere — it is a file the user keeps |

#### D. Billing

| id | what | status | why | verification |
|---|---|---|---|---|
| MZ-25 | Schema: entitlement columns on experiences (pass_status, pass_purchased_at, stripe_customer_id nullable), stripe_events (event_id PK, received_at, processed_at, payload_hash), pass_prices in vault per project. Migration first, client trails (F-146); db:gen-types and schema.sql in the same commit; dev, verify, then prod with confirmation | open | Order and sync rules | db:check-sync green; db:check-live on both projects; grant proven with has_table_privilege, not assumed |
| MZ-26 | Stripe Checkout by hosted redirect — no Stripe.js in the bundle, so the CSP and inline-script hash are untouched | open | verify:deploy stays true | check:deploy unchanged; success/cancel routes covered by specs |
| MZ-27 | Webhook as the fifth Edge Function: signature verification is the caller check (the inverse of receipt-scan's auth.getUser); idempotent on stripe_events.event_id; entitlement written by a security-definer function whose membership check is the entire boundary (F-193); refund/dispute events revoke | open | Function boundary rules from docs/areas/edge-functions.md | audit:e2e:pass-webhook: replayed event is a no-op; forged signature rejected; refund revokes; all re-read from the database |
| MZ-28 | Free-tier enforcement in policies/RPCs with the UI limit derived from the same constant; captioned refusals | open | House rules | Guard MZ-32; probe with three accounts (organizer, member, non-member friend) |
| MZ-29 | Receipts and confirmations from Stripe, not Resend | open | Supabase auth email is 30/hour project-wide and fails silently | Test-mode purchase shows a Stripe receipt |
| MZ-30 | Audit pass over the billing surface: trippy-security-auditor and trippy-auditor, findings filed as F-nnn | open | Shared id space, not this file | Ledger rows exist |

#### E. Guards and probes to add (scripts/*.test.mjs, audit:*)

| id | what | status |
|---|---|---|
| MZ-31 | Privacy biconditional extended: the policy names an analytics processor iff the analytics client is present in the bundle (copy the OpenAI guard; strip comments first; guard the guard) | open |
| MZ-32 | Free-tier constants: one source of truth; guard asserts the policy SQL and the client constant agree | open |
| MZ-33 | stripe_events has a policy (policyless-tables guard already covers new tables — confirm it counts this one) | open |
| MZ-34 | Legal-page version guard: the in-app version string matches the published effective date | open |
| MZ-35 | audit:probe:entitlement — non-member cannot read pass_status of an event they are not in; member can; only organizer role can initiate checkout | open |

#### F. Positioning and the test itself

| id | what | status | why | verification |
|---|---|---|---|---|
| MZ-40 | One landing page for the wedge persona; headline pattern "One link for the whole bach trip — who's coming, who paid, who's driving, and every photo." Settle-up and timeline shown, not the feature grid. No competitor names on the site | open | P1 in §1 | Lighthouse mobile performance ≥ 90 (measured, named machine) |
| MZ-41 | Public read-only demo event, fictional, openable without signup | open | Proof before commitment | Loads with no session |
| MZ-42 | Guest access: view and react via link without a full account; account required to add money or media. Verify what Supabase anonymous/link auth supports; record the choice in this row | open | Invite loop dies if every guest must sign up | Invite → view → react in under 20 s on iOS Safari and Android Chrome |
| MZ-43 | Two long-form pages: "how to split bachelorette costs", "bachelorette itinerary template" | open | Category traffic goes to listicles | Pages indexed |
| MZ-44 | Channel plan, 60 days: ~10 organic posts/replies a week (r/weddingplanning bachelorette threads, MOH/bridesmaid groups), ~20 direct helpful replies to cost-splitting questions. No ads, no native apps, no features — bug fixes only, one free-tier revision at day 30 | blocked (HUMAN) | The only question that matters | Weekly note in docs/monetization-test-log.md with the §6 metrics |

---

### 4. Order of work, in deploy trains

The deploy budget is 3 published production deploys a day (owner policy, 2026-08-12), measured by deploys:today. Docs, audit, scripts and supabase-only merges are free. The sequence below assumes ~10 hours a week and batches app-touching merges:

1. **Week 1 — A (HUMAN) in parallel with B verifies.** MZ-01–08 start; MZ-15, MZ-16, MZ-20 are verifications and may close without a deploy.
2. **Week 2 — Train 1: hardening.** MZ-11, MZ-12, MZ-13, MZ-14 (one migration PR, then one client PR). MZ-17 flipped on by the owner the same week.
3. **Week 3 — Train 2: instrumentation + documents.** MZ-21, MZ-22, MZ-08, MZ-31, MZ-34. MZ-23 only if MZ-03 is published.
4. **Week 4 — Train 3: billing.** MZ-25 (migration, dev → prod), then MZ-26/27/28/29 (client + function), then MZ-32/33/35. MZ-30 after it lands.
5. **Week 5 — Train 4: positioning.** MZ-40–43. MZ-42 may need its own migration if anonymous auth touches policies.
6. **Weeks 6–13 — MZ-44.** Bug fixes only.
7. **Week 14 — §6 decision**, written to docs/monetization-decision.md with the numbers and the machine that measured them.

Migration order inside every train: migration reaches production before the client (F-146); a table that anything binds gets its realtime publication line (F-286); nothing project-specific inside a migration (vault). db:push:dry with both the banner and "dryRun": true before any real push; confirm with the owner before production.

---

### 5. Metrics (measured by MZ-21/22, reported weekly by MZ-44)

- Activation: events reaching ≥ 4 members and ≥ 1 expense and ≥ 1 photo within 14 days
- Loop: joins per invite opened; invited members who later create their own event
- Conversion: pass purchases ÷ activated events; pass purchases ÷ events that hit a limit
- Cost: storage and egress per activated event; OpenAI spend per event
- Support: tickets and reports per 100 events

---

### 6. Decision gate — day 60. Written 2026-08-24; do not move the numbers afterwards

GO if all three:
- ≥ 30 events created by people the owner did not personally invite
- ≥ 10% of activated events purchase a pass (or ≥ 15% of events that hit a limit)
- ≥ 50% of events reach four active members

NO-GO if any:
- < 15 stranger-created events after the full channel plan
- < 4% pass conversion on activated events
- Support or moderation load above 4 hours/week during the test

On GO: this file grows sections for support process, the organizer annual plan (MZ-27's data), a second wedge, and the store path — re-reading the store roadmaps and re-verifying each store's rule on external purchases for web-wrapped apps at that time, not from memory.

On NO-GO: freeze feature work; keep production on the smallest plan that keeps existing users' data safe and backed up; keep MZ-02–05, MZ-11, MZ-18, MZ-24 in force; revisit only with a new wedge and new evidence.

---

### 7. Where things go when they ship

- The entry → docs/build-log/YYYY-MM.md, then npm run build-log:index.
- New area notes, rewritten in place from then on: docs/areas/billing.md (Stripe, entitlements, webhook boundary, refunds), docs/areas/moderation.md (reports, admin actions, preservation, DMCA intake), docs/areas/telemetry.md (funnel_events, cost telemetry, analytics biconditional). Add each to CLAUDE.md's read-first table when it exists.
- npm run state after each train.
- CLAUDE.md gets the two lines from Appendix A of the revised roadmap and nothing else from this work unless a cross-cutting invariant is learned.
- Findings go to the ledger. This file records that a row became an F-nnn; it never carries the finding's status.

---

## Appendix F — Draft handoff (paste targets; written without repository access; not committed anywhere)

Fold these into the output's Appendices A–C after correcting them against what you read. Do not apply any of them.

### Draft: paste targets

Written 2026-08-24. Three paste targets and nothing else. (In the original draft this was its own file; here it is embedded and applies only after correction.)

---

### 1. CLAUDE.md — two lines, no measurements

Under **Open decisions**, after the Hosting entry:

```
Monetization — decided 2026-08-24: per-event pass via Stripe on the web, no subscription, no store billing; a 60-day demand test in one vertical (bach parties / destination-wedding guest groups) with a pre-committed go/no-go gate. Plan, ids (MZ-nn) and the gate: docs/monetization-roadmap.md. Nothing ships to production from that plan before its section A (documents, entity, DMCA agent — owner tasks) is done.
```

Under **Long-term production goals**, a pointer only:

```
Revenue is now tracked like the store roads — docs/monetization-roadmap.md (MZ-nn), outside the ledger; F-nnn rows point back at it when a plan item becomes a finding.
```

Under the **read first** table, one row per area note *when it exists*, not before:

```
docs/areas/billing.md       Stripe Checkout, the pass entitlement, the webhook boundary, refunds
docs/areas/moderation.md    content reports, admin actions, evidence preservation, DMCA intake
docs/areas/telemetry.md     funnel_events, weekly cost telemetry, the analytics biconditional
```

scripts/claude-md-size.test.mjs should accept all of this: no counts, no sizes, no readings.

---

### 2. audit/ACCEPTED.md — one entry

```
### The Event Pass makes trippy a merchant; member funds are still never handled

Accepted 2026-08-24 (MZ-04).

Scope: trippy sells its own Event Pass through Stripe Checkout (hosted redirect) and receives
webhooks for purchase, refund and dispute. That is the only money trippy touches. The existing
acceptance for payment links stands unchanged: Venmo / Cash App / PayPal deep-links leave the app,
and trippy never holds, routes or sees a member's funds or credentials.

What this accepts: card data, receipts and customer records for the pass live at Stripe, not here;
stripe_customer_id on experiences is a reference, not PII of substance; Stripe is a named
sub-processor in the privacy policy (MZ-03).

What this does NOT accept: any path where a member pays another member through trippy, any stored
card data, or a webhook handler that writes entitlement without signature verification and the
membership check inside its definer function (F-193). Auditors should report those.
```

---

### 3. docs/areas/ — three stubs to create when the first train of each lands

Each is rewritten in place from then on. Starting shape, so they read like the existing notes:

**docs/areas/billing.md**
- What the pass is and is not (points at ACCEPTED.md)
- The schema: entitlement columns, stripe_events, where prices live (vault, per project)
- The boundary: hosted Checkout by redirect (why no Stripe.js — the CSP), the webhook Edge Function's caller check (signature, the inverse of receipt-scan), idempotency, the definer function and its membership check
- Free-tier enforcement: the single constant, the policy side, the captioned refusals
- Refund and dispute handling, and what revokes
- The probes that prove it (audit:probe:entitlement, audit:e2e:pass-webhook) and what they cannot prove
- Traps learned, with build-log pointers

**docs/areas/moderation.md**
- Report surfaces and the queue; admin actions and what each does to the row and the object
- Preservation: what is kept, where, for how long, and who may see it
- DMCA intake, SLA, counter-notice, repeat-infringer termination (policy page is the public face)
- The relationship to blocking (profile-identity.md) — blocking is a user's tool, moderation is the operator's
- What the automation surface cannot verify here (real OS file dialogs, occluded tabs) and what was substituted

**docs/areas/telemetry.md**
- funnel_events: the RPCs that write, the keys, what is deliberately absent (PII), why nothing binds it in realtime
- Weekly cost telemetry: the job, the machine it runs on, the table, the email
- The analytics biconditional: the guard, the policy line it pairs with, how to change either
- The metrics in monetization-roadmap.md §5 and the query for each
