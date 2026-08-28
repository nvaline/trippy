# Monetization roadmap (`MZ-nn`)

Drafted 2026-08-24 from the web interface without repository access; **revised 2026-08-25 against
the repository by Claude Code on DESKTOP-MD20NM9** (win32). The revision protocol and the original
draft are preserved in the PR that added this file (`docs/monetization-revision-task.md`, deleted on
merge). Every assumption the draft made is dispositioned in §8, which is the section to read first.

Same shape as `docs/play-store-roadmap.md` (PS-nn) and `docs/app-store-roadmap.md` (AS-nn): ids live
here, deliberately outside the audit ledger. A row that turns out to be a defect gets filed as an
F-nnn in `audit/FINDINGS.md` and the row points at it; status for defects lives only in the ledger
(F-209). Where a row's subject is an ALREADY-FILED open finding, the row cites it and never restates
its status.

Nothing in this file is a measurement of the app. Numbers are either fetched prices (dated) or gate
thresholds (proposed). App measurements belong in `docs/STATE.md`.

Not legal, tax or financial advice. Rows marked COUNSEL need a professional before money is
accepted. Regulatory and competitor claims carry the date they were checked; re-verify at MZ-01.

---

## §0 The decision — PROPOSED, not yet ratified

**Status: proposed 2026-08-24 by the draft, awaiting owner ratification (owner decision
2026-08-25: frame as proposed).** Four things specifically await sign-off, listed so ratification
is a checklist rather than a vibe:

1. **The shape** — a bounded, instrumented **60-day demand test** in one vertical, monetized by a
   **per-event pass** sold on the web through Stripe, after closing the liability gaps a paid
   product with user media must close. No growth features until the §6 gate passes.
2. **The price** — $14.99 one-time per event (a comparator-anchored hypothesis, not a tested one).
3. **The wedge** — bachelor/bachelorette parties and destination-wedding guest groups: one
   motivated buyer per event (maid of honor / best man), 6–14 mobile-first guests, high spend, and
   exactly the arrivals/drivers/money/photos sprawl trippy covers. Fallback wedge: recurring
   friend-group cabin/ski weeks.
4. **The gate numbers** in §6, pre-committed before the test so they cannot drift to fit the data.

Why this shape and not another — the reasoning survives revision intact:

- **Usage is episodic** (C-03), so subscriptions churn structurally and per-transaction fees punish
  small recurring prices — 13.6% effective at $2.99/mo against 4.6% billed annually (F-261, fee
  schedules fetched 2026-08-08). A per-event pass in the $12–19 range is the natural unit.
- **Web billing before any store**: the store tax is worst exactly where the money is (Apple 15% ≈
  3.3× Stripe at annual prices — F-261). The PWA-first sequence in `docs/mobile-evaluation.md`
  already agrees.
- **The category is saturated by free products** (C-02) — verified 2026-08-25 (desktop, web):
  - **Tripsil** — real, free, ships trippy's bundle (itinerary + expenses + chat + shared album)
    on both stores ([App Store](https://apps.apple.com/us/app/tripsil-group-travel-planner/id6760128801),
    [Play](https://play.google.com/store/apps/details?id=com.ballphin.tripsil)).
  - **WePlanify** — real, free: itinerary, polls, budget, packing ([site](https://www.weplanify.com/en)).
  - **AvoSquado** — real ([App Store](https://apps.apple.com/us/app/avosquado/id6470818822));
    emphasis is room assignments, voting and bookable activities — "ships trippy's bundle" was an
    overstatement in the draft, corrected here.
  - **Wanderlog Pro** — **$39.99/yr confirmed** (public checks range to $49.99).
  - **Splitwise Pro** — **$4.99/mo ($49.99/yr)**. The draft said ~$3/mo; corrected upward, which
    slightly strengthens the willingness-to-pay comparison.
  - Winning on feature count is not available; the test is whether one persona pays for one event.
- **Demand evidence is zero** (C-01). `docs/STATE.md` carries current scale; no billing, no one has
  ever been asked to pay. Engineering quality (the ledger, the probe suite) measures execution, not
  demand, and the two are independent.

One repo-side fact strengthens the timing: **F-261's own tripwire — "take the real model when video
ships" — fired on 2026-08-10** when video shipped. The earlier analysis' condition for moving is
met.

On a NO-GO at day 60: freeze feature work, keep the service running for existing users under the
continuity commitments in MZ-24, keep MZ-02–05, MZ-11, MZ-18, MZ-24 in force, revisit only with a
new wedge and new evidence.

---

## §1 Evaluation against the repository (C-01…C-11, status 2026-08-25)

| # | Concern | Current status and evidence |
|---|---|---|
| C-01 | Demand unproven | **Stands.** No billing, no funnel with per-event grain (F-247 open, reduced), no ask ever made. |
| C-02 | Category saturated by free products | **Stands, with corrections** — see §0. All four named competitors verified real; Splitwise price corrected to $4.99/mo. |
| C-03 | Usage episodic → per-event pass | **Stands.** F-261's fee arithmetic is on the record and unchallenged by anything in the repo. |
| C-04 | Published documents block the plan | **Refined.** Terms still say "free of charge" (`terms.component.html`) — that half stands, and F-257 pre-wrote the amendment shapes. But the privacy policy does NOT promise "no analytics": it discloses first-party daily counters and promises no **third-party** analytics (`privacy.component.html:46`), biconditional-guarded. MZ-03 is narrower than drafted: v2 adds Stripe as sub-processor and any new event grain, not a first confession of counting. |
| C-05 | UGC operator liability | **Refined, substantially.** `content_reports` exists on all five kinds, anonymous reporter, organiser notified with accurate remedies (F-311 fixed 2026-08-25), organiser can delete all four content kinds (F-275). What is missing is OPERATOR-side: review queue, evidence preservation, DMCA. Also F-284 (open): reports have no ceiling/dedup. MZ-11/MZ-12 are scoped to exactly the missing parts. |
| C-06 | Egress binds before storage | **Stands, with the mechanism already built.** A 500 MB/event server-enforced quota exists (F-258, `MAX_EXPERIENCE_STORAGE_BYTES`); egress arithmetic is in CLAUDE.md ("What trippy costs"). Pro-before-promotion stands (MZ-17). |
| C-07 | F-265 blocks the wedge | **Stands.** F-265 is open (uploader-side warning is the mitigation; a viewer-side dead player is still possible). Wedge persona is iPhone-heavy: MZ-13 is a pre-test blocker. |
| C-08 | Guest friction | **Refined with a design answer.** The redirect boundary (F-134) is about auth-email `redirect_to` and is unrelated. Feasible path: Supabase **anonymous sign-ins** — a real `auth.uid()` joins through the existing token flow as a real member; every policy works unchanged. `/join/:token` is already unguarded with an anon-callable preview (F-245 fixed). See MZ-42. |
| C-09 | Billing respects existing boundaries | **Confirmed, and sharpened.** One correction: the CSP carries `form-action 'self'`, so Checkout must be a **location navigation**, not a form POST (which would be blocked). `checkout.stripe.com` goes in `check-deploy-config.mjs`'s NOT_FETCHED navigation allowlist — the venmo.com / calendar.google.com precedent, a free scripts merge. The webhook-as-fifth-function doctrine matches `docs/areas/edge-functions.md` exactly. Entitlement columns on `experiences` fit its deliberate no-UPDATE-policy design: reads via the select policy, writes only via a definer function (F-193). |
| C-10 | Deploy budget shapes the schedule | **Stands.** 3/day, measured by `deploys:today`; docs/audit/scripts/supabase-only merges are free (`netlify.toml` build-ignore). |
| C-11 | Gate fixed before the test | **Stands, reframed.** The numbers are kept verbatim in §6 but are PROPOSED (awaiting ratification, §0). §5 records which metrics are measurable today by SQL and which require MZ-21. |

---

## §2 Model and pricing (proposed; revise once at day 30 on data)

| Tier | Limits |
|---|---|
| Free event | Up to 5 members; **100 MB media** (photos and video, on the existing per-event quota mechanism); expenses, splits and balances unlimited; itinerary/RSVP; chat; 3 receipt scans; expenses CSV export; export-all |
| Event Pass — $14.99 one-time (proposed) | Unlimited members; **10 GB media** on the same mechanism; video ≤ 2 min/clip (new length cap — MZ-14); unlimited scans under the existing per-user rate limit; PDF settle-up statement; calendar export for all (already built for every member — see note); arrivals & rides board (already built — see note); custom event URL; event stays accessible after its end date |
| Organizer annual | Not in the test. Only if pass data supports it |

**Changes from the draft, forced by what the repo enforces:**

- **Media limits are BYTES, not photo counts.** The draft's "60 photos / 2,000 photos" would need a
  new counter; the repo already enforces a per-event byte quota server-side with the client limit
  derived from the same constant and a guard pinning the two (F-258, `storage-cap.test.mjs`).
  Free/pass become two values of that constant keyed on `pass_status`. 100 MB ≈ 500 photos at the
  measured ~194 KB — generous enough that the photo ceiling is not what anyone hits; the video cap
  is what bites, which is the egress-honest place for it (C-06).
- **Two draft "pass" features are already free for everyone**: the arrivals/rides board ("Getting
  there", shipped 2026-08-21) and per-member calendar export (2026-08-21). Clawing shipped features
  back behind a pass is F-106's shape at its worst. They stay free; the pass sells capacity,
  permanence and polish (PDF statement, custom URL, post-event access), not removals.
- **Expenses CSV export does not exist** (A-13, reversed) — it is a build item inside MZ-24, not an
  increment.

Rules the limits obey (unchanged): money features are never limited (the Splitwise complaint is the
pitch); limits enforced server-side with the UI derived from the same constant; every refusal
captioned beside the thing that refused (F-106, F-240); the organizer buys from inside the event and
guests see "ask <organizer> to upgrade"; refunds full within 14 days if fewer than 5 members joined;
promo codes attributed separately; **payment links stay exactly as `audit/ACCEPTED.md` describes** —
the pass makes trippy a merchant for its own product, never a handler of member funds (MZ-04).

---

## §3 Workstreams

Status: open · verify · done · blocked (HUMAN) · accepted. Machine-named where measured.

### A. Documents and business (HUMAN; COUNSEL where marked)

| id | what | status | why / evidence | verification |
|---|---|---|---|---|
| MZ-01 | Re-verify regulatory claims (DMCA agent registration, CSAM reporting duties, state breach-notification, CCPA thresholds, digital-goods sales tax) — COUNSEL | open | Written 2026-08-24; they rot | Dated note in this row |
| MZ-02 | Terms v2: paid pass, refunds, acceptable use, UGC licence, age, disputes — COUNSEL. Retire "free of charge" | open | `terms.component.html` still says "free of charge"; F-257 pre-wrote the amendment shapes ("free of charge for the features described as free"; liability "paid in the twelve months before the claim") | Published with effective date; prior version archived; 14 days' notice |
| MZ-03 | Privacy v2: Stripe as sub-processor; any new event grain from MZ-21 disclosed; retention (MZ-18); rights contact | open (narrower than drafted) | Policy already discloses first-party daily counters and promises no *third-party* analytics (`privacy.component.html:46`, biconditional-guarded) — A-07 | Extend the biconditional (MZ-31) |
| MZ-04 | `audit/ACCEPTED.md` entry: trippy is the merchant for its own pass; member funds still never handled | open | Auditors would otherwise re-report the Stripe surface against the payment-link acceptance | Appendix B is the drafted entry; owner applies |
| MZ-05 | DMCA: designated agent registered; policy page; intake, SLA, counter-notice, repeat-infringer termination — COUNSEL | open | Safe-harbour posture for user photos/video | Registration receipt; staged-notice end-to-end test |
| MZ-06 | Entity, EIN, bank, Stripe account, Stripe Tax; nexus question — COUNSEL | open | Personal liability once money moves | Stripe live in test mode |
| MZ-07 | Trademark clearance "trippy"/"itrippy" — COUNSEL | open | F-252 (INFO) already measured the name's occupancy problem | Written result before brand spend |
| MZ-08 | Legal pages versioned in-app, effective dates, re-acceptance prompt | open | Users must see the change | MZ-34 guard; archived versions reachable |

### B. Liability and hardening (before any promotion)

| id | what | status | why / evidence | verification |
|---|---|---|---|---|
| MZ-11 | **Operator** moderation: admin queue over the existing `content_reports`; actions hide/remove/ban/export-evidence; preservation procedure; documented reporting procedure for apparent illegal content — COUNSEL for the procedure | open (narrowed) | Reporting EXISTS on all five kinds with organiser-side delete on four (F-275; remedy copy F-311). Missing: operator review, preservation, DMCA intake. A-05 | Appendix D: `audit:e2e:operator-moderation`; admin action re-read from the live database, never the 204 |
| MZ-12 | Rate limits: invite creation, chat messages/min, upload rate, **report creation** | open (scoped) | Receipt scans, push throttle, storage quota, auth and email limits already exist (A-06). Report flooding is already filed — F-284, open; this row implements it rather than re-reporting it | Probe: limit refuses, refusal captioned (F-106/F-240) |
| MZ-13 | HEVC/.mov: transcode on upload, or refuse with a caption naming the reason | open — **pre-test blocker** | F-265 open; wedge persona is iPhone-heavy with mixed viewers (C-07) | HEVC .mov upload on the Mac (machine-bound); playback checked on Android (desktop) |
| MZ-14 | Video length cap; free/pass byte quota as two values of the existing constant | open (mostly done) | 500 MB quota + 25 MB/file caps exist server-side (F-258, F-140); no duration column exists (schema change, costed in the build log). A-02 | `storage-cap.test.mjs` already pins client/server agreement; extend for the tiered constant |
| MZ-15 | Experience deletion clears storage | **done** | `experience.service.ts:522-549` — deletion empties the folder from the BUCKET listing (not media rows, deliberately); daily sweeper backstop (F-266, proven). A-01 | Existing: sweep verified end-to-end 2026-08-10 |
| MZ-16 | Receipt scan privacy: EXIF + retention | verify (halved) | EXIF is stripped by construction — `receipt-scan.service.ts:3,20-23` downscales via canvas re-encode before the call (A-03). Remaining: OpenAI API retention/training setting | §9: owner dashboard look, screenshot dated |
| MZ-17 | Supabase Pro + spend cap; OpenAI hard cap; Netlify plan on measured deploy data | blocked (HUMAN) | Free tier pauses after a week idle; spend caps are Pro-only; F-256's stale-price lesson | Dashboard screenshots dated; weekly cost row (MZ-22) |
| MZ-18 | Retention policy: inactive free events read-only at 18 months, deleted at 36, two notices; job | open | No event retention machinery exists (A-18). Note: `deleted_comments`' own comment says "a TTL was considered… revisit if a privacy policy ever sets one" — this row IS that trigger firing; update that comment when this ships | Job on dev vs staged events; notices seen to ARRIVE (DNS presence is not delivery) |
| MZ-19 | Incident runbook: detect → contain → notify → vendor contacts → post-mortem; printed | open | 50-state breach notification | Tabletop once |
| MZ-20 | Signed-URL expiry & avatars | **accepted** | TTL is a REVOCATION window, one hour, deliberately (F-189); avatars public at ~18 KB by acceptance with the PARTLY FIRED note already on the entry (A-04) | Cites stand; nothing to build |

### C. Instrumentation

| id | what | status | why / evidence | verification |
|---|---|---|---|---|
| MZ-21 | Per-event funnel: extend the EXISTING `funnel_counters` pattern (definer-RPC-written, client-revoked) with an event-keyed table for: invite_opened, member_joined, first_expense, first_photo, pass_viewed, checkout_started, pass_purchased, settle_up_exported, event_reopened | open (pattern exists) | `funnel_counters` + `bump_funnel_counter` already ship (F-247 reduced; A-07); what is missing is per-event grain — exactly what F-247's open remainder says. Policy disclosure for the new grain rides MZ-03 | Scripted create→purchase run produces the sequence; `policyless-tables.test.mjs` covers the table (A-11); NO realtime publication (F-286 — nothing binds it) |
| MZ-22 | Weekly cost telemetry: Supabase usage + OpenAI spend to a table + one-line mail; runs on the desktop beside the nightly backup | open | F-256; no cost job exists (A-19). Copy `backup_runs`' dead-man's-switch shape — a stopped job must be visible | First weekly row exists, machine-named |
| MZ-23 | Cookieless page analytics (Plausible/Umami) — only after MZ-03 | open | Landing funnel; CSP `connect-src` change via the deploy skill | `verify:deploy` green; MZ-31 biconditional extended |
| MZ-24 | Export-all for organizers: **expenses CSV (new build — A-13 reversed)**, photos ZIP (new), itinerary ICS (**done** — per-item + live feed, 2026-08-21); public continuity commitment: 90 days' notice + export window before any shutdown | open (one third done) | Data-stewardship duty; the free tier promises the CSV so it must exist before the tier does | Export produced for a staged trip; it is a file the user keeps |

### D. Billing

| id | what | status | why / evidence | verification |
|---|---|---|---|---|
| MZ-25 | Schema: `pass_status`/`pass_purchased_at`/`stripe_customer_id` on `experiences`; `stripe_events` (event_id PK, received_at, processed_at, payload_hash); prices in vault per project | open | Fits `experiences`' deliberate design: NO update policy, so entitlement writes can only flow through a definer function (C-09); `stripe_events` with RLS-and-no-policies is automatically forced to carry declared revokes by `policyless-tables.test.mjs` (A-11) | Migration first (F-146); `db:gen-types` + schema.sql same commit; `db:check-sync`; grants proven with `has_table_privilege` (outside check-live's scope) |
| MZ-26 | Stripe Checkout by **location navigation** — never a form POST (CSP `form-action 'self'` blocks it), never Stripe.js in the bundle | open (sharpened) | A-09: zero CSP change needed for a navigation; `checkout.stripe.com` added to `check-deploy-config.mjs` NOT_FETCHED (venmo.com precedent, line ~198) — free scripts merge | `check:deploy` green; success/cancel routes spec-covered |
| MZ-27 | Webhook as the FIFTH Edge Function: signature verification IS the caller check (inverse of receipt-scan's `auth.getUser` — the doctrine table in `docs/areas/edge-functions.md`); idempotent on `stripe_events.event_id`; entitlement written by a definer function whose membership check is the whole boundary (F-193); refund/dispute revoke | open | A-15 confirmed the four existing functions' checks; this follows the doctrine; `--use-api` deploy, vault per project, `db:which` first | Appendix D: `audit:e2e:pass-webhook` — replayed event no-op, forged signature rejected, refund revokes, all re-read |
| MZ-28 | Tier enforcement in policies/RPCs; UI limit derived from the same constant; captioned refusals; **decide the buying role**: `is_experience_admin` (owner+admin) vs `created_by` (owner only) — F-144 split the two deliberately | open | A-10: roles exist; the draft's "organizer" is ambiguous between them. §9 question | MZ-32 guard; Appendix D probe, three accounts |
| MZ-29 | Receipts/confirmations from Stripe, never Resend | open | Auth email is 30/hr project-wide and fails silently (`docs/areas/password-policy.md`; A-16) | Test-mode purchase shows a Stripe receipt |
| MZ-30 | Security + core audit pass over the billing surface; findings filed as F-nnn | open | Shared id space (F-209) | Ledger rows exist |

### E. Guards and probes to add

| id | what | status | note |
|---|---|---|---|
| MZ-31 | Privacy biconditional extended: policy names Stripe/analytics processor iff present | open | Copy `promised-capabilities.test.mjs:303-320` (the OpenAI iff — A-08); strip comments; guard the guard |
| MZ-32 | Tier constants: one source of truth; guard asserts policy SQL and client constant agree | open | `storage-cap.test.mjs` is the existing precedent to extend |
| MZ-33 | `stripe_events` carries declared revokes | done-by-construction | `policyless-tables.test.mjs` derives its set from schema.sql (A-11) — it will demand them; nothing new to build |
| MZ-34 | Legal-page version guard: in-app version string matches the published effective date | open | |
| MZ-35 | `audit:probe:entitlement` — non-member cannot read `pass_status`; member can; only the buying role can start checkout | open | Appendix D |

### F. Positioning and the test itself

| id | what | status | why / evidence | verification |
|---|---|---|---|---|
| MZ-40 | Landing page for the wedge persona; settle-up and timeline shown, not the feature grid; no competitor names | open | F-248 (open) already measured the landing gap | Lighthouse mobile ≥ 90, machine-named |
| MZ-41 | Public read-only demo, fictional, no signup — **shipped 2026-08-27 as a signed-in fixed account**, not the sessionless page first sketched: a `demo-session` function mints a magic-link token for one shared, read-only protagonist, so the stores load a real world of friends and trips (`docs/areas/demo.md`) | shipped (server half; client half follows) | Proof before commitment | `audit:e2e:demo` — every write refused as the demo, re-read; `/demo` lands signed in |
| MZ-42 | Guest access via **Supabase anonymous sign-ins**: view and react without a full account; account required for money/media. Anonymous `auth.uid()` joins through the EXISTING token flow — no policy rewrite, no redirect-boundary change (F-134 is about auth-email `redirect_to`; unrelated — A-12) | open (design answered) | Invite loop dies if every guest must sign up (C-08). Needs: dashboard toggle (§9), upgrade-to-full-account path, anonymous-user hygiene (abuse, `delete_my_account`) | Invite → view → react under 20 s on iOS Safari + Android Chrome |
| MZ-43 | Two long-form pages: "how to split bachelorette costs", "bachelorette itinerary template" | open | Category traffic goes to listicles | Pages indexed |
| MZ-44 | Channel plan, 60 days: ~10 organic posts/replies a week; ~20 helpful cost-splitting replies; no ads, no native apps; bug fixes only; one free-tier revision at day 30 | blocked (HUMAN) | The only question that matters | Weekly note in `docs/monetization-test-log.md` |

---

## §4 Order of work, in deploy trains — clock NOT started

**Pre-decisional (owner, 2026-08-25): the schedule is expressed in weeks from Section-A start, and
Section A has not started.** Nothing below ships to production before MZ-02/03/04/06 are done and
§0 is ratified. Budget rules: 3 published deploys/day (`deploys:today` before any app-touching
merge); docs/audit/scripts/supabase-only merges are free.

- **Week A+0** — Section A begins (all HUMAN). In parallel, free merges: MZ-04 applied, MZ-16's
  dashboard half (§9), MZ-26's NOT_FETCHED line, Appendix D probe scaffolds.
- **Week A+1 — Train 1, hardening.** MZ-11, MZ-12 (implements F-284), MZ-13, MZ-14: one migration
  PR (database first, F-146), then one client PR. MZ-17 flipped on by the owner the same week.
- **Week A+2 — Train 2, instrumentation + documents.** MZ-21 (migration then client), MZ-22 (free),
  MZ-08, MZ-31, MZ-34. MZ-23 only if MZ-03 is published.
- **Week A+3 — Train 3, billing.** MZ-25 (migration, dev → verify → prod with owner confirmation),
  then MZ-26/27/28/29 in one client+function train, then MZ-32/35. MZ-30 after it lands.
- **Week A+4 — Train 4, positioning.** MZ-40–43; MZ-42's migration (if any) rides first.
- **Weeks A+5 → A+13 — MZ-44.** Bug fixes only. Weekly log + §5 metrics.
- **Week A+13 — §6 decision** → `docs/monetization-decision.md`, numbers machine-named.

Standing rules for every train: migration before client (F-146); publication line only where
something binds (F-286); nothing project-specific in a migration (vault); `db:push:dry` with BOTH
the banner and `"dryRun": true`; owner confirms before production; `db:which` before any push or
function deploy.

---

## §5 Metrics (weekly during the test)

Kept from the draft, with the measurement path made honest:

| Metric | Measurable how |
|---|---|
| Activation: events with ≥ 4 members, ≥ 1 expense, ≥ 1 photo within 14 days | **SQL over existing tables today** (experience_members, expenses, media timestamps) — needs no new telemetry |
| Loop: joins per invite opened; invitees who later create their own event | **Needs MZ-21** (per-event grain; `funnel_counters` is daily-total-only — F-247's open remainder) |
| Conversion: passes ÷ activated events; passes ÷ events that hit a limit | Passes: MZ-25 tables. Limit-hits: **needs MZ-21** (a quota refusal event) |
| Cost: storage + egress per activated event; OpenAI spend per event | Storage: existing `experience_storage_bytes`. Egress + OpenAI: **MZ-22** (dashboard numbers, weekly) |
| Support: tickets and reports per 100 events | `content_reports` count (SQL) + mailbox count (manual) |

---

## §6 Decision gate — day 60 from test start. PROPOSED numbers (see §0); once ratified, do not move them

GO if all three: ≥ 30 events created by strangers · ≥ 10% of activated events buy a pass (or ≥ 15%
of limit-hitting events) · ≥ 50% of events reach four active members.

NO-GO if any: < 15 stranger events after the full channel plan · < 4% pass conversion on activated
events · support/moderation above 4 hours/week.

All three GO metrics are measurable given MZ-21 + MZ-25 (§5). No substitutes needed.

On GO: this file grows support process, the organizer annual, a second wedge, and the store path —
re-reading the store roadmaps and each store's external-purchase rules at that time, not from
memory. On NO-GO: §0's continuity commitments.

---

## §7 Where things go when they ship

Per CLAUDE.md ("Where the history lives"): the entry → `docs/build-log/YYYY-MM.md` +
`npm run build-log:index`; the affected `docs/areas/` note rewritten in place (`billing.md`,
`moderation.md`, `telemetry.md` created per Appendix C at their first train, added to the
read-first table ONLY once they exist — the pointer guard fails otherwise); `npm run state` after
each train; CLAUDE.md only for a genuinely new cross-cutting invariant. Findings → the ledger;
this file points, never carries status (F-209).

---

## §8 Change log — every draft assumption, dispositioned (read this first)

Verified 2026-08-25 on DESKTOP-MD20NM9. Full evidence in the revision PR.

| id | Outcome | One line |
|---|---|---|
| A-01 | **Retired** | Deletion empties storage from the bucket listing (`experience.service.ts:522-549`) + daily sweeper backstop (F-266). MZ-15 → done |
| A-02 | **Refined** | 500 MB/event quota + 25 MB video caps EXIST (F-258/F-140); only a video LENGTH cap is missing. Free tier re-expressed in bytes (§2) |
| A-03 | **Refined** | EXIF stripped by construction (downscale re-encode before the call); only the API retention setting remains (§9) |
| A-04 | **Confirmed** | TTL 3600 s is a revocation window (F-189); avatars public by acceptance with the PARTLY FIRED note already recorded |
| A-05 | **Refined (major)** | Reporting + organiser deletion EXIST (F-275/F-311); missing is operator-side review/preservation/DMCA. F-284 (flooding) already filed |
| A-06 | **Refined** | Five limit mechanisms already exist; absent: invite/chat/upload-rate/report limits (report one = F-284) |
| A-07 | **Refined (major)** | `funnel_counters` exists and the policy already discloses first-party counting ("no THIRD-PARTY analytics") behind a biconditional. MZ-21 extends a pattern |
| A-08 | **Confirmed** | The OpenAI iff at `promised-capabilities.test.mjs:303-320`, copyable |
| A-09 | **Refined** | `form-action 'self'` ⇒ location navigation, not form POST; NOT_FETCHED entry needed; zero CSP change |
| A-10 | **Confirmed w/ nuance** | Roles exist (F-144); "organizer" must pick `is_experience_admin` vs `created_by` — §9 |
| A-11 | **Confirmed** | `policyless-tables.test.mjs` derives its set — `stripe_events` is auto-covered; `experiences` has no UPDATE policy, so entitlement writes are definer-only by construction |
| A-12 | **Refined** | Anonymous sign-ins give a real uid through the existing join flow; F-134 is unrelated; dashboard toggle → §9 |
| A-13 | **REVERSED** | No expenses export exists anywhere; the free tier promised one. New build inside MZ-24 |
| A-14 | **Confirmed** | ICS shipped 2026-08-21 (per-item + live feed); MZ-24's ICS third → done |
| A-15 | **Confirmed** | Caller-check doctrine as documented (`docs/areas/edge-functions.md`); F-311's prod readback exercised it this session |
| A-16 | **Confirmed** | 30 emails/hr project-wide, silent — Stripe sends receipts |
| A-17 | **Confirmed** | All cited npm scripts exist; 30 `audit:*` entries |
| A-18 | **Confirmed +** | No event retention exists; `deleted_comments`' own comment names MZ-18's policy as its revisit trigger |
| A-19 | **Confirmed** | No cost job anywhere; `backup_runs` is the dead-man's-switch pattern to copy |
| A-20 | **Confirmed** | PS-nn row format adopted |
| A-21 | **Confirmed** | All 14 cited F-ids exist; F-265/F-247/F-284 are the open ones this file leans on |
| A-22 | **Confirmed w/ correction** | All four competitors real; Wanderlog $39.99/yr confirmed; **Splitwise $4.99/mo, not ~$3** (2026-08-25) |

---

## §9 Questions for the owner

1. **Ratify §0** — shape, price, wedge, gate numbers (the four-item checklist).
2. **Section A scoping** (per your pre-decisional call): entity type + EIN (cheap, fast), Stripe
   account (days), DMCA agent registration (small fee, form), counsel for MZ-01/02/05/06/07 (the
   real cost). Say when the clock starts.
3. **Buying role** (MZ-28): owner-only (`created_by`) or owner+admin (`is_experience_admin`)?
4. **OpenAI dashboard**: confirm API data-retention/training setting; dated screenshot (MZ-16).
5. **Supabase dashboard**: enable anonymous sign-ins on dev when MZ-42 starts (and note it in the
   auth-config table — `check:auth`'s EXPECTED block will need the same change).
6. **Plans**: Supabase Pro + spend cap timing; OpenAI hard cap; Netlify plan (MZ-17).
7. **Scheduled Tasks**: confirm the desktop runs only the backup task today (A-19's residual).

---

## Appendix A — CLAUDE.md insertion (do not apply until §0 is ratified; sized to current headroom)

Under **Open decisions**, after the Hosting entry:

```
- **Monetization** — proposed 2026-08-24, revised against the repo 2026-08-25, NOT yet ratified:
  a per-event pass via Stripe on the web, no subscription, no store billing; a 60-day demand test
  in one vertical with a pre-committed gate. Plan and ids (MZ-nn): `docs/monetization-roadmap.md`,
  outside the ledger like the store roads; F-nnn rows point back when an item becomes a finding.
  Nothing ships from it before its Section A (documents, entity, DMCA agent — owner tasks) is done.
```

Notes: ~500 chars against the measured 1,351-char headroom (2026-08-25). No measurements, no
counts, so `claude-md-size.test.mjs`'s pattern ban passes. The read-first rows for
`billing.md`/`moderation.md`/`telemetry.md` are added **only when each file exists** — the pointer
biconditional fails on a named-but-absent doc. The "Long-term production goals" pointer from the
draft is dropped: one entry suffices, and headroom is tight.

## Appendix B — ACCEPTED.md entry (apply at MZ-04, with Section D's first train)

```
## The Event Pass makes trippy a merchant; member funds are still never handled

**What:** trippy sells its own Event Pass through Stripe Checkout (hosted, reached by location
navigation) and receives webhooks for purchase, refund and dispute. That is the only money trippy
touches.

**Why:** The existing payment-links acceptance stands unchanged: Venmo / Cash App / PayPal
deep-links leave the app, and trippy never holds, routes or sees a member's funds or credentials.
The pass is a different thing — trippy as merchant for its own product — and without this entry
every auditor lane would re-report the Stripe surface against that acceptance. Card data, receipts
and customer records live at Stripe; `stripe_customer_id` on `experiences` is a reference; Stripe
is a named sub-processor in the privacy policy (MZ-03).

**Scope:** covers trippy selling ITS OWN pass through hosted Checkout. It does NOT accept any path
where a member pays another member through trippy, any stored card data, or a webhook that writes
entitlement without signature verification and the membership check inside its definer function
(F-193). Auditors should report those.

**Revisit when:** any second payment flow is proposed, or Stripe.js (vs hosted redirect) is ever
suggested — the CSP argument in MZ-26 is the reason it was rejected.
```

## Appendix C — area-note stubs (create each at its first train, rewritten in place after)

**`docs/areas/billing.md`** — what the pass is/is not (→ ACCEPTED entry); schema (entitlement
columns on `experiences` and why its no-UPDATE-policy design fits, `stripe_events`, vault prices);
the boundary (location-navigation Checkout and the `form-action 'self'` reason, webhook signature
check as the fifth entry in edge-functions.md's doctrine table, idempotency, the definer function);
tier constants (`storage-cap.test.mjs` extension); refunds/disputes and what revokes; probes and
what they cannot prove.

**`docs/areas/moderation.md`** — the TWO layers, named: member/organiser (exists — report sheet,
`notify_creator_of_report`, organiser deletion, F-275/F-311) and operator (MZ-11); the queue and
each action's effect on row + object; preservation; DMCA intake/SLA/counter-notice; relationship
to blocking (a user's tool — `profile-identity.md`); F-284's ceiling.

**`docs/areas/telemetry.md`** — `funnel_counters` (exists: daily grain, no ids, definer-written)
vs the per-event table (MZ-21); the RPCs that write and what is deliberately absent; why nothing
binds realtime (F-286); weekly cost job (machine, table, `backup_runs`-style liveness); the
analytics biconditional; the §5 queries.

## Appendix D — proposed probes and guards (specified, not written — owner-approved depth)

| name | accounts (desktop: dev1–3) | writes | asserts | cleanup |
|---|---|---|---|---|
| `audit:e2e:operator-moderation` | reporter (dev1), reported (dev2), operator | staged trip, one report per kind | queue lists it; hide/remove act on the OBJECT (re-read, never the 204); ban refuses re-entry; evidence export exists | trip cascade, verified by re-read |
| `audit:probe:rate-limits` | dev1 + a second device-token | bursts: invites, chat msgs, reports (F-284) | limit refuses with a caption naming itself; under-limit still works (a limit that refuses everything passes refusal-only tests) | rows deleted via owning RPCs, re-read |
| `audit:probe:entitlement` | organizer (dev1), member (dev2), non-member friend (dev3) | staged trip + pass row via definer fn | non-member cannot read `pass_status` (42501/empty, then re-read); member can; only the buying role reaches checkout-start | cascade, re-read |
| `audit:e2e:pass-webhook` | none (function boundary) | test-mode events at the deployed DEV function | forged signature rejected; replay is a no-op (`stripe_events` count unchanged); refund revokes — all read from the database | staged rows via definer fn |
| guard: tier constants (MZ-32) | — | — | policy SQL value == client constant == pricing-page copy; guard-the-guard | — |
| guard: privacy iff Stripe (MZ-31) | — | — | policy names Stripe iff checkout code present; comments stripped; both directions | — |
