---
name: guards
description: Writing or changing one of trippy's static guards — the scripts/*.test.mjs files run by npm run test:scripts that read source, schema, config and committed artifacts and fail the build when an invariant is broken. Covers the house rules they all follow (strip prose first, guard the guard, biconditionals, derive the set, bounded and self-retiring exemptions) and when a guard is the wrong tool. Use when adding a guard, when one fails and you are tempted to exempt rather than fix, or when deciding whether an invariant belongs in a guard, a spec or a probe.
---

# Static guards (`scripts/*.test.mjs`)

`npm run test:scripts` runs `node --test scripts/*.test.mjs` — the invariants Karma cannot reach:
agreement between files that have no reason to agree, config that only fails in production, and
committed artifacts that must match their generator.

There are ~31 of them. Read two before writing one: `policyless-tables.test.mjs` for the
derive-and-guard-the-guard shape, `origin-contract.test.mjs` for the cross-file biconditional.

## The five house rules

**1. Strip comments before reading source.** Seven guards have failed on a paragraph that
*explained* the thing they count — `check:deploy` demanded a CSP entry for an origin five files were
explaining the removal of, and its own printed advice would have undone the fix.
`modal-dismiss.test.mjs` failed at a line number inside an English paragraph. Replace comments with
**newlines**, not nothing, so reported line numbers stay true.

The corollary bites too: **identifiers are prose.** A `revoke` extractor matched the word inside the
policy name `"members can revoke invites"` and crashed a restore mid-flight.

**2. Guard the guard.** A parse broken toward *finding nothing* demands nothing and passes forever —
the direction that costs weeks. Assert it still finds what obviously exists, and put a sanity bound
on the result:

```js
for (const table of ['experiences', 'profiles', 'chat_messages', 'media'])
  assert.ok(tablesWithPolicies.has(table), `${table} has policies but the parse missed them`)
assert.ok(policyless.length < rlsTables.size / 2, 'the policy parse is broken')
```

`policyless-tables.test.mjs`'s first draft was wrong in the dangerous direction: a single-line
`create policy` pattern missed every policy written with `on <table>` on the next line — most of
them — and reported fourteen policyless tables including `experiences`.

**3. Prefer a biconditional to a ban.** A guard that forbids a word inverts into a guard against
telling the truth the day the feature ships: `social-meta.test.mjs` forbade "video" while video was
unbuilt. `promised-capabilities.test.mjs` replaced it — the bucket accepts video *iff* the welcome
screen promises it. Counters without the privacy disclosure is a policy that lies; the disclosure
without counters is a policy that over-claims; both fail.

**4. Derive the set from the source of truth**, never from a list somebody remembered. F-276 named
three tables; the guard derived four from `schema.sql` (RLS-enabled minus has-policies) and said so.
`check-deploy-config.mjs` derives its required rules from the prefixes `dist/` actually emits.

**5. An exemption needs a ceiling, a reason, and a test that retires it.** *Exempt* once meant
*unbounded* here — `asset-weight.test.mjs`'s exempt set had no ceiling at all, so a second budget
now covers everything including exemptions. And never cap coverage silently: if a guard bounds what
it checks, print what was dropped.

The self-retiring pattern, which has now fired for real:

```js
assert.ok(section.chars > MAX, `"${title}" is now under the cap. ${retiredBy} is done — delete its entry`)
```

## Failure messages are the deliverable

A guard fails in front of someone who did not write it. Name the finding id, say what to do, and
give the literal fix. `policyless-tables.test.mjs` prints the exact `revoke` statement to add and
explains why RLS alone is not enough. `claude-md-size.test.mjs` names the correct destination for
each kind of content rather than just the byte count.

## Mutation-verify, and expect collateral

Apply each break individually, assert the replacement landed (see the `angular-specs` skill for the
CRLF trap), and record which test went red. Collateral is fine when it is **attributable**: breaking
a section parser legitimately trips the size cap and the exemption check as well as the
guard-the-guard test.

A mutation that turns *nothing* red is the finding. That is how the pointer biconditional in
`claude-md-size.test.mjs` was caught being vacuous — it required each build-log filename to appear
in the index, but the index links every entry *by filename*, so deleting a file's heading left
hundreds of rows satisfying it.

## When a guard is the wrong tool

- **It cannot see the live database.** `db:check-live` reads columns, policies and indexes;
  **grants** are visible to neither, and a bucket's allow-list is a row in `storage.buckets`. Those
  need a probe (see the `probes` skill) or a direct `has_*_privilege` read.
- **It cannot see PostgREST or the platform.** Dev and production run different PostgREST versions,
  so a dev measurement does not transfer.
- **It cannot see whether prose is true.** A size guard is not a docs auditor.
- **A guard over source is not a guard over behaviour.** `signed-url-ttl.test.mjs` is satisfied by
  ONE `(error)` binding per template, so a new tile variant missing one ships broken thumbnails with
  the guard green. Behaviour needs a spec.

## Line endings

Guards run on both machines. Normalise `\r\n` before matching or measuring, or the same file is two
different inputs — a ceiling tuned on Windows is a different rule on the Mac.
