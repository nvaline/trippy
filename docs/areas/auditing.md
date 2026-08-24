# The audit lanes, the ledger, and the probe environment

`CLAUDE.md`'s "Auditing" section carries what you need to *run* a probe. This is the reasoning
behind the setup, and the parts that are reference rather than instruction.

`audit/README.md` is the entry point to the audit directory itself.

## The roster

Thirteen read-only agents in `.claude/agents/`, each owning one lane, sharing one `F-nnn` id space.
Each agent's lane is its `description:` frontmatter — the session is handed that roster
automatically, so it is not restated anywhere.

`trippy-security-auditor` and `trippy-auditor` together are the closest thing to "the audit", since
they own the probe-backed core between them.

**Three lanes have a subject outside the code** and are the three directed to use web research:
`trippy-marketing-auditor` (how users arrive), `trippy-monetization-auditor` (how revenue does),
both added 2026-08-08, and `trippy-playstore-auditor` (what Google Play would demand), added
2026-08-11. All three still bind to the conventions file and the shared ledger.

**`trippy-playstore-auditor` audits a channel that does not exist yet**, which is the whole
difficulty of its lane: there is no Android project, no manifest, and no decision on record that
trippy is going to a store. Its agent file therefore spends its severity section insisting that a
missing store artifact is **not** a defect in a working web app — grading one HIGH would corrupt a
severity scale twelve other lanes share. Most of its output is `INFO` by design. It inherits
`docs/mobile-evaluation.md` as prior art and is told, in as many words, that the document's *status*
claims are stale while its reasoning is still sound.

**Model pinning is deliberate — do not "fix" it for consistency.** All run on Opus except
`trippy-security-auditor`, pinned to Fable 5 (`model: fable`) because that lane is the deepest and
most adversarial of the thirteen, and `trippy-playstore-auditor`, pinned to Fable 5 at the owner's
instruction.

The lane split happened 2026-08-03; rounds 1–4 were a single eight-dimension agent, which is why
their rows carry `auditor` in the `Lane` column rather than a specific lane.

## The three documents

- **`audit/AUDITOR-CONVENTIONS.md`** — the shared contract: roster, operating rules, confidence
  labels, severity scale, report format. Agent files own *what* to look for; this owns *how*, so a
  convention changes in one place.
- **`audit/ACCEPTED.md`** — deliberate tradeoffs no auditor may re-report. Each entry's `Scope:`
  line matters: an entry can accept an *omission* without accepting its *consequence*.
- **`audit/FINDINGS.md`** — the cross-round ledger. Reports are snapshots; this is the memory.

**FINDINGS.md is an index and nothing else since 2026-08-07**, one row per finding. The narrative
moved to `audit/rounds/<date>.md` (what a round concluded) and `audit/fixes/<date>.md` (how a fix
went), because the file had reached 4,687 lines / ~111k tokens — of which 3,149 were prose — while
`AUDITOR-CONVENTIONS.md` rule 6 tells every lane to read it before starting. That instruction was no
longer possible to follow, which meant **duplicate detection was degrading silently**.

**Status may appear only in the index**; `check-ledger.mjs` fails if a canonical row shows up in a
narrative file, and that invariant is what made moving the prose safe.

That whole episode is the direct precedent for `docs/claude-md-restructure.md`, one level up.

## The dev accounts

**Eight dev test accounts exist**, so multi-user behaviour can actually be exercised: the probe user
(`SUPABASE_AUDIT_*`), a second account whose credentials live only in the Supabase dashboard,
`dev1`–`dev3@trippy.local` (added 2026-08-05) and `dev4`–`dev6@trippy.local` (added 2026-08-06).
`seed.sql` adds every other dev auth user to `[seed] Kyoto Autumn 2026`, so they are members of the
seeded experience.

**Three accounts is the threshold that matters.** Two can prove "a friend may, a stranger may not",
but only a third can prove a *non-member who is a friend* still cannot reach in — a different policy
clause. `audit/probes/suites/invite-flow-e2e.mjs` (22 assertions) is the first suite to use all
three. `trippy-collab-auditor` needs at least two and is instructed to stop if it can only get one.

**`DEV_USER_n` names different accounts on each machine** — see `CLAUDE.md`, "The two machines", and
run `node scripts/whereami.mjs`. The Mac's copy of `.env.audit` maps `DEV_USER_{1,2,3}` to
dev4/dev5/dev6, because dev1–3's passwords were not available there and dev signups are open with
confirmation off, so minting fresh accounts was cheaper than recovering. A probe transcript from one
machine names accounts the other cannot sign in as.

## Lessons the probe suite paid for

- **Before recording that a tool cannot run, try running it.** A paragraph here once claimed nothing
  had been probed since 2026-08-04 "because `.env.audit` is absent from the working copy". It was
  false; the file was present and complete the whole time. The cost was a day in which F-185, F-186
  and F-187 were closed on a reading of the SQL plus a green toolchain, with the suite written to
  settle them sitting unrun. Running it took one command and it failed 5 of 15 — not because those
  fixes were wrong (they were correct, and are now measured) but because that morning's restore
  rehearsal had silently stripped the privileges they depend on (**F-215**).
- **Re-seeding dev needs no dashboard.** Clear `supabase_migrations.seed_files` and re-run
  `db:seed` with the trust marker present, over psql with `SUPABASE_DB_PASSWORD_DEV`. That is how
  the three long-standing data skips were closed on 2026-08-09.
- **`.env.audit` must stay LF-terminated.** A CRLF line is invisible to
  `scripts/check-live-schema.mjs`, whose `/(.*)$/` cannot match before a `\r` — the key parses as
  absent and the script reports a *missing* credential for one plainly in the file. Cost an
  otherwise inexplicable debugging detour on 2026-08-05. `audit-probe.mjs` and the e2e suites
  tolerate both; `check-live-schema.mjs` does not.
