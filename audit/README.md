# audit/

Ten read-only audit lanes share this directory. It is the project's memory of what has been looked
at, what was found, and what was deliberately let stand.

## Which file answers which question

| question | file |
|---|---|
| What is wrong right now? | `FINDINGS.md` — every finding ever, with status |
| Why is *that* not a finding? | `ACCEPTED.md` — deliberate tradeoffs, never re-reported |
| How do I run an audit? | `AUDITOR-CONVENTIONS.md` — the shared contract |
| What did round N actually find? | `reports/<lane>/<date>-<lane>.md` |
| What proved it? | `probes/` — see below |

Agent definitions live in `.claude/agents/`, not here: they own *what* each lane looks for, while
`AUDITOR-CONVENTIONS.md` owns *how* every lane works, so a convention changes in one place.

## Layout

```
FINDINGS.md              the ledger — one canonical row per finding, validated in CI
ACCEPTED.md              decisions, with scope and revisit conditions
AUDITOR-CONVENTIONS.md   operating rules, severity scale, report format
reports/<lane>/          one file per run, newest last
probes/suites/           permanent, re-runnable, part of the regression contract
probes/archive/<lane>/   one-shot evidence for a finding, never re-run
```

`reports/core/` holds rounds 1–4, which predate the nine-lane split (2026-08-03) and were produced by
a single combined agent. The security lane was split out of `trippy-auditor` on 2026-08-04, so
`reports/security/` starts at that date and everything security-related before it lives in
`reports/core/` — the ledger rows moved lanes, the old reports did not.

## The two rules that matter

**A finding's status lives in exactly one row** — its canonical row in the round table that filed
it. Every other mention, in a regression table or a carried-items list, is a reference. This is not
style: the ledger once claimed fourteen fixed findings were still open, because status was written in
two places and only one got updated.

**`npm run audit:check-ledger` enforces it**, and runs in CI. It also checks that the `F-nnn`
sequence has no gaps, that every cited report and probe file exists, and that nothing listed as
outstanding is actually closed. If it fails on a row you didn't touch, fix it rather than working
around it.

## Probes

```
npm run audit:probe                                  # baseline suite, dev only, always
npm run audit:probe:security                         # the 2026-08-05 security fixes
node scripts/audit-probe.mjs --file <path>           # one suite
```

The suites, and what each is the memory of:

| suite | covers |
|---|---|
| `baseline.mjs` | the RLS invariants every round has relied on — **41 probes** (was written as 36 until 2026-08-07, F-208; five were added at the reactions fix) |
| `auth.mjs` | the password sign-in surface |
| `password-change.mjs`, `reset-enumeration.mjs` | the flows their names describe |
| `security-fixes.mjs` | F-185 / F-186 / F-187, each paired with the permission it must not have broken |

`security-fixes.mjs` exists because those three were closed on a reading of the SQL and a green
toolchain — `.env.audit` was believed absent, so nothing was executed. **It has been run since**
(2026-08-05, and 15/15 in every round after), which is what converted them from argued to proven —
and the first run failed 5 of 15, not because the fixes were wrong but because that morning's
restore rehearsal had stripped the privileges they depend on (F-215). Before recording that a tool
cannot run, try running it.

## Guards that are not probes

A probe proves something about the **database**. A whole class of defect never reaches it: the write
is refused, mangled or never issued by code running in the browser. Those are guarded in the test
suites instead, and they belong in this list because "the probes are green" has been read as
coverage for them.

| guard | run by | enforces |
|---|---|---|
| `scripts/form-contract.test.mjs` | `npm run test:scripts` | no self-clearing submit handler; every form registered; a ratchet on forms whose *rejection* path no spec exercises (F-239) |
| `src/app/dashboard/dashboard-tap-targets.spec.ts` | `npm run test:ci` | the 44 px floor, measured with `getBoundingClientRect` against the real stylesheet (F-227/F-233) |
| `scripts/check-ledger.mjs` | `npm run audit:check-ledger` | this directory's own consistency |

Both of the first two exist because a finding was fixed at the sites where it was noticed and then
came back somewhere else. When you close a class of defect, prefer adding a case to one of these
over a fourth per-site spec — and see "scope a fix to the pattern, not the instance" in
`AUDITOR-CONVENTIONS.md`.

The split between `suites/` and `archive/` is a commitment rather than a filing preference: a suite
is something that should still pass in six months and blocks if it doesn't. Most probes are archive
— they exist so a report's claims can be re-read, not re-run.

Probes sign in to **dev** as a real user with the publishable key, never a service-role key, because
RLS is the thing under test. The dev-only rule is enforced in the harness, not by convention.
