---
name: probes
description: Writing or running trippy's audit probes and e2e suites — the audit/probes/ scripts that sign in to the DEV project as real users and attempt writes RLS should refuse, plus the Edge Function boundary suites. Covers why reading a policy is not enough, the fail-first requirement, cleanup that only appears to succeed, multi-account setup, and the flakes that read exactly like product bugs. Use when adding a probe or e2e suite, when proving a policy, grant, trigger or function boundary, or when a probe reports a failure and you need to know whether to believe it.
---

# Probes and e2e suites

`npm run audit:probe` is the baseline; the rest of the `audit:*` family is in `package.json` and
summarised in CLAUDE.md's Auditing section. Reference material — the lane roster, the dev accounts,
the ledger — is in `docs/areas/auditing.md`.

## Why they exist

**Reading a policy is not enough to know what it permits.** A `FOR ALL` policy with no `WITH CHECK`
reads like it restricts writes and pins nothing; an unqualified `name` inside a policy subquery
silently resolves to the wrong table's column. Both shipped here, and both were caught only by
attempting the write.

**Only the live database proves a policy.** A file-level mutation proves nothing about what the
database will do. When the travel-plans privacy clause needed a fail-first, psql dropped and
recreated the dev policy without the clause, the probe failed exactly its "feature-defining clause"
check, and the policy was restored verbatim.

**For an Edge Function boundary, mutate and redeploy the artifact.** The itinerary-feed suite's
fail-first deleted the attended-only filter, deployed to dev, watched exactly the two scope checks
go red, then restored and redeployed. Function-boundary suites can do that, and nothing less
actually tests the deployed thing.

## Dev only, enforced rather than trusted

`scripts/audit-probe.mjs` hard-codes the URL and key; a `SUPABASE_URL` pointing elsewhere aborts the
run. Probes authenticate with the **publishable key as a real user**, never a service-role key,
since RLS is the thing being tested.

Credentials live in `.env.audit` (gitignored, **LF-only** — a CRLF line is invisible to
`check-live-schema.mjs`, which then reports a credential plainly present as missing).

**`DEV_USER_n` names different accounts on each machine.** Run `node scripts/whereami.mjs`; a probe
transcript from one machine names accounts the other cannot sign in as.

## The founding lesson

**A probe whose setup step failed will often still satisfy its own assertion.** Four instances so
far, all the same shape:

- A cleanup step used a raw `.delete()` on `chat_messages` — a table with no delete policy, because
  the RPC is the only write path — so RLS filtered it to zero rows and it "succeeded", leaking probe
  messages into the seeded chat permanently.
- An e2e suite's own fail-first run leaked its probe experience: cleanup ran as a user whose DELETE
  was RLS-filtered to zero rows and passed on `!error`.

**Verify setup and cleanup by re-read**, never by `!error`. And note **PostgREST returns 204 for an
`update` RLS filtered to zero rows**, so a probe asserting "this is denied" must re-read the row to
tell denial apart from a silent overwrite.

## Assert the reason, not just the refusal

A *policy* denial would satisfy a naive test while leaving a **grant** absent. The write-boundaries
suite asserts **42501** specifically, and the shopping suite asserts each refusal **names its own
constraint**.

Assert the positive direction too. **A `revoke` breaking the feature is the likelier failure than
the hole staying open**, so every "this is refused" gets a matching "the normal path still works,
and still writes the right value".

## Stage a throwaway trip, never the seeded one

Some writes cannot be undone: the travel share trigger posts author-less system chat lines, and
`delete_chat_message` refuses null-author rows by design, so probe artifacts on a shared trip are
permanent. Stage a trip, let its cascade clean up, and verify by re-read.

For a suite that destroys its subject — account deletion — sign up a throwaway account inside the
suite.

## Three accounts is the threshold

Two prove "a friend may, a stranger may not". Only a third proves a **non-member who is a friend**
still cannot reach in, which is a different policy clause.

## When a probe reports a defect, suspect the harness first

**Verify the harness before believing what it says about the product.** A realtime assertion once
timed out on first run, which reads exactly like the feature being broken for other viewers; a
two-minute standalone showed INSERT and UPDATE arriving fine. The probe was racing its own
subscription.

Known flake: the chat-deletion realtime trio at a 15s ceiling under load, raised to 30s — a false
alarm indistinguishable from the true one it exists to catch.

## What probes cover that nothing else can

- **Grants.** `db:check-live` sees columns, policies and indexes only. Prove a grant change with
  `has_function_privilege`/`has_table_privilege` read directly against **both** projects.
- **Storage bucket config**, which is a row in `storage.buckets`.
- **Triggers firing**, which is not the same as EXECUTE being granted — Postgres checks that
  privilege when the trigger is created, not each time it fires.
- **The cron path.** Calling a function with a key from `.env.audit` proves the *function*; only
  firing the migration's own `net.http_post` body from SQL, so it reads the key out of
  `vault.decrypted_secrets`, proves the thing that actually runs on schedule.
- **Testing a limit does not need the resource.** A 500 MB cap is proven by inserting a
  `storage.objects` row *declaring* a large size — the trigger's actual input.
