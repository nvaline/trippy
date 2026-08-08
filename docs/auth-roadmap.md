# Auth migration roadmap — magic link → email/password + Google

**Written:** 2026-08-03, at `f6edc3e` · **Informed by:** the round-8 auth audit
(`audit/2026-08-03-auth.md`, F-118…F-129)

**Status, 2026-08-03:** phases 0, 1 and 4 **shipped**. Phase 2 (Google) **skipped**, Phase 3
(Facebook) **deferred**. Email/password sign-in is live on dev; production sign-in is deliberately
off. Outstanding: Resend SMTP (Phase 0 item 2), and the round-9 findings F-130/F-131/F-133.

This document is written to be followed from a fresh session. Per the project's standing rule,
each phase still gets a detailed implementation plan approved **before** any code — this file
decides *what and in which order*, not the line-level *how*.

## Why

Magic-link-only sign-in couples every login to an email round trip through a rate-limited shared
sender (the 429 copy in `login.component.ts:46` exists because it was hit), cannot be probed
end-to-end by the audit (no inbox access — see "The one thing that cannot be executed" in the
round-8 report), and carries the expired-link failure modes F-119/F-120. Password + OAuth sign-in
removes email from the daily path entirely.

## Decisions

| # | decision | state |
|---|---|---|
| D1 | Existing accounts: **hard cut.** Production users are deleted (owner-executed). Magic link is removed outright — no fallback, no migration UI. An account without a password self-serves through the password-reset flow, which *is* the "force password on next sign-in" mechanism with zero throwaway code. The two dev test accounts stay: the probe user already has a password (`.env.audit`); the second account sets one via reset or dashboard | **decided** 2026-08-03 |
| D2 | Facebook: **deferred.** Code is one `signInWithOAuth` call, but Meta requires app review, business verification, a hosted privacy policy and a data-deletion callback — none exist (production lane's unrun legal surface). Facebook accounts can also carry **no email**, which breaks `search_users` / `normalize_search_email` and the app's email-is-the-account model (F-129). Revive only when: production origin exists, privacy policy hosted, data-deletion endpoint designed | **decided** 2026-08-03 |
| D3 | Account-linking policy: **A — automatic linking only**, the platform default. B (a manual link/unlink UI for different-email identities) is the designated later enhancement and layers on without rework; revisit when a real user hits the different-email second-account case | **decided** 2026-08-03 |

### D3 options (A chosen; kept for the record)

Background: Supabase links an OAuth identity onto an existing account automatically when the
emails match and are verified. That default is the platform's grain; the options differ in what
gets added around it. Whichever is chosen, Phase 2 includes a deliberate two-account test on dev,
because the observed behavior — not the docs — is what gets recorded here.

- **A. Automatic linking only (platform default, least code).** Same verified email = one
  account, whichever button was pressed. Matches the existing email-is-the-account model. Gap: a
  user whose Google address differs from their signup address silently gets **two** accounts,
  two profiles, two membership sets — and `search_users` can only find one per address.
- **B. Automatic + a manual link/unlink UI in the profile.** Everything in A, plus
  `linkIdentity()`/`unlinkIdentity()` behind the dashboard's manual-linking toggle, so a
  signed-in user can attach a Google identity with a *different* email to their existing
  account. Closes A's gap. Cost: profile UI + the must-keep-one-identity guard rail (~1 extra
  day), and unlink is a new destructive action needing confirm (per the app's own conventions,
  F-101).
- **C. One method per account (no linking).** Not cleanly supported on hosted Supabase — the
  automatic link is not a dashboard toggle, so this means custom pre-signup checks fighting the
  platform, and it contradicts `normalize_search_email` treating variants as one identity
  (F-128). Listed for completeness; **recommended against.**

Recommendation: **A for Phase 2, with B as a later enhancement** once real users demonstrate the
different-email case. B's UI can be added without rework on top of A.

## Phase 0 — Unblockers (~1 day of code; dashboard/DNS work is owner-executed)

1. **F-118 / Site URL.** OAuth is a redirect flow; it cannot ship to a project whose Site URL is
   `http://localhost:3000`. Dev work proceeds against `localhost:4200` (dev's Site URL is
   correct, measured in round 8). **The paused production-host decision gates every production
   rollout step in this roadmap.** Interim: set production's Site URL to a dead origin so it
   stops pointing magic-link tokens at users' local dev servers.
2. ~~Custom SMTP: Resend.~~ **Done 2026-08-04** (owner-executed): `itrippy.net` verified in Resend,
   custom SMTP configured on the **production** project (`smtp.resend.com`, sender
   `no-reply@itrippy.net`), and the built-in 2-emails/hour cap raised. Dev keeps the shared sender —
   confirmations are off there and reset volume is trivial. This removes F-166's onboarding ceiling.
   **Left open, deliberately:** confirmation emails currently land in **spam** (F-168) — a
   deliverability tune (DMARC / domain warmup), not a throughput problem, deferred by the owner.
3. ~~Fix F-119 and F-120 first, not as cleanup.~~ **Done 2026-08-03**, branch
   `auth-phase0-link-fixes`, plan approved beforehand; both re-verified in-browser against the
   audit's own sequences. See "Fixes applied after round 8" in `audit/rounds/2026-08-03.md`.
4. ~~Delete production users.~~ **Done 2026-08-03** (owner-executed SQL, one implicit
   transaction: experiences → notifications → friendships → auth.users; verify query returned
   zero across all seven tables). Storage buckets emptied; **"Allow new users to sign up" is OFF
   on production** — re-enable it as part of the Phase 1/2 production rollout, or sign-up will
   mysteriously fail. The planned dev rehearsal was dropped: the FK order was derived from the
   schema directly, and batch atomicity made a failed run harmless. Paste lesson recorded: no
   `--` comments in runbook SQL — a paste can collapse lines and silently comment out the rest.

## Phase 1 — Email/password — **DONE 2026-08-03**, branch `auth-phase1-password`

Shipped as specified. Deltas worth carrying forward:

- **Dev has confirmations OFF, production keeps them ON** (decided during the phase so the round
  trip was verifiable at all). `signUpWithPassword` returns whether a session came back, so the UI
  distinguishes "signed in" from "check your inbox" instead of assuming an environment — but the
  inbox branch has **never run against a live production signup**, and round 9 found it is a dead
  end with no resend, no address correction and no sign-in link (F-135). Exercise it against a
  confirmations-on project *before* re-enabling production signups.
- **`describeAuthError`** (`src/app/core/auth-error.ts`) is new and unplanned: mapping auth-js error
  codes to actionable copy. Two lessons paid for here — `over_email_send_rate_limit` was only found
  by hitting it live, and the code lookup needed `Object.hasOwn` because a code of `toString`
  otherwise resolves through the prototype chain.
- **Signup is still disabled on production** (Phase 0, item 4). Re-enabling it is a rollout step,
  gated behind F-118's real Site URL.
- **Verification technique that worked**, when the browser could not: drive GoTrue directly with the
  publishable key from a scratch `.mjs` in the repo root (for module resolution) — old password
  refused, new accepted. Faster and less brittle than fighting `guestGuard` for a signed-out tab.
- **Owner cleanup:** `phase1-throwaway@trippy.local` deleted 2026-08-03, along with round 9's
  `r9-throwaway@`, `r9-recovery@` and `nope@nope`.

Original plan below, kept for reference.

Dashboard: confirm-email ON; set minimum password length; note (don't block on) captcha
(Turnstile/hCaptcha) and leaked-password protection — production-hardening items once real
signups exist, since passwords open a credential-stuffing surface magic links never had.

Code, all of it in the two files that own auth today plus new siblings:

- **`AuthService`** (`src/app/core/auth.service.ts`): add `signUpWithPassword` (display name into
  `options.data.display_name` — `handle_new_user` already reads it, `schema.sql:83`, closing
  F-124 for every new user), `signInWithPassword`, `requestPasswordReset`, `updatePassword`;
  **delete `signInWithMagicLink`**. Every redirect construction keeps the `safeReturnUrl`
  discipline documented at `auth.service.ts:151-162`.
- **Login rework** (`src/app/auth/login.component.*`): password form, link to signup and reset;
  the `sent` state and shared-sender 429 copy go away; `authError` rendering stays (F-120's fix
  routes here).
- **Signup page** (new): email + password + display name, confirmation-email sent state.
- **Reset flow** (new, two halves): request page (`resetPasswordForEmail` with `redirectTo`
  through `safeReturnUrl`), and a set-new-password page that handles the recovery-session
  landing (`PASSWORD_RECOVERY` event) — a route/guard state the app has never had; design it
  against F-119's fragment handling explicitly.
- **Change password** in the profile page.
- **`returnUrl` threading** through signup and reset — every new flow is a new place a crafted
  `/login?returnUrl=` can point (the threat model in the `return-url.spec.ts` nine cases).
- **Specs** for each new component/service path; **probes**: extend
  `audit/probes/2026-08-03-auth.mjs`-style coverage with password sign-in probes. Password auth
  is fully probe-able end-to-end (no inbox boundary), which permanently strengthens the auth
  lane.

## Phase 2 — Google OAuth (~1–1.5 days; +~1 day if D3 = B)

- Google Cloud Console OAuth client (owner-executed; write a runbook when this phase's plan is
  drawn), provider config in Supabase dashboard.
- **Migration**: `handle_new_user` currently coalesces `display_name` → email. Google populates
  `full_name` / `name` / `avatar_url`(`picture`), not `display_name`, so today's trigger gives
  Google users an email display name (F-124's door, reopened). Migrate to coalesce
  `display_name` → `full_name` → `name` → email. Same-commit `schema.sql` sync; `db:check-sync`
  enforces.
- Sign-in button + `signInWithOAuth({ provider: 'google' })` with `redirectTo` through
  `safeReturnUrl`.
- **The D3 test, executed not assumed**: with the two dev accounts, sign up via password, then
  OAuth with the same email (expect link), then OAuth with a different email (expect second
  account under A) — record observed behavior in the phase's report/commit.

## Phase 3 — Facebook: deferred per D2

Do not start. Revival conditions listed in D2.

## Phase 4 — Retirement + audit — **DONE 2026-08-03**, branch `auth-phase4-retirement`

Ran in a different order than planned, for a reason worth keeping: **the docs had to be repaired
before the audit could run.** `trippy-auth-auditor`'s own file opened with "Magic link is the only
way in… That single fact drives most of what's interesting here", so auditing first would have
audited a fictional app — the F-074 failure class the docs lane already caught once. A sweep for
that premise found it in three *other* agents too (production, scale, ux), each shaping a different
lane's judgment.

What happened:

- **Part A — doc repair** (`dba14f6`). Four agent files, `CLAUDE.md`'s auth sections, `seed.sql`'s
  no-users guard (it told you to sign in with a magic link), and five stale code comments.
  **F-125 closed.** The magic-link vestige grep now returns only deliberate historical references.
- **Part B — the round-9 delta audit** (`audit/2026-08-03-auth-2.md`): 4 HIGH, 3 MEDIUM, 2 LOW,
  1 INFO. Nothing regressed. It could execute a full signup round trip, which round 8 could not —
  the point of doing it after Phase 1.
- **F-132 fixed** (`92ef82c`) out of order, because it silently deleted payment handles on an
  ordinary path. See the ledger for the fix and its verification.
- **F-134's cause confirmed** (`d08d592`): Supabase moved the redirect boundary server-side. Not
  configuration, not us, and nothing in this repo can fix it — only re-measure it.

Two planned items were **not** done, deliberately:

- **The probe suites were not extended.** Round 9 wrote `audit/probes/r9-scratch.mjs` instead, which
  is scratch rather than suite. Password auth is now fully probe-able with no inbox, so a permanent
  auth suite is worth building — it just wasn't this phase's job.
- **F-121 and F-123 were re-graded but not fixed.** F-121 holds at HIGH for a *new* reason
  (revocation latency, not re-entry cost). F-123 should drop to LOW, and the auditor's instruction
  is explicit: **do not** switch `signOut` to `scope: 'local'` — the real defect is F-131.

**Left open, needing a plan:** F-130, F-131, F-133 (all HIGH), plus F-135…F-139.

## Effort summary

| slice | effort |
|---|---|
| Phase 0 (code portion) | ~1 day — **done 2026-08-03** (Resend still outstanding) |
| Phase 1 email/password | ~3 days — **done 2026-08-03** |
| Phase 2 Google | ~1–1.5 days — **skipped 2026-08-03**, not built |
| Phase 4 retirement + audit delta | ~1 day — **done 2026-08-03** |
| **Total, dev-complete** | **~6–7 days** — email/password shipped; Google outstanding |
| Production rollout | **gated on the host / Site-URL decision (F-118)** |
| Facebook | +0.5 days code, weeks of Meta process — deferred |

## Findings interplay (so the audit ledger stays coherent)

| finding | effect of this roadmap |
|---|---|
| F-118 | prerequisite; unresolved until the host decision returns |
| F-119, F-120 | prerequisites, fixed in Phase 0 |
| F-121, F-123 | unchanged by migration but more visible after it; fix in Phase 4 era |
| F-124 | closed for new users (Phase 1) and OAuth users (Phase 2 migration) |
| F-129 | typo-orphan half closed in Phase 4; email-change/account-deletion halves remain |
