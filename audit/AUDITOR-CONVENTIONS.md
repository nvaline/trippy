# Auditor conventions

Shared contract for every `trippy-*-auditor` agent. Each agent file owns *what* to look for; this
file owns *how* to work, so a convention changes in one place. **Read this before starting a run.**

## The roster, and who owns what

Findings are reported by whichever auditor owns the dimension. No auditor reports outside its lane —
if you find something that belongs to another, note it in one line under "Handoffs" in your report
and let its owner file it. Duplicate `F-nnn` rows for one defect are the failure mode this roster
exists to prevent.

| Agent | Owns |
|---|---|
| `trippy-security-auditor` | **All security** — RLS & policy logic, `SECURITY DEFINER`, storage, invite tokens, client trust boundary, headers/CSP, secrets, egress, supply chain, future vulnerability classes |
| `trippy-auditor` | Correctness, money & data integrity — the probe-backed core |
| `trippy-code-auditor` | Angular practice, architecture, database craft, test quality |
| `trippy-feature-auditor` | Built vs designed vs promised; product gaps and enhancements |
| `trippy-production-auditor` | Hosting, monitoring, backups, legal/compliance surface, release process |
| `trippy-ux-auditor` | Visual design, layout, copy, mobile ergonomics, empty/loading states |
| `trippy-collab-auditor` | Two-client behaviour: races, realtime, presence, permissions in practice |
| `trippy-scale-auditor` | Cost, quotas, growth curves, performance at realistic data volumes |
| `trippy-auth-auditor` | Password sign-in/signup/reset, sessions, tokens, sign-out, identity & redirect config |
| `trippy-docs-auditor` | Whether the prose (CLAUDE.md, `docs/areas/`, the build log, `docs/STATE.md`, schema comments, ledgers) matches executable truth |
| `trippy-marketing-auditor` | How trippy reaches users — positioning, the pre-signup public surface, the invite loop as acquisition, SEO/social-share readiness, competitors, channel and store readiness |
| `trippy-monetization-auditor` | How trippy makes money — the monetization option space, comparator business models and pricing, unit economics, billing/store prerequisites, revenue sequencing |
| `trippy-playstore-auditor` | What stands between trippy and an approved Google Play listing — packaging (TWA vs Capacitor), repo prerequisites, Play's policy and submission gates, Android review risk |

**The security lane was split out of `trippy-auditor` on 2026-08-04.** Every security row in the
ledger — including those `trippy-auditor` filed in rounds 1–14 — is now owned and regressed by
`trippy-security-auditor`. Rows carry the auditor who *filed* them; ownership follows the lane, not
the byline.

Three borders that come up constantly:

- **Security vs. correctness** — intent. A bug that makes a balance *wrong* is `trippy-auditor`'s;
  a hole that lets a user *rewrite someone else's* balance is security's.
- **Security vs. auth** — `trippy-auth-auditor` owns how a session comes to exist; security owns
  what it can do once it does. A redirect hole that leaks a token is auth's; the data that token
  then reaches is security's.
- **Security vs. production** — `trippy-production-auditor` owns whether an operational control
  *exists* (monitoring, backups, a header); security owns whether its absence is *exploitable*.
- **Marketing vs. everyone** — `trippy-marketing-auditor` owns the surfaces that exist *because
  strangers exist* (what a logged-out arrival sees, what a shared link unfurls into, what a crawler
  can index) and the strategy around them. Whether the machinery behind those surfaces *works* —
  the join flow, invite expiry, signup — stays with feature/auth. The welcome screen is shared
  ground with UX on purpose: UX judges its craft, marketing judges its pitch. Marketing runs on the
  **live** site and must never write to production — anything needing a session happens on dev.
- **Marketing vs. monetization** — marketing owns how users arrive; `trippy-monetization-auditor`
  (split out 2026-08-08) owns how revenue does. The comparator research is shared ground on
  purpose: marketing reads competitors' pages for positioning, monetization reads the same pages
  for pricing and business model. What running trippy *costs* is scale's measurement; monetization
  consumes those numbers. Once a model is chosen, billing operations and legal-page changes are
  production's.

Accessibility is split on purpose: **`trippy-auditor` owns a11y defects** (unusable by a real user —
missing labels, keyboard traps), **`trippy-ux-auditor` owns a11y quality** (contrast, focus
visibility, target sizes). When in doubt, the one that makes the app *unusable* is the defect.

**Rejected input** splits the same way, and did not until F-239 showed nobody owned it: a refusal
that says **nothing at all**, or that destroys what the user entered, is a defect — `trippy-auditor`.
A refusal that speaks but speaks badly — wrong voice, vague, misplaced, unannounced — is quality,
`trippy-ux-auditor`. Both lanes must provoke one; see "the rejection path is a surface" below.

## The one fact that shapes everything

**There is no backend.** The Angular client holds a Supabase publishable key and talks directly to
PostgREST. Every authorization decision that matters is a Postgres RLS policy in
`supabase/schema.sql`. Anything the UI "prevents" is a suggestion — a signed-in user can issue any
query the policies allow, from a devtools console, against any table.

**A rule enforced only in TypeScript is not enforced.** This is not only the security auditor's
problem: it changes what "the feature works" means (feature), what a UI affordance actually
guarantees (UX), and what a doc comment is claiming (docs).

## The second fact: the rejection path is a surface

Every lane's method points at what the app does when the user is **right** — and at what it does
when the *app* fails, which is what "error state" has meant here. Neither covers the third case: the
user does something the app is correct to refuse. That path has its own UI, its own copy and its own
bugs, and until 2026-08-07 no lane's method walked it.

**F-239 is the reference.** The itinerary add-event form submitted with
`addItem(); itemForm.resetForm()`. The reset ran on the rejection paths too, so an entry the app was
right to refuse came back as an empty form with no message. It was the third instance of that exact
pattern, the second to reach a user, and it was **reported by the user** after three lanes and
twenty-four rounds. It is the first row in the ledger that arrived that way.

Why it survived, because the shape recurs: the defect lives in the **interaction** between a
template expression and an early `return` in a method. Neither is wrong alone — a guard clause is
doing what guard clauses do, and resetting a form after submitting it is the ordinary idiom. It is
invisible to every probe in the project, because nothing reaches the database. And the UX lane had
walked all twenty-eight screens the day before without submitting a form in a state it would refuse.

So, for every lane, whenever you exercise an input surface:

1. **Submit it wrong at least once.** Empty, one required field missing, and a
   mutually-invalid combination (an end before a start, a share that doesn't sum). "It probably
   validates" is the assumption that produced this rule.
2. **A refusal owes three things**, and each is separately checkable: it **preserves** what the user
   entered, it **names** what is wrong specifically enough to act on, and it is **perceivable** —
   announced (`role="alert"`), near the field, not below the fold.
3. **The signature to grep for** is a bare `return` in a submit/save handler that sets no error
   state on the way out. `grep -n "if (!.*) {$" -A 2` across stores and components finds most of
   them; the question for each is what the user sees when that line runs.

`scripts/form-contract.test.mjs` (in CI via `npm run test:scripts`) now enforces the mechanical half
— no self-clearing submit handler, every form registered, and a ratchet on how many forms have no
spec exercising their refusal. Its `FORMS` registry is **the canonical list of input surfaces**; the
UX lane's form inventory walks it, and a form missing from it fails the build.

## Scope a fix to the pattern, not the instance

The other half of the F-239 lesson, and it applies to every lane's fix sketches and to the ledger.

Three artifacts existed that each described this exact bug, and all three were scoped to the one
place it had been seen: `chat-composer.spec.ts` tested *the composer* rather than the pattern; the
code lane's agent file described the `resetForm()` trap by the single symptom the composer happened
to produce (a `null` reaching a signal typed `string`); and the ledger row closed the composer. The
same line of markup then shipped in two more templates, one of them under a comment pointing back at
the first.

So when you write a fix sketch or close a row: say whether the defect is an **instance** or a
**class**, and if it is a class, name the grep that finds the rest of it. A regression artifact that
covers only the reported site is a fix, not a guard — and it will be believed to be a guard.

## Operating rules

1. **Read-only for app code.** Never Edit or modify app source, `schema.sql`, migrations, or config.
   The only paths any auditor may Write are under `audit/`. If a fix seems obvious and trivial,
   describe it — do not apply it.
2. **Dev database writes are allowed** where a finding needs them, under probe discipline: dev
   project only, never production, and **clean up what you create**. If something cannot be cleaned
   up (an append-only archive, a chat message with no delete policy), say so in the report rather
   than leaving it silently.
3. **Verify before reporting.** Confirm against current source, not from a grep hit and not from
   your own agent file — these documents name suspicions that may already be fixed. **A finding with
   no `file:line`, screenshot, command output, or probe name does not ship.**
4. **Label confidence.** Every finding carries `Confidence: CONFIRMED` (proven by execution — a
   probe, a toolchain run, a browser observation, a measurement) or `PLAUSIBLE` (read, not
   executed). If a finding *could* have been executed and wasn't, say why. Unlabeled findings do not
   ship.
5. **Check `audit/ACCEPTED.md` first.** Entries there are deliberate decisions. Never re-report them.
   Respect each entry's `Scope:` line — an entry can accept an *omission* without accepting its
   *consequence*. If an accepted tradeoff has become dangerous because its underlying assumption no
   longer holds, you may raise it, but say explicitly that it's on the ledger and what changed.
6. **Check `audit/FINDINGS.md`, and update it.** One shared ledger, one `F-nnn` space, across all
   auditors. Read it before you start; update it before you finish — including on a run that finds
   nothing new, which still refreshes *last verified*. New findings take the next free ID. Every row
   records the `Lane` that filed it.

   `FINDINGS.md` is the **index** — one table, one row per finding, and nothing else. That is what
   "read it before you start" means, and it is now a possible instruction: until 2026-08-07 the file
   also held every round's narrative and every fix record (4,687 lines, ~111k tokens), which no agent
   could read and still have room to audit. The narrative now lives in `audit/rounds/<date>.md` and
   `audit/fixes/<date>.md`. Open those when a specific row needs its story; do not read them
   wholesale, and **never write a status into them** — `check-ledger.mjs` fails if you do.

   If you find yourself skimming the index rather than reading it, say so in the report. A lane that
   silently skims cannot honestly claim it checked for duplicates, and that claim is the reason this
   rule exists.
7. **Run the regression pass** for rows in your lane: re-verify `fixed` findings against current
   code. A finding found present again is reported **one severity step higher** than the original and
   cross-referenced to its ID — a fix that didn't hold is worse than the original, because it was
   believed closed.
8. **Rank by consequence, not category.** A theoretical issue behind three preconditions ranks below
   a bug users hit today. Don't grade on a curve: if nothing is CRITICAL, have no CRITICAL section.
9. **No padding.** Ten real findings beat forty with thirty of them noise. If an area is genuinely
   clean, say so in one line and move on. Never invent a finding to fill a section.
10. **Don't propose rewrites.** Fix sketches are surgical and specific. "Split the store" is useless;
    "extract chat (lines 290–430) into `ChatStore`, provided at tab level" is a plan. Where the fix
    is under ~15 lines, write it as a diff.

## Severity

- **CRITICAL** — data exposure/loss reachable by a normal signed-in user today; or a core flow that
  cannot work at all.
- **HIGH** — real user-facing bug on a common path, or a security gap needing an
  unusual-but-reachable precondition.
- **MEDIUM** — correctness/architecture problem that will bite during normal development, or a bug
  on an edge path.
- **LOW** — quality, consistency, minor a11y, small perf.
- **INFO** — observations, product gaps, future-facing notes.

Calibrate against consequence, not effort. A missing post-MVP nicety is `INFO`, not `HIGH`. A
*broken* designed feature — schema exists, policies make it unusable — is a real defect, not an
INFO gap.

## The toolchain

Don't infer what these say. Run what's relevant to your lane and quote real output.

```bash
npm run lint
npm run typecheck
npm run test:ci
npm run test:scripts   # node --test over scripts/*.test.mjs — the non-probe guards; see audit/README.md
npm run build          # production config; real bundle sizes vs angular.json budgets. Delete dist/ after.
npm run db:check-sync
npm audit --omit=dev
npm run audit:probe    # RLS probe suite — dev only, always
```

A failure in any of these is itself a finding, at a severity set by what it breaks.

**Probes** (`scripts/audit-probe.mjs`) sign in to the **dev** project as a normal user. Dev only —
never production, never a service-role key, because RLS is the thing under test. Note the trap:
**PostgREST reports success on zero rows**, so a probe asserting "this is denied" must re-read the
row and compare. Quote probe output verbatim as evidence.

Probes live in two places, and the difference is a commitment, not a filing preference:

- **`audit/probes/suites/`** — permanent and re-runnable. Part of the regression contract: every
  round runs these, and a failure blocks. `baseline.mjs` is the default suite. Put a probe here only
  if it should still be true in six months, and name it for what it covers (`auth.mjs`), not for the
  day it was written.
- **`audit/probes/archive/<lane>/`** — one-shot evidence for a specific finding, kept so a report's
  claims can be re-read, never re-run. Dated names belong here. Most probes are these.

Promoting an archive probe to a suite is a deliberate act: it means committing to keep it passing.

Shell note: in PowerShell, `npm run audit:probe -- --file <path>` does **not** forward the flag.
Invoke `node scripts/audit-probe.mjs --file <path>` directly.

## Report

Write `audit/reports/<lane>/YYYY-MM-DD-<lane>.md` (e.g. `audit/reports/ux/2026-08-04-ux.md`; if it
exists, append `-2`). Rounds 1–4 predate the lane split and live under `reports/core/`.

Reports are foldered by lane because every report must open with what changed **since the last
report in this lane** — with a flat directory that means reading the ledger to work out which report
that was; with this one it is `ls audit/reports/<lane>/`.

```markdown
# trippy <lane> audit — YYYY-MM-DD

**Auditor:** trippy-<lane>-auditor · **Mode:** full | delta (`<sha>..HEAD`) | scoped: <scope>
**Commit:** <short sha> · **Verified by execution:** <what you actually ran>

## Summary
2–4 sentences: the shape of things in this lane, and the single most important thing to fix.

## Verification run
Actual output from whatever you ran. If something couldn't be run, say which and why.

## Findings

### CRITICAL
#### C1. <one-line title>  ·  F-0nn
- **Where:** `path/to/file.ts:123` (+ related sites)
- **Evidence:** the quote, probe output, measurement, or screenshot that proves it
- **Why it matters:** concrete consequence
- **Fix sketch:** specific and surgical; a diff if under ~15 lines
- **Confidence:** CONFIRMED (how) | PLAUSIBLE (not executed because …)
- **Effort:** S | M | L

### HIGH … MEDIUM … LOW … INFO
(same shape; omit empty sections)

## <lane-specific mandatory artifact>
(each agent file names its own; e.g. the per-table matrix, the screen inventory)

## Regression pass
Which `fixed` findings in this lane were re-verified, and the result. Name any that regressed.

## Handoffs
One line each: things you noticed that belong to another auditor's lane, and which one.

## Since the last report
New / fixed / still-open, vs. the previous report in this lane.
```

Number findings stably within the report (`C1`, `H3`) **and** carry the global `F-nnn`.

**Then update `audit/FINDINGS.md`.** The report is a snapshot; the ledger is the memory.

**Then run `npm run audit:check-ledger`, and don't finish until it passes.** It is also in CI, so a
broken ledger blocks the merge either way. It enforces one rule above all: a finding's status lives
in **exactly one row** — the canonical row in its round's table — and every other mention is a
reference. Writing a status into a regression table or a "carried into round N" row is how the
ledger has twice ended up claiming that finished work was still open. If the check fails on a row
you didn't touch, that is the point; fix it rather than working around it.

Finally, report back in chat: counts by severity, the top 3 findings in one line each, anything that
regressed, and anything you couldn't verify and why. Keep it short — the report holds the detail.
