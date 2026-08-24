# CLAUDE.md restructure (`CM-nn`)

Planned 2026-08-24 on the **Windows desktop**. Tracked outside the audit ledger, like
`docs/play-store-roadmap.md` and `docs/app-store-roadmap.md`, because none of it is a defect in a
working app — it is a documentation architecture that outgrew its container.

This file lives in the repo rather than in a session plan on purpose: the work spans several PRs
and both machines, and per-machine memory does not travel (see CLAUDE.md, "The two machines").

## Status

**The restructure is complete: CM-01 through CM-07 landed 2026-08-24.** `CLAUDE.md` went **260,459
→ 46,562 LF-normalized chars** — an 82% reduction, from ~66k to ~12k tokens per session — the log
moved to `docs/build-log/2026-08.md` byte-identically, and `scripts/claude-md-size.test.mjs` now
enforces the result with 10 assertions. `test:scripts` went 181 → 197.

The figures below are each true **of their own phase** and are not restated as final: CM-02 left the
file at 59,846 with 9 assertions and 190 script tests; CM-03 added 33 House rules, which CM-04a took
to 34 by promoting the `db:check-live` grants rule.

**CM-03 added the House rules section** — 33 cross-cutting
invariants distilled from the log's 200 "worth not rediscovering" bullets, of which the great
majority are area-specific and are CM-04's material. `CLAUDE.md` is now **64,570 chars**.

CM-03 left only 430 chars of headroom — a planning error in the table below, since CM-03 *adds*
~5k while its ceiling stayed flat at CM-02's 65,000. The ceiling was NOT raised to accommodate it:
a ratchet that moves up on demand is not a ratchet.

**CM-04a then took the config prose out** — the GoTrue boundary, password policy, DNS reasoning and
the audit-lane narrative — into four `docs/areas/` files, with a pointer table in CLAUDE.md.
**64,570 → 46,624 chars**, the ceiling ratcheted 65,000 → 48,000, and **both oversized-section
exemptions retired themselves**: the guard failed naming the phase that made them obsolete, which
is exactly what that test was written for. Headroom is now 1,376 and no section exceeds 5,635.

**CM-04b then wrote the ten per-surface notes** — 80,797 chars across `docs/areas/`, drawn from the
build log so its per-feature reasoning is findable without reading 205k chars. They were written
largely from context, so every file path and symbol they cite was checked mechanically against the
repo: **all resolve**. CLAUDE.md ended at **45,949, with 2,051 chars of headroom**. The 14-row
pointer table cost ~1,750 and was paid for by compressing "Long-term production goals" — which had
gone stale anyway, still describing push delivery as the thing mobile would add, five days after the
web channel shipped. Nothing was lost with it: every finding it narrated (F-202, F-151, F-127,
F-147, F-140, F-164) has a ledger row, checked before cutting.

**CM-05 added the four process skills** — `angular-specs`, `guards`, `probes`, `design-handoff` —
beside the existing `deploy`, `db-migrations` and `db-backup`. They are **process** lanes rather
than feature areas on purpose: the recurring disciplines were scattered across all 200 build-log
bullets, and a skill auto-loads by description exactly when that work starts, which a pointer
cannot. The guard gained a tenth assertion so a skill named in CLAUDE.md must exist — a skill is
invoked by name, so a pointer at a renamed one fails at the moment someone needs it, silently.

**CM-06 built `npm run state` and `docs/STATE.md`** — spec and script-test counts, bundle size,
migration and index counts, ledger findings and migration parity, each row carrying the command
that measured it, alongside the machine, the date, the commit, and whether the tree was dirty. It
runs the real suite and a real production build, because anything less is an estimate.

The fragile part is scraping four tools' output, so **every parser throws rather than guessing**,
and the assertions that matter in `generate-state.test.mjs` are the negative ones: a parser
returning `0` or "unknown" writes a document that reads as measured and is not — strictly worse
than no document, since the whole problem was numbers nobody could tell were stale. It also
deliberately does **not** run `db:check-live`: that reads `supabase/.temp/project-ref`, so it
answers only for whatever was linked last, and the link is global state a reporting command must
not change. That row says so rather than going quietly missing.

**CM-07 widened `trippy-docs-auditor`**, whose own file calls CLAUDE.md highest-stakes because
it is loaded into every session. Its Pass 1 sources gained an entry for `docs/areas/`,
`docs/build-log/` and `docs/STATE.md`, modelled on the entry the `FINDINGS.md` split already
earned — because the risk is identical: **a lane that checks only CLAUDE.md now covers about a
fifth of the prose it used to.** The entry also tells it what NOT to report: build-log entries
are historical by construction, so a stale measurement there is a false positive, and so is an
UNMEASURED row in `docs/STATE.md`.

Three stale claims turned up while doing it, all in the lane that exists to catch exactly this:
two files said there were **ten** agent definitions and one said **twelve** lanes (there are
thirteen), and the sources list still named a `"Verified working"` section that CM-02 had moved.
The seven `.claude/skills/` files were covered by nothing at all — and a wrong claim in a skill
is worse than one in an agent file, because a skill auto-loads by description and so arrives
unasked at the moment the work starts.

Historical `FINDINGS.md` rows naming the old counts were left alone: a ledger row records what
was true when it was written, and editing one falsifies the record.

**One correction to the table below: CM-06 will not reach 45,000, and the ceiling stays 48,000.**
That target assumed CM-06 would remove the hand-written measurements — but CM-01's pattern ban
already did, so there is nothing left for it to take out. `docs/STATE.md` is still worth building,
because it makes the numbers trustworthy rather than merely absent; it is simply not a size lever.

**CM-04a is a rewrite, not a move, so it cannot be proven the way CM-02 was.** Instead every
backticked identifier and `F-nnn` in the removed prose was checked against the new files: **185 of
193 survive**. Of the eight that do not, four are formatting artifacts (the text now reads
``dev1``–``dev3@trippy.local`` rather than the exact old string) and four are probe-suite filenames
that appeared only inside the stale "Probed 2026-08-05/09" result paragraphs, still reachable
through their npm aliases. **Those two paragraphs' measured counts were deliberately dropped** —
they are exactly the point-in-time numbers the guard now rejects — while both of their lessons were
kept, one of them promoted into House rules. That check found real precision loss on its first run
(the loopback boundary examples and F-134's attack framing), which was restored before commit.

Two results from the mutation run worth keeping:

- **The guard found a real dangling pointer on its first run.** The CM-02 prose named
  `docs/STATE.md`, which CM-06 has not built. The prose was fixed rather than the rule — the
  biconditional earning its place on day one.
- **One assertion could not fail, and only mutation showed it.** The orphan half originally looped
  over `docs/build-log/*.md` requiring each filename to appear in the index; but the index links
  every entry *by filename*, so deleting a log file’s own heading left hundreds of rows still
  naming it. The case it reached for — a log file nobody indexed — is already caught, strictly
  better, by the regenerate-and-compare. Narrowed to the one assertion that does fail under
  mutation. Third instance in this repo of *an assertion is worthless if any path other than the
  one under test can satisfy it*, and the first found by mutating a guard rather than a spec.
- **Every House rule was checked for findability**, not just written. 32 of 33 resolve in the log
  by their own bold phrase; the one that did not was reworded rather than left aspirational, and
  *Guard the guard* was pointed at the four guards that encode it, since the log words it
  differently. A pointer convention nobody verified is the failure this whole plan is about.

## The problem, measured

`CLAUDE.md` is **263,773 chars / 3,315 lines**, about **66k tokens loaded into every session on
both machines**. The harness warns past 150k.

| | chars | share |
|---|---|---|
| One chronological feature log — `Verified working` (12,617) plus the 191,010-char block mis-filed under the `Edge Functions` heading | **203,627** | **77%** |
| Everything else — concept, stack, commands, dependencies, machines, decisions, tripwires, the auth/DNS/Actions config tables, auditing | 60,146 | 23% |

The log is **92 entries**, averaging ~2,100 chars; the 39 largest total 141,992 on their own.
Everything after line 414 is log content sitting under a heading that claims to be about Edge
Functions — the section boundary broke and nothing noticed, which is itself the finding: **no
guard reads this file.**

**A one-time trim does not solve it.** Measured from `git log`:

```
2026-08-13  101,930      2026-08-20  198,047
2026-08-15  135,224      2026-08-21  262,007
2026-08-17  142,196
```

**+160k chars in 8 days — about +20k chars/day, +5k tokens/day.** Trimmed to 45k today, the 150k
warning returns in roughly **five days**. The load-bearing half of this plan is the rule that stops
regrowth, not the cleanup.

Two facts that scope the work:

- **None of this deploys.** `netlify.toml`'s build-ignore excludes `*.md`, `docs`, `.claude`,
  `scripts` and `audit`, so the whole restructure is free against the 3-deploys/day budget
  (confirm with `npm run deploys:today` anyway before any PR that also touches a build input).
- **The agents are mostly unaffected.** 13 files in `.claude/agents/` reference `CLAUDE.md`, and
  they cite sections that *stay* — "App concept", "Open decisions", "Supabase auth configuration",
  the command list. Only `trippy-docs-auditor` needs its scope widened, since its own file calls
  CLAUDE.md "highest stakes, because it's loaded into every session".

## The precedent this follows

This exact move was already made one level down. `audit/FINDINGS.md` reached 4,687 lines / ~111k
tokens while `AUDITOR-CONVENTIONS.md` rule 6 told every lane to read it before starting. CLAUDE.md
records both the migration and its reason: *"That instruction was no longer possible to follow,
which meant duplicate detection was degrading silently."* The narrative moved to
`audit/rounds/<date>.md` and `audit/fixes/<date>.md`, leaving an index and an invariant
(`check-ledger.mjs` fails if status appears outside the index).

The identical failure is now happening to CLAUDE.md, and the same shape fixes it: **index and
durable rules in the loaded file; narrative in dated files that load on demand; a guard that keeps
them apart.**

## Where content goes

Sorted by what the content actually *is*, not by which entry it arrived in.

### 1. `docs/build-log/YYYY-MM.md` — the narrative

All 92 entries, moved **verbatim**, append-only, never loaded into context. Zero information loss.
Monthly files rather than per-feature, because the log genuinely is chronological — entries say
"the same day", "stacked on PR B", "production caught up the same night" — and because it matches
`audit/rounds/<date>.md`.

`docs/build-log/README.md` is the index: one row per entry — date, title, F-ids, one-sentence hook.

### 2. `docs/areas/<area>.md` — living design notes

Rewritten **in place**, not appended, so each is bounded by construction. This is where the ~36
"worth not rediscovering" items land when they are about one surface. Planned set:

`photo-viewer`, `timeline-media`, `expenses`, `itinerary`, `chat`, `shopping`, `travel-plans`,
`dashboard`, `profile-identity`, `edge-functions`, `auth-boundary`.

`auth-boundary` is a P2 requirement, not a nicety: the "Supabase auth configuration" section is
13,828 chars, and the GoTrue redirect-rule characterisation inside it is durable but long. The
**table** and the four numbered rules stay in CLAUDE.md; the upstream-source reading, the
60-candidate probe write-up and the exploitation analysis move.

### 3. `CLAUDE.md` — orientation, config, house rules

Keeps: what trippy is, stack, commands, dependencies, the two machines, open decisions, the
Supabase project table, the deploy/database tripwires, and the three configuration tables that
exist nowhere else (Supabase auth, DNS, GitHub Actions) — plus **two new things**:

- **House rules** — the cross-cutting invariants currently buried in narrative, terse, each with a
  pointer to the build-log date that earned it. These are the highest-value lines in the file and
  today they are the hardest to find. Known examples, each stated repeatedly across entries:
  *a guard that reads source must strip prose first* (stated seven separate times);
  *the migration must reach production before the client* (F-146 ordering);
  *mutate from a committed tree, or the revert is a deletion*;
  *a probe whose setup step failed will often still satisfy its own assertion* (four instances);
  *verify the harness before believing what it says about the product*;
  *a narrow element is not a narrow viewport*;
  *an assertion is worthless if any path other than the one under test can satisfy it*;
  *anything rAF-driven cannot be verified from this browser automation surface*;
  *ask the device in front of you, never the user agent string*;
  *a measurement must name its machine*.
- **A pointer table** — "touching X? read Y first", covering every `docs/areas/` file and every
  skill.

### 4. `docs/STATE.md` — generated, never written by hand

`npm run state` measures and writes: spec count, script-test count, build raw/transfer, migration
count, index count, ledger findings, and — when `.env.audit` credentials are present — columns /
policies / indexes per project and `db:check-parity`. Missing credentials print **UNMEASURED**
rather than failing, matching `check-auth-config.mjs`'s existing convention. The file records
**the machine and the date**, per the standing rule that a measurement names where it was taken.

133 lines of CLAUDE.md are currently hand-written point-in-time numbers. The file's own policy
already says they are *"cheap to re-measure and worthless once stale; if you cannot re-run them,
delete them rather than leaving them to be believed."* Generating them enforces that policy
instead of restating it.

## Skills (4 new, added to the existing `deploy` / `db-migrations` / `db-backup`)

Deliberately **process** lanes, not feature areas — these are the recurring disciplines scattered
across all 92 entries, and they auto-load by description exactly when the work starts.

| skill | owns |
|---|---|
| `angular-specs` | Karma/Jasmine discipline: `store-stubs.ts`'s factory contract and `PublicSurface<T>`, mutation verification, vacuous assertions, the NgModel-writes-on-a-microtask trap, harness-vs-product diagnosis, what a real ChromeHeadless can and cannot exercise |
| `guards` | `scripts/*.test.mjs` house rules: strip prose before reading source, guard-the-guard tests, biconditionals, derive the set from the schema rather than a remembered list, never cap coverage silently |
| `probes` | `audit/probes/` suites against dev: fail-first verification, cleanup-by-re-read, the dev-only enforcement, why a policy can only be proven against a live database |
| `design-handoff` | The screen-redesign workflow: read the code before trusting a handoff's premises (stale premises have appeared in every handoff so far), the AskUserQuestion forks, the live walk and what automation cannot verify |

Feature surfaces stay plain `docs/areas/*.md`, reached through CLAUDE.md's pointer table and a
header comment in each area's main source file.

## The guard — `scripts/claude-md-size.test.mjs`

In `npm run test:scripts`, written to the same house standard it enforces (guard-the-guard test,
failure message naming the correct destination rather than just the violation).

1. **Total ceiling**, ratcheted down through the phases below.
2. **Per-section ceiling of 8,000 chars.** A meaningful forcing function on exactly the two
   sections that will still be oversized after P1: "Supabase auth configuration" (13,828) and
   "Auditing" (8,908).
3. **No point-in-time measurements in CLAUDE.md.** Pattern-specific, not a blanket digit ban —
   CLAUDE.md legitimately carries `300 credits`, `500 MB`, `30 per 5 minutes`, `3 deploys per day`.
   Rejected: `\d+ specs`, `\d+ script tests`, `kB raw`, `kB transfer`, `\d+ migrations ahead`,
   `\d+ TOC entries`, `\d+ columns, \d+ policies`, `\d+/\d+ both ways`, `check-ledger \(\d+ findings\)`.
   The message points at `docs/STATE.md`.
4. **A pointer biconditional**, shaped like `origin-contract.test.mjs`: every `docs/areas/*` and
   `docs/build-log/*` file CLAUDE.md names must exist, **and** every file in those directories must
   be named by CLAUDE.md or by the build-log index. Neither dangling nor orphaned.
5. **A section-integrity check** — the parse must find the `##` headings that obviously exist, so a
   guard broken the other way cannot demand nothing and pass forever (the `policyless-tables`
   lesson).

## The convention going forward

**This is the part that actually answers "going forward", and it belongs in CLAUDE.md itself** —
the other machine learns it only by reading that file.

A shipped feature no longer produces a CLAUDE.md commit. It produces:

1. an **append** to `docs/build-log/YYYY-MM.md` — the full entry, exactly as written today;
2. an **in-place rewrite** of the affected `docs/areas/<area>.md`;
3. `npm run state`;
4. CLAUDE.md **only if a new cross-cutting invariant was learned** — one or two lines in House
   rules, with a build-log date pointer.

Append-only growth moves to a file nothing loads. Every file that *is* loaded is rewritten in
place, so its size is a function of the app's current shape rather than of its history.

## Phases

| id | phase | outcome | ceiling after |
|---|---|---|---|
| **CM-01** | Guard | **Done 2026-08-24.** `claude-md-size.test.mjs`, 9 assertions, every one mutation-verified. Ratchets down only. | **65,000** (at 59,846) |
| **CM-02** | Lift-and-shift | **Done 2026-08-24.** 203,629 chars → `docs/build-log/2026-08.md`, byte-identical, verified against `git show HEAD:CLAUDE.md`. Index generated (106 entries). Extracting the Edge Functions runbook moved to CM-04, to keep this a pure move. | **65,000** |
| **CM-03** | House rules | **Done 2026-08-24.** 33 cross-cutting invariants, each verified findable in the log. | **65,000** (at 64,570 — 430 left) |
| **CM-04a** | Config prose → areas | **Done 2026-08-24.** auth-boundary, password-policy, dns-deliverability, auditing + pointer table. 185/193 identifiers verified preserved. | **48,000** (at 46,624) |
| **CM-04b** | Per-surface notes | **Done 2026-08-24.** Ten area docs, 80,797 chars; every cited path and symbol verified to resolve. | **48,000** (at 45,949) |
| **CM-05** | Skills | **Done 2026-08-24.** `angular-specs`, `guards`, `probes`, `design-handoff`; guard asserts every named skill exists. | 48,000 (at 46,282) |
| **CM-06** | `npm run state` | **Done 2026-08-24.** `docs/STATE.md` generated; 6 parser tests, every parser throwing on unknown input. | 48,000 (at 46,562) |
| **CM-07** | Convention + agents | **Done 2026-08-24.** docs-auditor scope widened to the split-out prose and the skills; three stale counts fixed. | 48,000 (at 46,562) |

CM-02 is a pure, reversible move and should land on its own — it takes the file under the harness
limit immediately, and it is reviewable as a diff that adds and deletes the same bytes.

**CM-02 must be byte-lossless, and proven rather than asserted.** The repo checks out CRLF on
Windows and LF on the Mac, so the move must not reflow line endings; the PR carries a check that
the moved text concatenates back to exactly what was removed.

## Risks

- **R1 — the lessons stop being read.** CLAUDE.md grew this way *because it works*: the entries
  stop rediscovery, and memory does not travel between the two machines. Mitigated by keeping House
  rules in the loaded file, by the four auto-loading skills, by the pointer table, and by header
  comments in hot source files. This is the risk worth spending CM-03/CM-04 carefully on.
- **R2 — CM-03/CM-04 are judgement-heavy and long.** Phased one or two areas per PR; each PR is
  self-contained and leaves the tree green.
- **R3 — the build log becomes a dump nobody indexes.** The pointer biconditional in the guard is
  what stops that.
- **R4 — the guard becomes something to fight.** 45,000 chars is generous enough that a genuine new
  invariant always fits; the failure message names the destination, so the cheap fix is the correct
  one.
- **R5 — a feature ships mid-restructure** and its entry lands in the old place. Prefer landing
  CM-02 with no feature branch open; otherwise accept the merge and move the stray entry.
- **R6 — the other machine.** Until it reads the updated CLAUDE.md it will keep appending. CM-07's
  convention paragraph goes in early and near the top, not at the end.

## What this does not change

The entries themselves. Nothing is deleted, summarised away, or judged not worth keeping — the
build log holds every one verbatim, and the distillation in CM-03/CM-04 is *additive* to that.
