# trippy findings ledger

Every finding any audit round has reported, with a stable global ID and its current status. This is
the auditor's memory: reports are snapshots of one run, and without this file each round has to
re-derive what was already known and can silently let a closed finding come back.

**How to use it.** Every audit run updates this file — including a run that finds nothing new, which
still refreshes *last verified*. IDs (`F-001`…) never change or get reused; a finding that comes back
keeps its ID and moves to `regressed`. Report-local IDs (`C1`, `M4`) are only unique within a report,
which is why they're recorded as a reference rather than used as the key.

**Citing `Where`.** For SQL, name the **object** — the policy, function, table or constraint — not a
line number. `schema.sql` is annotated continuously and its line numbers rot within a day: four rows
here cited lines that, one day later, pointed at unrelated SQL (F-079). Line numbers are fine for
TypeScript, which moves less.

**This file is checked, not trusted.** `npm run audit:check-ledger` (also in CI) validates it against
itself: exactly one canonical row per finding, no gaps in the `F-nnn` sequence, only the statuses and
severities below, every referenced id defined, every cited report and probe file present, and — the
check it was written for — no "carried into round N" row listing a finding whose canonical status is
closed. That last one has drifted twice: the round-8 table listed fourteen fixed round-5 rows as
open.

The rule it enforces: **a finding's status lives in exactly one row.** Every other mention is a
reference. If you find yourself editing status in two places, one of them is wrong.

**Status values**

| status | meaning |
|---|---|
| `open` | reported, still present, not accepted |
| `fixed` | verified absent in current code, with the commit that closed it |
| `accepted` | a deliberate tradeoff — see the linked entry in `ACCEPTED.md` |
| `regressed` | was `fixed`, found present again; re-reported at +1 severity |
| `obsolete` | the code it described no longer exists, so it can't recur |

**Relationship to `ACCEPTED.md`.** That file holds *decisions* and their reasoning; this one holds
*findings* and their state. An `accepted` row points at the relevant entry there rather than
restating it.

**One ledger, ten auditors.** As of 2026-08-03 the audit is split into lanes — see
`audit/AUDITOR-CONVENTIONS.md` for the roster and who owns what. They **share this file and one
`F-nnn` space**, because a finding is a finding regardless of which lane found it, and fragmenting
the ledger would break the regression pass, which is the whole point of having it. Rounds from here
on record an **Auditor** column so a lane can find its own rows; rounds 1–4 predate the split and
were all `trippy-auditor`. Each auditor's regression pass covers the rows in its lane; nobody files
outside their lane — cross-lane observations travel as a "Handoffs" line in the report.

**Regression pass.** A full run re-verifies every `fixed` row against current code. A delta run
re-verifies the `fixed` rows whose files appear in the diff. Anything found present again is filed as
a new finding one severity step higher, cross-referenced to its original ID — a fix that didn't hold
is worse than the original, because it was believed closed.

---

## Round 1 — `2026-08-02-audit.md`

| ID | Ref | Sev | Finding | Where | Status | Last verified |
|---|---|---|---|---|---|---|
| F-001 | C1 | CRITICAL | Refresh or deep-link of any experience/photo page shows "Experience not found" | `src/app/experiences/experiences-loaded.resolver.ts` | fixed | 2026-08-07 |
| F-002 | H1 | HIGH | `itinerary_item_attendees` UPDATE policy pins only `status`, leaving the row rewritable | `supabase/schema.sql` (attendee update policy) | fixed | 2026-08-02 |
| F-003 | H2 | HIGH | `experienceDays()` mixes local parsing with UTC serialization — grid off by one day east of UTC | `src/app/dashboard/experience.ts:103` | fixed | 2026-08-07 |
| F-004 | H3 | HIGH | Invite links never expire and cannot be revoked | `supabase/schema.sql` (`experience_invites`) | fixed | 2026-08-02 |
| F-005 | M1 | MEDIUM | `friendships` UPDATE policy has the same column-pinning gap as F-002 | `supabase/schema.sql` (friendships policies) | fixed | 2026-08-02 |
| F-006 | M2 | MEDIUM | `isUpcoming`/`isCompleted` compare a local date against UTC "today" | `src/app/dashboard/experience.ts:141` | fixed | 2026-08-07 |
| F-007 | M3 | MEDIUM | Any event starting at 23:00 or later fails to save with a generic error | `src/app/dashboard/experience.ts:178` | fixed | 2026-08-07 |
| F-008 | M4 | MEDIUM | Chat subscribes to realtime after the initial fetch — a message in the gap is lost | `src/app/experiences/experience-chat.store.ts` | fixed | 2026-08-07 |
| F-009 | M5 | MEDIUM | Photo signed URLs expire after an hour and are never refreshed | `src/app/experiences/timeline-photo.store.ts:23` | fixed | 2026-08-02 |
| F-010 | M6 | MEDIUM | Leaflet JS and CSS ship in the initial bundle for one route | `angular.json`, `src/app/map/` | fixed | 2026-08-03 |
| F-011 | M7 | MEDIUM | Angular 20.2.4 carries published XSS and DoS advisories | `package.json` | fixed | 2026-08-02 |
| F-012 | M8 | MEDIUM | `expense_splits` has no INSERT policy, so MVP item 3 can't be built as designed | `supabase/schema.sql` | accepted | 2026-08-02 |
| F-013 | M9 | MEDIUM | `experiences` UPDATE policy has no `WITH CHECK` — `created_by` reassignable | `supabase/schema.sql` | fixed | 2026-08-02 |
| F-014 | M10 | MEDIUM | `ExperienceDetailStore` is 1,143 lines owning six concerns and all its data access | `src/app/experiences/` | fixed | 2026-08-03 |
| F-015 | M11 | MEDIUM | Failures in six store operations are swallowed, leaving stale UI with no error | `src/app/experiences/*.store.ts` | fixed | 2026-08-07 |
| F-016 | M12 | MEDIUM | Zero tests, no lint, no CI | `package.json`, `.github/workflows/` | fixed | 2026-08-03 |
| F-017 | M13 | MEDIUM | `schema.sql` is a single mutable file with no migration history or drift detection | `supabase/` | fixed | 2026-08-03 |
| F-018 | L1 | LOW | Modals have no dialog semantics, focus management, or Esc-to-close | `src/app/shared/modal.directive.ts` | fixed | 2026-08-07 |
| F-019 | L2 | LOW | Six text inputs are named only by their placeholder | various templates | fixed | 2026-08-07 |
| F-020 | L3 | LOW | No length limit on any user-entered text, client or database | `supabase/migrations/20260802213417_*` | fixed | 2026-08-07 |
| F-021 | L4 | LOW | `is_experience_member`/`is_experience_admin` are definer without `set search_path` | `supabase/schema.sql` | fixed | 2026-08-02 |
| F-022 | L5 | LOW | No wildcard route and no route titles | `src/app/app.routes.ts:112` | fixed | 2026-08-03 |
| F-023 | L6 | LOW | Timeline images have no lazy-loading, intrinsic dimensions, or `NgOptimizedImage` | `src/app/experiences/tabs/timeline-tab.component.html:12` | fixed | 2026-08-02 |
| F-024 | L7 | LOW | The dashboard search input does nothing | `src/app/dashboard/` | fixed | 2026-08-02 |
| F-025 | L8 | LOW | Two Angular-practice outliers against an otherwise consistent codebase | `src/app/` | fixed | 2026-08-03 |
| F-026 | L9 | LOW | Dev and production share one Supabase project; no host, no error monitoring | `src/environments/` | fixed | 2026-08-02 |
| F-027 | I1 | INFO | Designed in the schema, absent from the app | `supabase/schema.sql` | obsolete | 2026-08-03 |
| F-028 | I2 | INFO | Operations with no policy, so the corresponding edit can never exist | `supabase/schema.sql` | obsolete | 2026-08-03 |
| F-029 | I3 | INFO | Smaller gaps the code implies but nobody has asked for | — | obsolete | 2026-08-03 |

`F-012` is on the ledger as `accepted` rather than `fixed` on purpose: `expense_splits` still has no
INSERT policy, and that is now the deliberate answer — `create_expense` owns the write so the
shares-sum-to-total invariant can be enforced where the whole set is visible. See **`expense_splits`
has no INSERT policy** in `ACCEPTED.md`.

`F-026` is split by outcome: the dev/production project split shipped, but the host and error
monitoring half carried forward and is tracked as `F-045`.

## Round 2 — `2026-08-02-audit-2.md`

| ID | Ref | Sev | Finding | Where | Status | Last verified |
|---|---|---|---|---|---|---|
| F-030 | H1 | HIGH | Chat opens on the oldest message and never scrolls to new ones | `src/app/experiences/tabs/chat-tab.component.ts` | fixed | 2026-08-07 |
| F-031 | M1 | MEDIUM | Deleting an experience orphans every photo file — unreadable and undeletable | `src/app/experiences/experience-detail.store.ts` | fixed | 2026-08-02 |
| F-032 | M2 | MEDIUM | Invite expiry enforced by a column default, not RLS — a member can mint a long-lived token | `supabase/migrations/20260802233405_*` | fixed | 2026-08-02 |
| F-033 | M3 | MEDIUM | Dashboard, Calendar and Map render "you have nothing" when the fetch failed | `src/app/shared/experience-load-state.component.ts` | fixed | 2026-08-07 |
| F-034 | M4 | MEDIUM | Four inputs bind to length-constrained columns with no `maxlength` | various templates | fixed | 2026-08-07 |
| F-035 | M5 | MEDIUM | `schema.sql` has already drifted from the migrations it claims to mirror | `scripts/check-schema-sync.mjs` | fixed | 2026-08-03 |
| F-036 | M6 | MEDIUM | The magic-link redirect target is built from an unvalidated query parameter | `src/app/auth/return-url.ts` | fixed | 2026-08-02 |
| F-037 | L1 | LOW | Two icon-only buttons still have no accessible name | various templates | fixed | 2026-08-07 |
| F-038 | L2 | LOW | An end time that isn't after the start is silently replaced instead of rejected | `src/app/experiences/tabs/` | fixed | 2026-08-07 |
| F-039 | L3 | LOW | The photo detail page swallows two load failures | `src/app/experiences/photo-detail.component.ts` | fixed | 2026-08-07 |
| F-040 | L4 | LOW | The timeline renders a blank page while photos load | `src/app/experiences/tabs/timeline-tab.component.html` | fixed | 2026-08-02 |
| F-041 | L5 | LOW | The itinerary member filter permanently hides anyone who joins later | `src/app/experiences/tabs/member-filter.ts` | fixed | 2026-08-07 |
| F-042 | L6 | LOW | The invite modal always claims seven days, including for a reused token | `src/app/experiences/experience-detail.component.html` | fixed | 2026-08-07 |
| F-043 | L7 | LOW | Zoneless is blocked by three plain fields | `src/app/app.config.ts:15` | open | 2026-08-03 |
| F-044 | L8 | LOW | No host, no SPA rewrite rule, no CSP; error monitoring is a `console.error`. **Closed 2026-08-04 by the Netlify launch**: `itrippy.net` is live, `public/_redirects` carries the SPA fallback and `public/_headers` the CSP — all three verified on the live origin by the round-15 production lane. The fourth clause (console-only monitoring) is **not** fixed and is split out as **F-180**, rather than left dangling under a title that is now mostly false | `src/app/core/app-error-handler.ts`; `netlify.toml`, `public/_headers`, `public/_redirects` | fixed | 2026-08-04 |
| F-045 | I1 | INFO | What is still designed-but-unbuilt | `supabase/schema.sql` | obsolete | 2026-08-03 |
| F-046 | I2 | INFO | Operations with no policy, so the corresponding edit still cannot exist | `supabase/schema.sql` | obsolete | 2026-08-03 |
| F-047 | I3 | INFO | Smaller gaps the code implies | — | obsolete | 2026-08-03 |

`F-043`'s blockers were removed (the three plain fields are signals now); what remains is the
decision to call `provideZonelessChangeDetection()`, not work. `F-044` is **closed as of 2026-08-04**:
the host decision it waited on was made (Netlify, `itrippy.net`), and the SPA rewrite and CSP shipped
with it. Its console-only-monitoring clause was never fixed and continues as `F-180` — the same
split-by-outcome treatment `F-026` got, for the same reason: a row whose title is three-quarters
false stops being findable.

## Round 3 — `2026-08-02-audit-3.md`

Full run at `2ec3734`. Toolchain entirely green (lint, typecheck, 72 specs, build, `db:check-sync`,
`npm audit`) and 36 probes passed across three suites. **No regressions** — all 44 `fixed` rows
re-verified against current source.

| ID | Ref | Sev | Finding | Where | Status | Last verified |
|---|---|---|---|---|---|---|
| F-048 | H1 | HIGH | `expenses` has a direct INSERT policy, so any member can bypass `create_expense` and plant a splitless expense nobody else can delete | `supabase/schema.sql` (`expenses` insert policy) | fixed | 2026-08-02 |
| F-049 | M1 | MEDIUM | `experience_members` is `FOR ALL` with no `WITH CHECK` — pins no column, and self-demotion is a one-way door | `supabase/schema.sql` (`experience_members` management policy) | fixed | 2026-08-02 |
| F-050 | M2 | MEDIUM | `error.message \|\|` short-circuits `describeWriteError`, so raw Postgres text (`numeric field overflow`) reaches the user | `src/app/experiences/expenses.store.ts:184` | fixed | 2026-08-07 |
| F-051 | M3 | MEDIUM | The adjacent-photo query reports failure on the *comments* signal, and races `loadComments`'s reset | `src/app/experiences/photo-detail.component.ts:161` | fixed | 2026-08-07 |
| F-052 | L1 | LOW | A failed friend search renders as "No users found."; the component's `searchError` branch is unreachable | `src/app/friends/friends.service.ts:117` | fixed | 2026-08-07 |
| F-053 | L2 | LOW | The chat channel is `unsubscribe()`d but never `removeChannel`d, so `teardown()` never runs | `src/app/experiences/experience-chat.store.ts:45` | fixed | 2026-08-07 |
| F-054 | L3 | LOW | `notifications` UPDATE policy is named "mark read" but pins only `recipient_id` — with USING and no WITH CHECK, a recipient could rewrite their own notification's `body` or move it to another experience. **Fixed 2026-08-05** alongside F-143, with the column-grant pattern rather than a wider policy: RLS decides who, `grant update (read_at)` decides what, since WITH CHECK sees only the new row and cannot tell which columns moved | `supabase/migrations/20260805210334_notifications_readable_and_honest.sql`; `audit/probes/suites/notifications-e2e.mjs` (body/recipient rewrites refused) | fixed | 2026-08-07 |
| F-055 | L4 | LOW | Rendered balances drop non-member participants, so the displayed list need not sum to zero | `src/app/experiences/expenses.store.ts:132` | fixed | 2026-08-07 |
| F-056 | I3 | INFO | `media.taken_at` is never written, so the "chronological" timeline is ordered by upload time | `src/app/experiences/timeline-photo.store.ts:143` | open | 2026-08-03 |

Notes on round 3:

- **F-048 is the one to fix**, and it is a one-line `drop policy`. `create_expense` is `SECURITY
  DEFINER` and already writes `expense_splits`, which has no INSERT policy at all — so the RPC is
  unaffected by dropping the `expenses` one. This is the mirror image of `F-012`/`ACCEPTED.md`:
  that entry accepted *not adding* a write policy for an unbuilt feature; this is a write policy
  that was left behind after the feature was built a different way.
- **F-051 is not a regression of F-039.** F-039's swallowing is genuinely gone; the adjacency half
  of its fix was wired to the wrong signal. Filed as new rather than `regressed` for that reason.
- **F-054 is `PLAUSIBLE`, not `CONFIRMED`.** The probe exists
  (`notification-body-is-rewritable-by-recipient`) and skipped: dev has no `notifications` rows,
  because creating one needs an experience with a second member. Re-run once the dev seed grows one.
- **F-055 is not reachable today** — it needs member removal or leave-experience (F-047) to exist.
  Recorded now because both M1's fix and that feature land in the same area.
- Two new probe suites are kept as regression tests the next round inherits:
  `audit/probes/archive/core/2026-08-02-round3.mjs` (expenses write path, error text, `documents`) and
  `audit/probes/archive/core/2026-08-02-round3-members.mjs` (the `experience_members` policy, run as an owner).

### Fixes applied after round 3 (2026-08-02, branch `audit-fixes`)

Seven of the nine round-3 findings were fixed the same day, per an approved plan:

- **F-048** — the `expenses` INSERT policy dropped (`20260803034302_audit_round3_policy_fixes.sql`);
  `expenses` now matches `expense_splits`, RPC-only. Proven by probe `direct-expense-insert-denied`
  (now also in the baseline suite): `new row violates row-level security policy for table "expenses"`.
- **F-049** — the `FOR ALL` policy split into pinned per-operation policies (same migration): INSERT
  at `role = 'member'` only, DELETE of non-owners only, no UPDATE at all. All eight probes in the
  updated `2026-08-02-round3-members.mjs` pass, including `owner-self-demotion-ineffective` — the
  one-way door is closed.
- **F-050** — `expenses.store.ts` now prefers `error.message` only for SQLSTATE `P0001` (the RPC's
  own validation text); everything else routes through `describeWriteError`. The amount input also
  gained `max` and a client-side bound with a human message.
- **F-051** — the adjacency query got its own `adjacentLoadFailed` signal, reset per navigation and
  rendered by the image rather than in the comments pane.
- **F-052** — `searchUsers` throws on error; the component's existing `searchError` branch is now
  reachable.
- **F-053** — chat teardown uses `removeChannel` instead of bare `unsubscribe`.
- **F-055** — the rendered balance list appends departed participants via the new pure
  `balanceParticipants` (`expense-math.ts`), with specs asserting the *rendered* projection sums to
  zero.

Also in the same batch: the `documents` table was dropped outright
(`20260803034303_drop_documents.sql`) — the feature was cut from scope, see `CLAUDE.md`. The
round-3 probe suites were rewritten to post-fix expectations and verified against dev after the
migrations applied: **39 passed, 0 failed, 1 skipped** (the F-054 probe, still waiting on a second
dev member). Lint, typecheck, 74 specs, production build and `db:check-sync` all green.

**F-054** and **F-056** remain open by design: the notifications policy fix belongs with the
notifications UI, and capture-time ordering is a product decision.

### Regression pass, round 3

Every `fixed` row from rounds 1 and 2 was re-verified against current source; `last verified` above
is refreshed to 2026-08-02 for all of them. **Nothing regressed.** Specifically re-proven by
execution rather than reading: F-013 and F-032 (probes), F-011 (`npm audit`), F-010 (build output),
F-035 (`db:check-sync`), F-016 (72 specs). Specifically re-proven by reading both halves: F-038,
which is correctly validated on *both* creation paths (`itinerary-tab.component.ts:218`,
`ideas-tab.component.ts:71`).

### F-046 build-out (2026-08-03)

The two strands of F-046 that stranded a feature were built, per an approved plan
(`20260803154250_media_caption_and_comment_edits.sql`):

- **`media.caption` is writable by its uploader** — UPDATE policy plus a column-level grant
  (`grant update (caption)`) so every other column stays pinned; a caption edit UI shipped in
  `photo-detail.component.*`. RLS `WITH CHECK` can't compare old vs. new rows, so the grant is
  what stops the uploader rewriting `storage_path` or re-pointing `experience_id`. *(Amended
  2026-08-03: this originally said `db:check-sync` does not track grants and that only same-commit
  discipline kept them honest. True when written; F-059 made grants tracked the same day — see
  F-069.)*
- **Comments are editable and deletable by their author** (author-only delete was an explicit
  product decision this round; moderation was considered and deferred). `body` is the only granted
  column; `edited_at` is stamped by the `comments_set_edited_at` BEFORE trigger — the client can
  neither fake nor suppress it — and renders as "(edited)".

Nine probes were added to the baseline suite covering the lifecycle: caption/body updates allowed
for the owner, non-granted columns (`storage_path`, `author_id`) denied, `edited_at` set by the
trigger, another user's comment update ineffective (re-read, skip-if-none), author delete allowed.

F-046 stays **open** for what remains of it: the deliberate no-UPDATE list (`experiences`,
`expenses`, `expense_splits`, `itinerary_items`, `friendships`, `experience_invites`), which is
intentional and argued in `schema.sql`.

**Amended later the same day**: the comment *delete* half changed shape before it ever reached a
user. Hard delete left no trace in the thread and retained nothing, so
`20260803163155_comment_soft_delete_tombstones.sql` replaced it with a soft delete through
`delete_comment` (security definer): the row survives as a tombstone rendered "Comment deleted", the
body is cleared, and the original text is archived in `deleted_comments` — RLS enabled, zero
policies, so no client role can read it. The DELETE policy was dropped (a client could otherwise
`.delete()` past the tombstone), the UPDATE policy gained a `deleted_at is null` guard (`body` is a
granted column, so a tombstone could otherwise be edited back to life), and `set_comment_edited_at`
learned to skip soft deletes so a deletion doesn't read as an edit. Retention of the deleted text is
recorded in `ACCEPTED.md`. Probes updated to match: direct delete ineffective, RPC tombstones and
clears the body without stamping `edited_at`, second call and another user's comment refused,
post-delete edit ineffective, archive unreadable.

---

## Round 4 — `2026-08-03-audit.md`

Delta run at `0d2b56e` over `03eb83b..HEAD` (PRs #2–#5: the F-046 build-out, comment soft-delete
tombstones, the `db:push` dry-run wrapper, the composer `resetForm()` fix). Toolchain entirely green
(lint, typecheck, 78 specs, production build, `db:check-sync`, `npm audit`). **57 probes passed, 0
failed, 2 skipped** across three suites — the baseline plus two new ones written this round.
**No regressions**: the five `fixed` rows whose files appear in the diff were re-verified.

| ID | Ref | Sev | Finding | Where | Status | Last verified |
|---|---|---|---|---|---|---|
| F-057 | M1 | MEDIUM | `revoke execute … from public` does not revoke `anon` — every client-callable RPC, including today's `delete_comment`, runs its body for an unauthenticated caller | `supabase/schema.sql` (the seven RPC revoke/grant pairs) | fixed | 2026-08-03 |
| F-058 | M2 | MEDIUM | `npm run db:push -- --dry-run` still pushes for real; the wrapper ignores the `npm_config_dry_run` env var npm sets when it swallows the flag | `scripts/db-push.mjs:35-39` | fixed | 2026-08-03 |
| F-059 | M3 | MEDIUM | `db:check-sync` compares no grants, and column grants are now the only thing pinning six columns on `media` and `comments` | `scripts/check-schema-sync.mjs:33-39` | fixed | 2026-08-03 |
| F-060 | L1 | LOW | Archived comment text is erasable by nobody, pruned by nothing, and its `profiles` FK makes account deletion permanently unblockable | `supabase/schema.sql` (`deleted_comments`) | fixed | 2026-08-03 |
| F-061 | L2 | LOW | The three new photo-detail write paths bypass `describeWriteError` | `src/app/experiences/photo-detail.component.ts:279,322,358` | fixed | 2026-08-07 |
| F-062 | L3 | LOW | Entering an inline caption/comment edit (or a delete confirm) destroys the focused button and moves focus nowhere | `src/app/experiences/photo-detail.component.html:36,179,218,234` | fixed | 2026-08-07 |
| F-063 | L4 | LOW | A failed photo or signed-URL fetch renders "Photo not found — it may have been deleted" | `src/app/experiences/photo-detail.component.ts:152-164` | fixed | 2026-08-07 |
| F-064 | L5 | LOW | The new comment/media UPDATE policies and `delete_comment` drop the membership check their INSERT counterparts carry | `supabase/schema.sql` (comments/media UPDATE policies, `delete_comment`) | fixed | 2026-08-03 |
| F-065 | I1 | INFO | A whitespace-only comment body is accepted by the database; the non-empty rule is client-side only | `supabase/schema.sql` (`comments` constraints) | open | 2026-08-07 |
| F-066 | I2 | INFO | Photo comments have no realtime channel, so an edit or a tombstone is invisible to anyone with the page already open | `src/app/experiences/photo-detail.component.ts:213-236` | open | 2026-08-07 |
| F-067 | I3 | INFO | `media.caption` is selected by the timeline store and rendered nowhere but the photo's own page | `src/app/experiences/timeline-photo.store.ts:68,105` | fixed | 2026-08-07 |

Notes on round 4:

- **F-057 is the one to fix**, and it is one migration of seven `revoke … from anon` lines. It is filed
  MEDIUM rather than higher on purpose: there is no exploit path today, because all seven functions
  re-check `auth.uid()` internally. What is wrong is that the layer `schema.sql`'s comments describe
  does not exist, so the next definer RPC written by copying those two lines may be reachable by
  anyone holding the publishable key. `search_users` is the closest call — it refuses an anon caller
  only because `u.id <> auth.uid()` is NULL, which is SQL null semantics rather than a check.
  **This touches the `search_users` entry in `ACCEPTED.md`**: that entry reasons about a *signed-in*
  caller, and what changed is that the caller need not be signed in.
- **F-058 was proven without pushing anything**: `npm run env --dry-run` prints
  `npm_config_dry_run=true`, so the wrapper can detect the exact invocation that applied a production
  migration by accident on 2026-08-03. Three lines.
- **F-060 is the consequence half of the `ACCEPTED.md` entry on retaining deleted comment text.** That
  entry's Scope line explicitly does not accept the missing retention policy, and two edges go past
  it: nothing prunes the table, and `deleted_comments.author_id references profiles (id)` with no
  `on delete` clause turns account deletion from "blocked by rows the user could clear themselves"
  into "blocked by rows no client role can touch" (probe
  `r4-deleted-comments-not-erasable-by-author`).
- **F-063 is not a regression of F-039.** F-039 named `loadComments` and `loadAdjacentPhotoIds`
  specifically; both are still fixed. `loadPhoto` is the sibling that fix didn't cover, surfaced by
  today's heavy edit of the file.
- **F-064 is `PLAUSIBLE`, not `CONFIRMED`**, and cannot be probed: it needs a former member, and no
  code path in the app produces one. It should be fixed alongside member removal (F-047), not before.
- Two new probe suites are kept as regression tests the next round inherits:
  `audit/probes/archive/core/2026-08-03-round4.mjs` (tombstone columns, the archive as a write target,
  over-length bounds, anon reachability of `delete_comment`) and
  `audit/probes/archive/core/2026-08-03-round4-anon-rpc.mjs` (the F-057 evidence — its detail column flips from
  `BODY RAN` to `PRIVILEGE` when F-057 is fixed).
- ~~Two baseline probes still skip for want of a second-user comment in dev~~ **Closed
  2026-08-03**: the seed now adds every other auth user as a member (a reseed used to silently
  evict the probe user), one owner-authored comment, and one invite row. Both probes now run and
  PASS — another user's comment cannot be rewritten (`update matched no rows`) and
  `delete_comment` refuses it (`No comment of yours to delete`) — upgrading the last comment-surface
  claims from `PLAUSIBLE` to `CONFIRMED`. Baseline suite: **36/36, zero skips**. Found on the way:
  the CLI never re-executes an *edited* seed file (silent "hash update" —
  `supabase_migrations.seed_files` must be cleared first; documented in `seed.sql` and `CLAUDE.md`).
  F-054's probe still waits on a seeded `notifications` row.

### Fixes applied after round 4 (2026-08-03, branch `audit-round4-mediums`)

The three MEDIUMs were fixed the same day, per an approved plan:

- **F-057** — `20260803181440_revoke_anon_rpc_execute.sql`: seven `revoke execute … from anon`
  lines, one per client-callable RPC. `schema.sql`'s pairs now read `from public, anon`, with the
  reference comment (at `set_experience_coordinates`) explaining why `from public` alone never
  excluded anon. Proven against dev: all seven probes in `2026-08-03-round4-anon-rpc.mjs` now
  report `PRIVILEGE — permission denied for function …`, and the suite was tightened into a true
  regression test — a refusal from the function's own body now classifies as `allow` (wrong layer),
  including for `search_users`, whose pre-fix accidental-NULL emptiness is no longer acceptable.
  The in-function `auth.uid()` guards all remain. Deliberately not done by altering default
  privileges: seven explicit revokes are auditable; rewiring schema-wide defaults risks
  Supabase-managed behaviour.
- **F-058** — `scripts/db-push.mjs` refuses (exit 1, before connecting) when
  `npm_config_dry_run=true` arrives without `--dry-run` in argv — the signature of npm having
  swallowed the flag. Verified all four paths: both dangerous forms refuse under PowerShell;
  `db:push:dry` and Git Bash's forwarded form still produce a genuine `"dryRun": true`.
- **F-059** — `check-schema-sync.mjs` gained a grant/revoke comparison: statements decompose into
  per-role atoms (`revoke update on media from anon, authenticated` is two), privileges keep their
  column lists, and grant/revoke supersede each other per (privilege, object, role) in replay
  order, mirroring the create/drop model. Revokes are first-class atoms, not deletions of tracked
  grants — most revokes strip privileges Supabase granted outside these files, and treating them
  as deletions would have made exactly the F-057 fix lines invisible. Deliberate-breakage check:
  removing one `from … anon` from `schema.sql` fails the run naming
  `grant revoke execute on delete_comment(uuid) :: anon`. The checker still compares the two repo
  files to each other, not to the live database — the probes remain the only evidence of that.

### Low fixes applied after round 4 (2026-08-03, branch `audit-round4-lows`)

Four of the five round-4 LOWs were fixed the same day, per an approved plan; **F-064 was explicitly
deferred** (user decision, following the report's own advice): no reachable consequence exists until
member removal (F-047) ships and no probe can verify the fix before then — it lands with that
feature, not before.

- **F-060** — both `deleted_comments` profile FKs now cascade
  (`20260803185117_deleted_comments_cascade_on_account_deletion.sql`), named on both sides so
  `db:check-sync` tracks them. The decided retention story: archived text lives until the author's
  account is deleted, then goes with it; **no time-based TTL, deliberately** — recorded in
  `ACCEPTED.md`, whose entry now marks the missing TTL as a choice rather than an omission.
- **F-061** — all four photo-detail write paths (caption save, comment post, comment edit, comment
  delete) route their errors through `describeWriteError`, so a future drift between an input's
  `maxlength` and its length constraint says "too long" instead of "try again".
- **F-062** — entering an inline edit focuses its input; opening either delete confirm focuses
  **Cancel**, deliberately not the destructive button. `afterNextRender` + injector, the shape
  `chat-tab.component.ts` already used. Verified in-browser via `document.activeElement` at all
  four sites (`INPUT[Photo caption]`, `INPUT[Edit comment]`, `BUTTON:Cancel` twice).
- **F-063** — `loadPhoto` distinguishes PGRST116 (genuinely no row → "Photo not found") from every
  other failure, including `createSignedUrl` errors, which now render "Couldn't load this photo —
  check your connection" via a new `photoLoadFailed` signal. The F-039/F-033 class is now closed at
  all three of the file's call sites.

### Regression pass, round 4

Delta scope — the `fixed` rows whose files appear in `03eb83b..HEAD`. All re-verified against current
source; `last verified` is refreshed to 2026-08-03 for each. **Nothing regressed.**

| ID | Re-verified how | Result |
|---|---|---|
| F-039 | read `photo-detail.component.ts:221,225,189` + the two render sites | holds |
| F-051 | read the two separate signals (`:94`, `:96`) and their per-navigation reset (`:116-119`) | holds |
| F-053 | read `experience-chat.store.ts:48` — `removeChannel`, not `unsubscribe` | holds |
| F-034 | read both new inputs' `maxlength`; DB side re-proven by probes `r4-media-caption-over-500-denied` / `r4-comment-body-over-1000-denied` | holds |
| F-030 | read `chat-tab.component.ts:56-70`; `chat-composer.spec.ts` now renders the component on every run | holds |

Not re-verified this round (files outside the diff): every other `fixed` row from rounds 1–3, and the
round-3 probe suites `2026-08-02-round3.mjs` / `2026-08-02-round3-members.mjs`.

---

## Round 5 — docs lane — `2026-08-03-docs.md`

First run of `trippy-docs-auditor`, and the first round after the nine-lane split (`88d3242`). Full
run at `90ae068`. Toolchain entirely green (lint, typecheck, 78 specs, production build,
`db:check-sync`, `npm audit --omit=dev`) and **77 probes passed, 0 failed, 1 skipped** across the
baseline plus all four archived suites — the skip is F-054's, still waiting on a seeded
`notifications` row. Both PowerShell traps were executed in a real PowerShell process rather than
reasoned about.

Rows from here carry an **Auditor** column; rounds 1–4 predate the split and were all
`trippy-auditor`.

| ID | Ref | Sev | Auditor | Finding | Where | Status | Last verified |
|---|---|---|---|---|---|---|---|
| F-068 | M1 | MEDIUM | docs | `CLAUDE.md` says `npm test` runs against dev; `ng test` has no `fileReplacements` and compiles the **production** environment | `CLAUDE.md:75` vs `angular.json:81-100` | fixed | 2026-08-05 |
| F-069 | M2 | MEDIUM | docs | `schema.sql` still asserts `db:check-sync` does not track grants — it has since F-059 | `supabase/schema.sql` (media/comments grant block), `CLAUDE.md` | fixed | 2026-08-05 |
| F-070 | M3 | MEDIUM | docs | `ACCEPTED.md`'s `expense_splits` entry: `Revisit when` came true, and its `Scope` line instructs all nine auditors to report "expenses cannot be built as designed" — built 2026-08-03 | `audit/ACCEPTED.md:158-170` | fixed | 2026-08-05 |
| F-071 | M4 | MEDIUM | docs | The probe harness documents `npm run audit:probe -- --file <path>`, which in PowerShell silently runs the baseline suite and reports it green | `scripts/audit-probe.mjs:25-27` | fixed | 2026-08-05 |
| F-072 | M5 | MEDIUM | docs | `CLAUDE.md` lists maps as deferred post-MVP; the map view is built, routed and in the bundle — and `trippy-feature-auditor` inherits the error. **Regressed 2026-08-05 (F-197):** only the `CLAUDE.md` half was ever corrected — `.claude/agents/trippy-feature-auditor.md` has not been edited since `88d3242`, so it still lists maps under "never report these as gaps". Round 5's own fix note claimed only `CLAUDE.md`; the overclaim was in this status, not in that prose. Re-reported at +1 severity as F-197 | `CLAUDE.md:18`, `.claude/agents/trippy-feature-auditor.md:42-44` | regressed | 2026-08-05 |
| F-073 | M6 | MEDIUM | docs | `seed.sql` promises "re-running replaces the seeded experience"; `db:seed` executed nothing, twice | `supabase/seed.sql:29-32` | fixed | 2026-08-05 |
| F-074 | M7 | MEDIUM | docs | `trippy-collab-auditor` is told `CLAUDE.md` records a second test account; it does not, and the lane is instructed to stop without two identities | `.claude/agents/trippy-collab-auditor.md:37-39` | fixed | 2026-08-05 |
| F-075 | L1 | LOW | docs | `ng version → 20.0.2` (actual 20.3.32); the CLI is also a devDependency, so `npm run` uses the local copy | `CLAUDE.md:51-52` | fixed | 2026-08-05 |
| F-076 | L2 | LOW | docs | Directory layout calls `supabase/` "draft schema", omitting `migrations/` and `seed.sql` — contradicts `CLAUDE.md:153` | `CLAUDE.md:37` | fixed | 2026-08-05 |
| F-077 | L3 | LOW | docs | "Common commands" omits `lint`, `typecheck`, `test:ci`, `db:seed`, `db:seed:dry` | `CLAUDE.md:42-47` | fixed | 2026-08-05 |
| F-078 | L4 | LOW | docs | "Verified working" is undated and describes the scaffold, while every other dated claim in the file carries its date | `CLAUDE.md:64-66` | fixed | 2026-08-05 |
| F-079 | L5 | LOW | docs | Ledger line references into `schema.sql` are stale — four sampled (F-048, F-049, F-057, F-065), four land on unrelated SQL | `audit/FINDINGS.md:118,119,236,244` | fixed | 2026-08-05 |
| F-080 | L6 | LOW | docs | The UX lane's screen inventory omits the welcome screen (`''`) and names a not-found route that only redirects | `.claude/agents/trippy-ux-auditor.md:65-66` | fixed | 2026-08-05 |
| F-081 | L7 | LOW | docs | `trippy-feature-auditor` cites an `ACCEPTED.md` entry for expense delete-and-re-add; no such entry exists | `.claude/agents/trippy-feature-auditor.md:90` | fixed | 2026-08-05 |
| F-082 | I1 | INFO | docs | `ACCEPTED.md`'s `is_experience_member`/`is_experience_admin` entry: its `Revisit when` fired when F-057 made the same change against dev, and these two were not included | `audit/ACCEPTED.md:116-127` | fixed | 2026-08-07 |

### Fixes applied after round 5 (2026-08-03, branch `docs-truth-fixes`)

Fourteen of fifteen fixed the same day; **F-082 stays open by design** — it is an `ACCEPTED.md`
entry whose revisit condition fired, and the entry is now amended to say why F-057 deliberately
excluded `is_experience_member`/`is_experience_admin` (they aren't client-callable, so F-057's probe
technique can't cover them). Acting on it is `trippy-auditor`'s call, not a docs fix.

- **F-068** — `angular.json`'s `test` target now declares the dev `fileReplacements`, so the
  documented claim is true rather than the doc being weakened to match. 78 specs still pass.
- **F-071** — the harness's usage block now documents the `node` form, and a stray-argument guard
  refuses the npm-mangled invocation with exit 1 instead of silently running the baseline. Both
  paths executed in PowerShell: the trap refuses, `node … --file` runs the right suite (7/7).
- **F-069 / F-072 / F-073 / F-075 / F-076 / F-077 / F-078** — corrected in `schema.sql`, `seed.sql`
  and `CLAUDE.md`. The applied migration carrying the same stale grant sentence was **left alone**,
  per the round-5 note.
- **F-070 / F-081 / F-082** — `ACCEPTED.md`: the `expense_splits` entry resolved and its false Scope
  instruction removed; a new entry records expense delete-and-re-add, which three reports had called
  deliberate while it was written down nowhere; the helper-function entry amended.
- **F-074 / F-080** — agent definitions corrected, and the second dev test account is now recorded
  in `CLAUDE.md` where the collab lane's pointer already pointed.
- **F-079** — fixed by convention, not by chasing numbers: the ledger's "How to use it" block now
  says SQL citations name the **object**, and the stale `schema.sql:NNN` refs were rewritten to
  policy/function names.

Notes on round 5:

- **F-068 is the one to fix**, and the doc is only half of it. `@angular/build:karma` accepts
  `fileReplacements` (confirmed in its own `schema.json`) and `angular.json`'s `test` target sets
  none, so `supabase.service.ts` resolves to the production URL and key. Nothing reaches production
  today only because every spec stubs its store — `grep -rn "SupabaseService" src --include=*.spec.ts`
  returns nothing. The right fix is to make the config match the document, not the reverse: the
  document describes the safer arrangement.
- **F-069, F-070 and F-073 are three of the docs lane's four reference cases recurring**, all within
  hours of the change that invalidated them. The pattern holds: each was a claim about behaviour that
  could have been executed. `trippy-auditor.md:101-102` already states the correct version of F-069,
  so the agent definition and `schema.sql` now contradict each other.
- **Do not fix F-069 by editing `20260803154250_media_caption_and_comment_edits.sql:12-14`**, which
  carries the same sentence. That migration has run; it is a record of what was true when it ran, and
  editing an applied migration is what `ACCEPTED.md` calls wrong outside its one scoped exception.
- **F-070 is the most dangerous shape on this ledger**: a stale entry in the one file every auditor
  reads before every run, whose `Scope` line is an *instruction* to report something false. It also
  contradicts this file's own note at lines 75-78, which records the correct resolution.
- **F-074 is a doc error and an undocumented load-bearing fact at once.** The second dev account
  exists but is recorded nowhere in the repo, so the collab lane cannot start from repo contents
  alone — and its own instructions tell it to stop rather than run single-client.
- **F-079's fix is a convention change, not a renumbering.** `schema.sql` is annotated continuously
  and its line numbers rot within a day; SQL rows should cite policy and function names instead.
- Verified working and **not** re-reported: the dry-run wrapper (`npm run db:push -- --dry-run`
  refused with exit 1 in PowerShell, no connection made), `db:push:dry` printing both documented
  markers, `db:check-sync` covering grants, all seven anon-RPC revokes, the `deleted_comments`
  archive being unreadable and un-writable, the column-grant pinning on `media`/`comments`, and every
  one of 48 backticked file paths across `CLAUDE.md`, `ACCEPTED.md` and the nine agent definitions —
  zero dead paths. The full claim table is in the report.
- Dev writes made during the run, disclosed per operating rule 2: `npm run db:seed` twice (wrote no
  rows; recorded a seed-hash update that cannot be reverted without clearing
  `supabase_migrations.seed_files`), and the probe suites' usual `deleted_comments` archive rows,
  removable by no client role.

### Regression pass, round 5 (docs lane)

The docs lane owns no prior rows. The three ledger rows closest to docs-truth were re-verified
anyway; `last verified` for these is refreshed to 2026-08-03. **Nothing regressed.**

| ID | Re-verified how | Result |
|---|---|---|
| F-035 | ran `npm run db:check-sync` | holds — green, and now covering grants |
| F-058 | ran `npm run db:push -- --dry-run` in a real PowerShell process | holds — refused, exit 1, before connecting |
| F-059 | ran `db:check-sync`; read `check-schema-sync.mjs:65,74-100` | holds — only the *comment about it* went stale (F-069) |

---

## Round 6 — ux lane — `2026-08-03-ux.md`

First run of `trippy-ux-auditor`. Full run at `abb39a2`. The instrument for this lane is a real
browser, not the npm toolchain (which other lanes own and which was not re-run): every screen in
`app.routes.ts` walked at a **390 × 844** and a **1280 × 900 / 1280 × 720** layout viewport, in
light, dark and trippy, with every number below measured in-page (`getBoundingClientRect()`,
`scrollWidth`, `scrollHeight`, computed colors, WCAG ratios). `resize_window` was inert in this
environment, so sizing went through a same-origin iframe harness — media queries, `vh`, fixed
containing blocks and `innerWidth` all resolve against the iframe's own viewport, so Tailwind
breakpoints behave as they would at those window sizes.

| ID | Ref | Sev | Auditor | Finding | Where | Status | Last verified |
|---|---|---|---|---|---|---|---|
| F-083 | H1 | HIGH | ux | At 1280×720 the experience shell leaves `<main>` **64 px** tall under a 548 px cover; cover height is measured once and never recomputed on resize | `src/app/experiences/experience-detail.component.html:15,18`, `experience-detail.component.ts:96-99,142-151` | fixed | 2026-08-07 |
| F-084 | H2 | HIGH | ux | The delete-experience dialog opens with focus on **"Permanently delete"** — Enter destroys the trip; contradicts F-062's deliberate focus-Cancel choice | `src/app/shared/modal.directive.ts:64-65`, `experience-detail.component.html:414-445` | fixed | 2026-08-07 |
| F-085 | H3 | HIGH | ux | Systematic touch-target failure: tab bar 63×**28**, itinerary "+" **20×20**, ideas delete **16×16**, split checkboxes **13×13**, back chevrons 20×20 | tab bar `experience-detail.component.html:94-164`; +9 sites | fixed | 2026-08-07 |
| F-086 | M1 | MEDIUM | ux | Every experience renders an unrelated `picsum.photos` stock photo as its cover — `cover_photo_url` is never written by anything | `src/app/dashboard/experience.service.ts:80` | open | 2026-08-07 |
| F-087 | M2 | MEDIUM | ux | Measured contrast failures on content: balance headline 3.77, muted token 2.31–2.54 (light) / 3.56–4.16 (dark), **7 of 8** member avatar colors 2.15–4.23 | `experience.ts:7-16`, the `text-gray-400 dark:text-gray-500` token, `expenses-tab.component.html` | fixed | 2026-08-07 |
| F-088 | M3 | MEDIUM | ux | The zero-experience dashboard — a new user's first screen — has no empty state: four dashed outlines and no sentence of copy | `src/app/dashboard/dashboard.component.html:88-140` | fixed | 2026-08-07 |
| F-089 | M4 | MEDIUM | ux | Dark/trippy cold load flashes white (`html`/`body` have no background) and `color-scheme` is never set, so native date/checkbox chrome stays light | `src/index.html:11-26`, `src/styles.css` | fixed | 2026-08-07 |
| F-090 | M5 | MEDIUM | ux | trippy's `hue-rotate` on `.bg-indigo-600` rotates the expenses balance dot (a semantic color its own contract calls off-limits) and makes Download redder than Delete | `src/styles.css` (trippy layer) vs `experience-detail.component.html` (tab-bar dot) | fixed | 2026-08-07 |
| F-091 | M6 | MEDIUM | ux | A caption may be 500 chars and is rendered as ~44 truncated, with no expand and no other surface that shows it | `src/app/experiences/photo-detail.component.html:31,57` | fixed | 2026-08-07 |
| F-092 | M7 | MEDIUM | ux | A wrapped (2–3 line) experience name climbs out of the hero's gradient scrim — white on near-white on a light cover | `src/app/experiences/experience-detail.component.html:22,50-53` | fixed | 2026-08-07 |
| F-093 | M8 | MEDIUM | ux | On Chat the member row and **Invite** arrive collapsed and only re-expand at `scrollTop <= 0` — 3 244 px of scrolling on the seed fixture | `experience-detail.component.ts:205-233` | open | 2026-08-07 |
| F-094 | M9 | MEDIUM | ux | The welcome screen and the delete dialog both advertise **documents** (cut 2026-08-02, table dropped); welcome's two CTAs call byte-identical methods | `welcome.component.html:15,20-31`, `welcome.component.ts:12-18`, `experience-detail.component.html:422-425` | fixed | 2026-08-07 |
| F-095 | L1 | LOW | ux | Three empty dashed "Coming soon" placeholder circles ship on the dashboard; the tooltip explaining them is hover-only | `src/app/dashboard/dashboard.component.html:70-77` | fixed | 2026-08-07 |
| F-096 | L2 | LOW | ux | `-space-x-2` clips member initials to one letter; the dashboard drops members past the 4th with no `+N` chip while the detail row has one | `dashboard.component.html:127-133`, `experience-detail.component.html:65-77`, `calendar.component.html:41` | fixed | 2026-08-07 |
| F-097 | L3 | LOW | ux | `<h1>` at five sizes (`text-5xl`…`text-sm`); photo detail's title is 14 px, smaller than its body text; two competing section-heading systems; calendar styles an experience name unlike its siblings | every page component; `photo-detail.component.html:31`, `calendar.component.html:36` | open | 2026-08-07 |
| F-098 | L4 | LOW | ux | Title Case vs sentence case unenforced; "Required." beside "Give your experience a name."; "No users found."; one `'Sending...'` against 20 `…` | `new-experience.component.html:26,52`, `login.component.html:42`, friends search copy, various | fixed | 2026-08-07 |
| F-099 | L5 | LOW | ux | The profile avatar's change-photo affordance is `opacity-0 group-hover:opacity-100` — invisible on the primary device | `src/app/profile/profile.component.html:26-28` | fixed | 2026-08-07 |
| F-100 | L6 | LOW | ux | The Settle up card claims "Everyone's settled up" with **zero** expenses, above a line saying there are none | `src/app/experiences/tabs/expenses-tab.component.html` (settle-up card) | fixed | 2026-08-07 |
| F-101 | L7 | LOW | ux | "Revoke this link" is irreversible, 85×16 px, and has no confirmation — every other destructive action in the app does | `experience-detail.component.html:393-399` | fixed | 2026-08-07 |
| F-102 | L8 | LOW | ux | Chat has no date separators and no same-author grouping (41 identical rows); `items-end` pairs the avatar with the timestamp, reading as the next message's | `chat-tab.component.html:5-22` | fixed | 2026-08-07 |
| F-103 | L9 | LOW | ux | The dashboard search is `hidden sm:block` — F-024's fix is absent on phones, the device that needs it | `dashboard.component.html:23` | fixed | 2026-08-07 |
| F-104 | L10 | LOW | ux | Loading is one line of text, not a skeleton; the dashboard reflows **844 → 1714 px**, and the create tile is hidden during the load | `experience-load-state.component.html:1-2` | fixed | 2026-08-07 |
| F-105 | L11 | LOW | ux | Welcome/login/join are `max-w-sm` with no `sm:`/`lg:` variant; the welcome primary button alone has no `hover:`/`transition` and a different radius | `welcome.component.html`, `login.component.html`, `join.component.html` | fixed | 2026-08-07 |
| F-106 | L12 | LOW | ux | Four dead-end states, four treatments; the invalid-invite screen has no chrome at all and the magic-link "sent" state is one grey line with no resend | `join.component.html:1-12`, `experience-load-state.component.html:3-20`, `experience-detail.component.html:1-13`, `login.component.html:11-14` | open | 2026-08-07 |
| F-107 | I1 | INFO | ux | "Calendar" renders a grouped list, not a calendar; "Map" silently shows only completed trips | `calendar.component.html`, `map.component.html:15` | open | 2026-08-07 |
| F-108 | I2 | INFO | ux | Photo detail gives the photo 31 % of a phone viewport, shows no uploader or date, and makes **Download** the primary action beside Delete | `photo-detail.component.html` (image block, action row) | open | 2026-08-07 |
| F-109 | I3 | INFO | ux | The JS scroll-jacked header is the app's largest motion effect and no media query can reach it — `prefers-reduced-motion` is unhandled there | `experience-detail.component.ts:219-241` | fixed | 2026-08-07 |
| F-110 | I4 | INFO | ux | The Timeline is a flat photo grid with no day grouping, dates or captions, despite being the "chronological timeline" | `timeline-tab.component.html:6` | fixed | 2026-08-07 |

### Fixes applied after round 6 (2026-08-03, branch `ux-round6-highs`)

The three HIGHs, fixed the same day. Every number below is a live
`getBoundingClientRect()` in a same-origin iframe harness at a fixed size — the technique the audit
itself had to adopt because `resize_window` is inert in this environment.

- **F-083** — the cover is clamped to 32 vh (`COVER_MAX_VIEWPORT_FRACTION`) and the header
  re-measures on `resize`, with the listener torn down in the existing `ngOnDestroy`. Measured, at
  the Itinerary tab: **1280×720 cover 548→230, `<main>` 64→368**; 1280×900 cover 548→288, `<main>`
  229→490; 390×844 unchanged at 219 (the 16/9 ratio governs below the clamp). A resize from 390 to
  1280 without reloading now re-measures 219→230 instead of staying pinned.
  - The auditor's fix sketch said 32 vh would *raise* the phone case to ~270 px. It can't —
    the clamp is a `min()`, so it only ever lowers. The phone cover is unchanged.
  - Re-measuring needed more than re-reading the rect: `[style.height.px]` pins the element, so
    `getBoundingClientRect().height` just reads back the value we set. `naturalHeightOf()` derives
    it from the current width and the `aspect-ratio` the stylesheet actually applied, so the ratio
    isn't duplicated in TypeScript. The first attempt at this fix silently didn't work, and only
    the measurement caught it.
- **F-084** — `ModalDirective` now honours `[data-modal-initial-focus]` before falling back to the
  first focusable. Verified by reading `document.activeElement` after opening the dialog: **Cancel**.
  All seven `appModal` sites were audited; **two** lead with a destructive control and were changed
  — delete-experience, and the scheduling-conflict dialog whose first button removes events the user
  is already going to. The other five open on a Close button or a text input, which is correct for a
  form dialog, and were deliberately left alone.
- **F-085** — padding grown, never icons, so nothing moved. Measured at 390 px: tab pills
  63×**44** in a 52 px track, itinerary "+" **44×44**, member-filter chips 73×**44**, all five back
  chevrons **44×44**, expenses split rows 288×**44**. `py-2.5` reached only 36 px on a 16 px icon;
  `py-3.5` was needed. The native checkbox itself stays 20×20 by design — the 288×44 `<label>` is
  the target and toggles it.

- **F-090** (added in the same branch) — `trippy-hue` is **deleted**, not patched. A CSS `filter`
  applies to the whole subtree, and `.bg-indigo-600` is every primary button *and* the active tab
  pill containing the expenses balance dot, so no per-child opt-out is trustworthy — the next
  semantic child added anywhere inside a primary button would inherit it silently. The gradient's
  own stops already run violet → pink → orange, so `trippy-drift` alone keeps the motion. The
  theme's contract at the top of the layer now states the rule as **no CSS filter anywhere in this
  layer**, and names the balance dot among the off-limits colors.
  - Verified under the exact condition it was measured in — a positive balance, so the dot is
    emerald and labelled "Money owed to you" — sampled four times across ~7 s in the trippy theme:
    `filter: none` on both pill and dot every time, `dotBg` constant at `rgb(16, 185, 129)`.
    `animationName` on the pill is still `trippy-drift`.
  - **Not observed: the motion itself.** The verifying tab reported
    `document.visibilityState === "hidden"`, and Chrome freezes animation timelines in a hidden tab
    (`getAnimations()[0].currentTime` stayed at 0 across 1.5 s while `playState` read `running`).
    The animation is correctly declared and attached; that it visibly moves is unverified here.

Still `open` from this round: the remaining MEDIUM/LOW/INFO rows, notably F-086 (nothing writes
`cover_photo_url`, so every experience shows a random stock photo).

Notes on round 6:

- **F-083 is the one to fix**, and it is a clamp on one computed value plus a `resize` listener.
  Measured on fresh loads: cover 548.6 px at 1280 regardless of window height, leaving `<main>` at
  229 px on a 900 px viewport and **64 px** on a 720 px one, holding 1 087 px of itinerary. The same
  code path also never re-measures, so a 390→1280 resize (or a phone rotation) leaves the cover
  pinned at its old 219 px.
- **F-084 and F-062 are the same question answered two ways.** F-062 deliberately focused **Cancel**
  on the photo- and comment-delete confirms; `modal.directive.ts` still focuses "the first control",
  and in the *experience* delete dialog that's "Permanently delete". Filed as new rather than
  `regressed` — F-062's four sites all still hold, verified live via `document.activeElement`.
- **F-086 is the trust finding**, not a layout one. `grep -rn "cover_photo_url"` returns four hits
  and none of them writes. So the `picsum.photos` fallback is the behaviour for 100 % of
  experiences, and the seed trip to Kyoto is illustrated by a photograph of a pug — as a card, as a
  calendar thumbnail, and as a 548 px hero.
- **F-090 is the first thing found inside the trippy theme's own stated contract.** `styles.css`
  declares member identity colors and the rose destructive reds off-limits; the expenses balance dot
  is the same category of semantic color and it is a *child* of `.bg-indigo-600`, so the
  `trippy-hue` filter rotates it. Sampled live: `filter: hue-rotate(307°/334°/4°)` over an
  `aria-label="Money owed to you"` dot whose declared `background-color` is `emerald-500`. The rest
  of the theme's contract holds — no filter on `<img>` or `<html>`, member colors untouched, and
  every keyframe correctly inside `prefers-reduced-motion: no-preference`.
- **Two suspected findings were dropped because execution disagreed with reading**, and are recorded
  in the report's "Checked and not reported" section so a later round doesn't re-derive them: the
  dark-mode focus ring computes to 1.08:1 but Chrome draws `auto` as a dual-tone pair and is clearly
  visible (screenshot), and the comment composer *does* clear after a successful post (re-tested
  cleanly). This lane's screenshots also lag DOM changes by a frame or two; where they disagreed,
  the measurement won.
- **Zero horizontal overflow** on all thirteen routes at 390 px, including with an 8-member avatar
  row, a 64-character name and a 923-character comment. **Zero unpaired `focus:outline-none`.**
  Both stated positively rather than filed.
- Dev writes made during the run, disclosed per operating rule 2: one expense created and deleted,
  one photo uploaded and deleted (with a caption and three comments, removed with it), and the dev
  auth token temporarily removed from `localStorage` and restored to reach the signed-out screens.
  **Not cleanable:** one `deleted_comments` archive row from exercising the tombstone, which no
  client role can read or remove by design. Also noted for the user: the persisted theme preference
  is `trippy`, not `system` — this run only toggled classes on a throwaway iframe and did not change
  it.

### Regression pass, round 6 (ux lane)

The ux lane owns no prior rows. The six `fixed` rows closest to its surface were re-verified anyway;
`last verified` for these is refreshed to 2026-08-03. **Nothing regressed.**

| ID | Re-verified how | Result |
|---|---|---|
| F-018 | Opened the delete and invite modals — `role="dialog"`, `aria-modal`, Escape dismissed both | holds (the *choice* of initial focus is new — F-084) |
| F-024 | Search input present and bound at ≥`sm`, with a "No experiences match …" branch | holds in code; F-103 covers its absence below `sm` |
| F-033 | Forced `_loadFailed` via the `ng` dev global — "Couldn't load your experiences" + "Try again", not an empty state | holds |
| F-040 | Timeline renders `Loading photos…` rather than a blank page | holds |
| F-042 | Invite modal reads "Expires Aug 10, 12:19 PM" — a real timestamp, not a hardcoded seven days | holds |
| F-062 | `document.activeElement` at all four sites: caption input, edit-comment input, **Cancel** on both delete confirms | holds |

---

## Round 7 — collab lane — `2026-08-03-collab.md`

First run of `trippy-collab-auditor`. Full run at `137febd`, with **two live clients**: client A a
Chrome tab signed in as the seed owner (`6f232ea7…`), client B a node supabase-js client signed in as
`audit@trippy.local` (`d353db3f…`) through `scripts/audit-probe.mjs`. Both members of `[seed] Kyoto
Autumn 2026`. Every race was scheduled against a shared wall clock — both clients busy-wait to the
same epoch-ms instant — so "simultaneous" in the report means fired within the same millisecond, and
the observed offsets are quoted. Twelve probe suites in `audit/probes/2026-08-03-collab-*.mjs`; the
36-probe baseline suite was green afterwards. **Every row below is CONFIRMED by execution**; the lane
files nothing it did not run.

The database layer came out clean: `mark_split_paid` under 4-way concurrency,
`join_experience_by_token` under 6-way concurrency, concurrent `create_expense`, concurrent votes, and
every stale action the UI still offered — all correct. Every finding here is client-side, and six of
the seven share one root: **nothing but a full page load ever re-reads anything.** Tab navigation
inside an experience issues zero network requests (measured).

| ID | Ref | Sev | Auditor | Finding | Where | Status | Last verified |
|---|---|---|---|---|---|---|---|
| F-111 | H1 | HIGH | collab | A realtime reconnect never backfills: a chat message posted during a drop is invisible in that tab forever, channel `joined`, `chatError` null | `src/app/experiences/experience-chat.store.ts:32-42,169` | fixed | 2026-08-03 |
| F-112 | H2 | HIGH | collab | Accepting an itinerary invite whose item was just deleted silently "succeeds" — PostgREST returns `200 []` for the zero-row UPDATE and the client shows the user attending a nonexistent event | `src/app/experiences/itinerary.store.ts:361-380` | fixed | 2026-08-03 |
| F-113 | H3 | HIGH | collab | Balances (and itinerary/ideas/timeline) are read once per page load and never again — not even on tab navigation; A read "You owe $40.00" against a truth of "+$10.00 owed to A", and a 38-minute-old tab read "Everyone's settled up" against three live expenses | `src/app/experiences/expenses.store.ts:70-74` + the three sibling stores, `experience-detail.component.ts:71-79` | fixed | 2026-08-04 |
| F-114 | M1 | MEDIUM | collab | Chat delivers a live "X added to the itinerary" announcement for an item the itinerary store will never load; clicking it navigates and renders no modal and no message | `supabase/schema.sql` (`notify_chat_of_new_itinerary_item`), `tabs/chat-tab.component.ts:92-103`, `experience-detail.component.html:172` | fixed | 2026-08-07 |
| F-115 | M2 | MEDIUM | collab | A deleted photo or deleted experience leaves a fully-rendered ghost page — "You owe $4.00" for an experience that no longer exists — whose every action fails with transient-sounding "Try again" copy | `src/app/experiences/photo-detail.component.ts`, `experience-detail.component.*` | fixed | 2026-08-07 |
| F-116 | M3 | MEDIUM | collab | "Mark paid" has no in-flight guard or `[disabled]`; a double-click renders `Couldn't mark that as paid. Try again.` beside the row it just settled | `tabs/expenses-tab.component.html:161-166`, `expenses.store.ts:263-273` | fixed | 2026-08-05 |
| F-117 | L1 | LOW | collab | The realtime INSERT handler appends without re-sorting while the fetch sorts by `created_at`, so live order and reloaded order disagree when two messages commit out of timestamp order (observed at 5 ms apart) | `src/app/experiences/experience-chat.store.ts:125-140` vs `:94` | fixed | 2026-08-07 |

### Fixes applied after round 7 (2026-08-03, branch `collab-round7-fixes`)

The three HIGHs and F-064, all verified by re-running the sequence that produced the finding.

- **F-064 — and the deferral rationale was wrong.** Earlier the same day this was deferred to
  "whenever member removal ships", on the stated grounds that *no code path in the app produces a
  former member*. `admins can remove non-owners` has no UI but is a live policy, so an owner can
  remove someone from a console — which the collab lane then did.
  `20260803234212_require_membership_for_content_writes.sql` adds `is_experience_member(...)` to
  both UPDATE policies, the media DELETE policy, and `delete_comment`'s lookup. Verified
  cross-client (`audit/probes/archive/collab/2026-08-03-collab-15-f064-membership.mjs`, three steps): with B's
  membership row deleted by the owner, `stillMember=false · rpc=REFUSED (No comment of yours to
  delete)`; membership restored, `survivedTheAttack=true · memberCanStillDelete=true`. Baseline
  36/36 throughout, so a current member's write paths are untouched.
  - Two of the four were already unreachable through PostgREST — a filtered UPDATE is scoped by the
    SELECT policy, which does check membership — and were fixed anyway. Relying on the shape of
    someone else's query planner is not a boundary. `delete_comment` was the live one precisely
    *because* a definer RPC never passes through the SELECT policy.
  - The lesson for this ledger: "unreachable" was an inference about the UI, and the policy surface
    is wider than the UI. It deserved a probe, not a rationale.
- **F-111** — `subscribeToChatMessages` now re-fetches on every `SUBSCRIBED`, not just the first.
  Re-ran the audit's sequence: 63 messages rendered, socket dropped, B inserted during the gap
  (absent, as before), reconnected → **64 with the gap message present, no page load**.
- **F-112** — `finalizeAcceptInvite` reads the row back and treats zero rows as failure. Re-ran the
  race (item created and invite issued by B, item deleted while A held the modal open, A clicked
  Accept): the error renders, `hasJoined` stays **false**, and "Leave event" never appears.
  `deleteAttendeeRow` keeps its blind spot deliberately, with a comment saying why.
- **F-113** — the four experience stores gained a `refresh()` behind a shared `RefreshGate`
  (`refresh-gate.ts`, 6 specs). Tab components call it on construction; the shell calls it for all
  four on `visibilitychange`, which is the case tab-switching never reaches. Measured with a
  patched `window.fetch`: tab navigation now issues `expenses` / `itinerary_items` requests where
  it previously issued **zero**, and three `refresh()` calls in a burst collapse to one request.
  Chat is excluded on purpose — it has realtime, and F-111 gives it a backfill.
  - Deliberately *not* adding these tables to `supabase_realtime`: that needs a per-table "does RLS
    actually scope this?" check and adds connection load the scale lane hasn't sized.

Notes on round 7:

- **F-111 is the one to fix**, and it is a four-line change: call `loadChatMessages()` from the
  `subscribe()` status callback on `SUBSCRIBED`. `loadChatMessages` already merges by id, so it is a
  no-op on the first join and the backfill on every later one. It is the same defect class as
  **F-008** on the path F-008's fix never covered — F-008 itself was re-verified and **holds**.
- **F-112 is the PostgREST zero-row trap** that `AUDITOR-CONVENTIONS.md:109-111` warns probes about,
  shipped in production client code. Note the contrast proved in the same run: **Join** on the same
  dead item is correctly refused with `403`, because it is an INSERT and RLS has something to reject.
  Only the accept path is blind.
- **F-064 is real, reachable, and narrower than recorded.** Executed rather than reasoned about:
  A (owner ⇒ `is_experience_admin`) deleted B's `experience_members` row from a devtools console —
  `create policy "admins can remove non-owners"` exists with no UI behind it — and then B called
  `delete_comment`, which **succeeded**: `deleted_at 2026-08-03T23:11:52.592942+00:00`, `deleted_by
  d353db3f…`, body cleared and archived, at a moment B was not a member. The *other* half of F-064 is
  **not** exploitable: `UPDATE comments.body` and `UPDATE media.caption` both returned `204` and did
  not apply, because PostgREST's filtered UPDATE is scoped by the SELECT policy, which does check
  membership. So the row's "unreachable only because member removal doesn't exist" is false at the
  API layer, and its two UPDATE policies are protected by something other than themselves. Filed as a
  **handoff to `trippy-auditor`** rather than a new ID, per the no-duplicates rule.
- **F-066 is understated at INFO.** With A's photo page open, B edited one comment and tombstoned
  another; 15 s later and indefinitely A was still shown the pre-edit text *and the full body of a
  comment its author had deleted*. A retraction that does not take effect for anyone already reading
  is more than "an edit is invisible".
- **Nothing in the client reads the `notifications` table.** `notify_members_of_experience_deletion`
  wrote a correct row for both members when an experience was deleted and no code path renders it —
  the one mechanism that would soften F-115. Handed to `trippy-feature-auditor` (relates to F-045).
- **Clean races worth recording as clean**, because a future change could break any of them: four
  simultaneous `mark_split_paid` (one winner, three `No unsettled share to mark paid`); six
  simultaneous `join_experience_by_token` on one token (exactly one membership row); delete-expense
  racing mark-paid (no orphan); concurrent `create_expense` from both members (both persisted,
  balances converge); four concurrent votes (one row, three unique-violations); two tabs of the same
  user (one channel each, one render each); a token refresh with an open channel (delivery survived);
  and realtime delivery to a tab reporting `visibilityState: "hidden"` — which was every realtime
  observation in this run.
- **`ExperienceChatStore` is constructed lazily.** Nothing on the experience shell injects it, so a
  member who never opens the Chat tab holds no realtime channel at all — observed in a 38-minute-old
  tab (`realtime.channels === []`, `connectionState "closed"`). Its provider-placement comment is
  only true after the tab has been opened once. Handed to `trippy-code-auditor`.
- Dev writes disclosed per operating rule 2. Everything with a delete path was cleaned up (expenses 0,
  ideas back to the 3 seed rows, itinerary back to 5, `media` 0, `comments` back to 1, both scratch
  experiences deleted, roster restored). Not removable: **18 `[collab]` chat messages** in the Kyoto
  seed experience (`chat_messages` has no delete policy; two of them are author-less system messages
  for itinerary items that no longer exist, so they render as tombstoned "Event removed" links),
  **2 `deleted_comments` archive rows**, and **B's `experience_members` row is new** — `joined_at`
  moved from `19:15:54.011498+00` to `23:16:14.797686+00` and its `id` changed, because B was removed
  and re-joined three times during Pass 3. Role and experience unchanged.

### Regression pass, round 7 (collab lane)

First run; the lane owns no prior rows. The three rows on its surface were re-verified. **Nothing
regressed.**

| ID | Re-verified how | Result |
|---|---|---|
| F-008 | read `experience-chat.store.ts:32-42` and `:89-95` — subscribe still precedes fetch, merge still by id | holds; F-111 is the reconnect path, which that fix never covered |
| F-064 | executed both halves against a genuinely removed member (see notes) | still open, **and reachable**; `last verified` 2026-08-03 |
| F-066 | executed: B edited and tombstoned comments with A's page open | still open; INFO understates it |

---

## Round 8 — auth lane — `2026-08-03-auth.md`

First run of `trippy-auth-auditor`. Full run at `39ed5a2`. The instruments for this lane were a live
browser against **dev** (two tabs, the signed-in dev account), a new 7-probe suite
(`audit/probes/suites/auth.mjs`), and read-only `GET /auth/v1/verify` calls with a deliberately
invalid token — the technique that makes GoTrue's redirect allow-list decision *observable* from
outside the dashboard, since the landing URL is the answer. `npm run typecheck` and 98 specs pass;
the 36-probe baseline was green afterwards.

**No magic-link round trip was completed** — that needs an inbox this lane has no access to. Every
login-form submission was intercepted at `window.fetch` and answered locally, so **no sign-in email
was sent**. Each row below says which side of that boundary its evidence comes from.

| ID | Ref | Sev | Auditor | Finding | Where | Status | Last verified |
|---|---|---|---|---|---|---|---|
| F-118 | C1 | CRITICAL | auth | Production's Site URL is `http://localhost:3000` (the Supabase default), and GoTrue admits **any path** on the Site URL's origin regardless of the allow-list — so a production magic link delivers its token to whatever the user runs on their own port 3000 | Supabase dashboard, project `mbbgexgpxcljjukjkgav` → URL Configuration; consumed by `src/app/core/auth.service.ts:163-169` | fixed | 2026-08-04 |
| F-119 | H1 | HIGH | auth | An expired link poisons every later link: `state.url` carries the error fragment into `returnUrl`, `safeReturnUrl` preserves the hash, GoTrue merges its callback params into it, and `auth-js` refuses any fragment containing `error_description` before reading `access_token` | `src/app/auth/auth.guard.ts:28`, `src/app/auth/return-url.ts:50`, `src/app/core/auth.service.ts:164` | fixed | 2026-08-03 |
| F-120 | H2 | HIGH | auth | A failed magic link landing on `/` — the Site-URL fallback, and today the only landing production can produce — renders the marketing welcome screen with no error; `authErrorFromUrl()` is only ever called from `authGuard` | `src/app/auth/auth.guard.ts:10-14,26` vs `src/app/app.routes.ts:13,19` | fixed | 2026-08-03 |
| F-121 | H3 | HIGH | auth | Nothing reacts to session loss: after `SIGNED_OUT` (which supabase-js broadcasts to every other tab on any sign-out) a tab keeps rendering 40 chat messages and an enabled composer, and `/profile` keeps the user's email on screen; only a *top-level* navigation bounces, because `authGuard` sits on the parent route | `src/app/core/auth.service.ts:48-51`, `src/app/app.routes.ts:55` | fixed | 2026-08-03 |
| F-122 | M1 | MEDIUM | auth | An expired session renders "Couldn't save your profile. Try again." — no call site checks 401 or `PGRST301`, so permanent failure reads as transient | `src/app/core/supabase-error.ts:46-54` + every store's fallback string | fixed | 2026-08-03 |
| F-123 | M2 | MEDIUM | auth | `signOut()` is called with no options, and `auth-js` defaults to `{ scope: 'global' }` — signing out on one device revokes every other device, each of which then needs a fresh magic link through a rate-limited shared sender | `src/app/core/auth.service.ts:176-178` | fixed | 2026-08-07 |
| F-124 | M3 | MEDIUM | auth | `display_name` defaults to the raw email (`handle_new_user`) and no name is ever collected, so `search_users`' "never returns the email" property and `ACCEPTED.md`'s "display-facing columns" reasoning are both defeated; Friends renders the full string | `supabase/schema.sql` (`handle_new_user`), `src/app/friends/friends.component.html:58,97,128,156` | open | 2026-08-03 |
| F-125 | M4 | MEDIUM | auth | `CLAUDE.md`'s redirect-config section is wrong in both directions — deep links **do** work on dev, the allow-list is not what admits them, and production sign-in is broken *now* rather than "when a host is chosen"; no Site URL is recorded for either project | `CLAUDE.md` ("Supabase auth configuration (dashboard-only)") | fixed | 2026-08-03 |
| F-126 | L1 | LOW | auth | The profile is re-read on every auth event with no filter or in-flight guard: **3** `profiles` selects on a cold load, **2** per `TOKEN_REFRESHED`, per tab — and a refresh landing after `updateProfile()` can overwrite the saved row | `src/app/core/auth.service.ts:42-52` | fixed | 2026-08-07 |
| F-127 | L2 | LOW | auth | Sign-out clears only Supabase's own storage key: `trippy-theme` and the itinerary filters survive on a shared device, and a **production** session token from before the dev/prod split still sits in the dev origin's `localStorage` with nothing that will ever remove it | `src/app/core/auth.service.ts:176-178`, `src/app/profile/profile.component.ts:99-103` | fixed | 2026-08-03 |
| F-128 | L3 | LOW | auth | `normalize_search_email` has no counterpart on the sign-in side — `a.u.d.i.t@x` and `audit@x` are one row to the search and two accounts to GoTrue — and `search_users` resolves the collision with `limit 1` and no `order by` | `supabase/schema.sql` (`normalize_search_email`, `search_users`) | open | 2026-08-03 |
| F-129 | I1 | INFO | auth | The "email is the account" dead ends, in one row: `create_user:true` means a typo silently creates an orphan account with a `profiles` row, there is no email-change flow, and there is no account-deletion flow | `src/app/auth/login.component.ts`, `src/app/profile/profile.component.ts:28` | open | 2026-08-03 |

Notes on round 8:

- **F-118 is the one to fix**, and it is a dashboard setting rather than a commit. It was found by
  measuring rather than reading: `GET /auth/v1/verify?token=<bogus>&type=magiclink&redirect_to=<x>`
  redirects to `<x>` when the allow-list accepts it and to the **Site URL** when it doesn't, so the
  landing URL names the Site URL. Production's is `http://localhost:3000`. Dev's is
  `http://localhost:4200`, which is right. On both projects a *deep path* on the Site URL's origin
  was accepted while the same host on another port (`:9999`) and the same origin on another scheme
  (`https://`) were rejected — so the rule is **exact scheme+host+port grants every path**, and the
  Redirect URLs list only governs other origins.
- **This retires the ledger's own "deliberately not re-litigated" note** at the bottom of round 7,
  which said the allow-lists have "no `/**` path wildcard and no production origin" and treated the
  consequence as understood. The first half is true and the *consequence drawn from it was wrong*:
  deep links work anyway. The note is replaced below.
- **F-119 is the highest-value client fix**, and it is one line plus a spec change: `safeReturnUrl`
  should stop preserving `resolved.hash`, because that value becomes `emailRedirectTo` and the
  fragment is the callback's own channel. `return-url.spec.ts:53-56` currently asserts the buggy
  behaviour ("preserves query strings and fragments").
- **F-121's evidence is a broadcast this lane sent by hand**, and it is byte-identical to the real
  one: `_removeSession()` ends with `_notifyAllSubscribers('SIGNED_OUT', null)`, which posts
  `{ event, session }` to the `BroadcastChannel` named after the storage key
  (`GoTrueClient.js:4322-4324`, `:4403`). Sending it directly avoided destroying the user's dev
  session, which a real sign-out would have done irreversibly without inbox access.
- **F-124 is the consequence half of the `profiles` entry in `ACCEPTED.md`**, raised per that file's
  Scope rule rather than as a re-report. The entry accepts world-readable *display-facing* columns;
  what it did not anticipate is that `display_name` **is** the email for every account that never
  edited it. Measured on dev: 1 of 2 rows in the whole table is a bare address.
- **One suspected finding was dropped because execution disagreed with reading.**
  `AuthService.loadProfile` ignores `error` and does `_profile.set(data)`, which reads like a
  transient failure would blank the profile. Forced to 503 across a full refresh cycle, the rendered
  profile kept its previous value both times. Recorded in the report's "Checked and not reported"
  section so a later round doesn't re-derive it.
- **Stated positively rather than filed**: `safeReturnUrl` is applied at both call sites and again
  inside `signInWithMagicLink`, so a future caller passing an unchecked path is still safe; the nine
  hostile-shape specs pass; case-insensitive identity is clean on both sides; the avatar path
  `<user_id>/avatar` is device-independent and correctly scoped by all three storage policies;
  `onAuthStateChange` is subscribed exactly once on a root singleton; the back button after sign-out
  correctly re-runs the guards; and inside an experience the app renders **initials only**, never a
  full name.
- Dev writes disclosed per operating rule 2: the audit user's sessions were revoked once, by the
  probe that is F-123's evidence (not cleanable, not harmful — the account has a password, and the
  baseline suite passed 36/36 afterwards). The dev auth token was temporarily removed from
  `localStorage` to reach the signed-out screens and restored; `localStorage` ends the run with the
  same five keys. **No rows were created or deleted in either project, and no email was sent.**
  Two read-only GETs were made against **production** GoTrue (`/auth/v1/verify`, invalid token,
  nothing written or consumed) — the only way to learn the production Site URL without dashboard
  access, and the source of F-118.

### Regression pass, round 8 (auth lane)

The auth lane owns one prior row. `last verified` is refreshed to 2026-08-03 for each. **Nothing
regressed.**

| ID | Re-verified how | Result |
|---|---|---|
| F-036 | read both call sites (`login.component.ts:34`, `auth.service.ts:164`); ran the nine `return-url.spec.ts` cases inside 98 passing specs | holds — the fragment gap (F-119) is a different class, filed new |
| F-022 | `**` → `''` still present (`app.routes.ts:112`); exercised by landing on `/join/abc123token` and on unknown fragments | holds |
| F-026 | dev and production storage keys are distinct; the dev origin talks only to `iyajwrexifaeqqnkepvy` | holds — but the stale production token in that origin is F-127 |
| F-053 | read `experience-chat.store.ts` — `removeChannel`, not `unsubscribe` | holds (by reading; execution is the collab lane's) |

### Fixes applied after round 8 (2026-08-03, branch `auth-phase0-link-fixes`)

The two HIGHs that are Phase 0 prerequisites of the auth-migration roadmap (`docs/auth-roadmap.md`),
each verified by re-executing the audit's own sequence in a browser against dev, signed out via the
audit's stash-the-token technique, with `window.fetch` intercepted so **no sign-in mail was sent**.

- **F-119** — `safeReturnUrl` returns `pathname + search`, deliberately no fragment; the
  "preserves fragments" spec asserted the bug and is now two specs asserting stripping, one of them
  the audit's literal poisoned input. Re-ran the audit's chain: `/dashboard#error=…` → login with
  error → submit → captured `redirect_to` is **31 chars** (the clean base the audit measured inside
  its 129-char poisoned one), no `#`, no `error_description`. 100 specs pass.
- **F-120** — `guestGuard` now reads `authErrorFromUrl()` and redirects signed-out landings to
  `/login` with `authError` set. No helper move was needed (both guards already share
  `auth.guard.ts`). Two details beyond the audit's sketch, found in implementation:
  - **A loop guard** on `route.queryParamMap.has('authError')`: guards run before the browser URL
    commits, so `window.location.hash` still holds the old fragment when the guard re-runs for its
    own redirect — without the check, `/login#error=…` redirects to itself forever. Verified: it
    lands exactly once, `/login?authError=…`, page responsive.
  - **Scoped to signed-out users.** A signed-in user landing with an error fragment still forwards
    to `/dashboard`: routing them to `/login` would bounce straight back through this guard, and
    their dominant case is a double-clicked link that already succeeded. If that ever deserves a
    surface, it is a banner, not a guard — left open deliberately, noted in the code.

### Auth migration, Phase 1 (2026-08-03, branch `auth-phase1-password`)

Not a fix round — a feature phase from `docs/auth-roadmap.md` that moves two rows. Recorded here so
the next auth audit knows the surface changed underneath it.

- **F-124 — narrowed, not closed, and deliberately left `open`.** Signup now collects a display
  name and passes it as user metadata, which `handle_new_user` already reads, so every account
  created from here on has a real name. Proven at the database against dev: the throwaway's
  `profiles.display_name` is `"Phase One Throwaway"`, not its address. It stays `open` because two
  populations still carry email display names — accounts predating this commit (both dev test
  users), and Google accounts in Phase 2, whose metadata uses `full_name`/`name` rather than
  `display_name`. The Phase 2 migration to coalesce those is already in the roadmap.
- **F-129 — the typo-orphan half is gone**, since `signInWithOtp`'s `create_user: true` left with
  the magic link; a typo now fails to sign in rather than silently creating an account. The
  email-change and account-deletion halves are untouched, so the row stays `open`.
- **The magic-link flow no longer exists in the client**, which retires the *mechanism* behind
  F-119's original evidence path. The fix itself still stands and matters: confirmation and
  recovery links traverse the same callback, which is exactly why Phase 0 fixed it first.
- **New surface for a future auth round**, none of it audited yet: `/signup`, `/forgot-password`,
  `/reset-password`, the profile's change-password form, and `describeAuthError`'s code mapping.
  `reset-password` sits behind `authGuard` because the recovery link arrives already signed in —
  worth an adversarial look at what a signed-in user reaching it directly can do.
- **Dev project configuration changed** (owner-executed): email confirmations **off**, minimum
  password length 8. Production keeps confirmations **on**, so `signUpWithPassword`'s two branches
  diverge by environment — the "check your inbox" branch is spec-covered but has never run against
  a live production signup.
- **Dev writes disclosed**: one throwaway auth user, `phase1-throwaway@trippy.local`, with its
  `profiles` row. Not removable by this session — deleting an auth user needs the dashboard or a
  service-role key, and the probes deliberately hold neither. **Owner cleanup:** dashboard →
  Authentication → Users → delete that user; the `profiles` row cascades.

---

## Round 9 — 2026-08-03 — `trippy-auth-auditor` (auth lane, second run)

Report: `audit/reports/auth/2026-08-03-auth-2.md`. Delta run over `39ed5a2..dba14f6`, branch
`auth-phase4-retirement`, against the new Phase 1 surface (`/signup`, `/forgot-password`,
`/reset-password`, the profile's change-password section, `describeAuthError`, and `AuthService`'s
four new methods) — **none of which had ever been audited.**

The boundary that stopped round 8 is gone. Password sign-in needs no inbox and dev has confirmations
off, so this run executed signup, sign-in, the password-reset request, the password change, a
recovery-callback session swap, multi-tab sign-out and the whole `/join/:token` growth path
end to end. Three of the four HIGHs came out of flows that were literally unreachable a round ago.
What remains unexecutable is narrow and named in the report: a real click from a real inbox, and
anything gated on production's confirm-email setting.

| ID | Ref | Sev | Auditor | Finding | Where | Status | Last verified |
|---|---|---|---|---|---|---|---|
| F-130 | H1 | HIGH | auth | `/reset-password` re-passwords whatever session is live: it names no account, a recovery callback silently swaps a *different* signed-in user's session out (measured: `r9-throwaway@…` → `r9-recovery@…`, no notice), and an **expired** recovery link renders the form with no error at all — so B's dead link changes A's password on a shared device | `src/app/app.routes.ts:35-43`, `src/app/auth/reset-password.component.ts:7-12,42`, `src/app/auth/reset-password.component.html:8-9` | fixed | 2026-08-03 |
| F-131 | H2 | HIGH | auth | `updatePassword` is a bare `updateUser({password})` — no current password, no reauthentication — so any live session converts to permanent takeover; and the global revocation it triggers is **refresh-token-only**: the revoked device kept writing (`"Profile saved."`) with ~58 min of access token left | `src/app/core/auth.service.ts:219-224`, `src/app/profile/profile.component.ts:108-127`, `src/app/auth/reset-password.component.ts:42` | fixed | 2026-08-03 |
| F-132 | H3 | HIGH | auth | Sign-in navigates to `/profile` before the profile signal loads, so the form initialises from `null` and **saving deletes the payment handles**: seeded `r9-venmo/r9-cashapp/r9-paypal` → all four fields rendered empty, email shown as the name → after "Save changes" the row read back `null, null, null`. `ready` covers only the constructor's `getSession()` | `src/app/core/auth.service.ts:40-52`, `src/app/auth/auth.guard.ts:21`, `src/app/profile/profile.component.ts:41-46` | fixed | 2026-08-03 |
| F-133 | H4 | HIGH | auth | Password reset for a **registered** address can fail permanently and says "Couldn't send the email. Try again." (`email_address_invalid`, unmapped), while an unregistered address gets the neutral "on its way" screen — so the only recovery path gives false advice *and* is an enumeration oracle, inverted from the one the code comment defends | `src/app/core/auth-error.ts:13-23`, `src/app/auth/forgot-password.component.ts:41` | fixed | 2026-08-03 |
| F-134 | M1 | HIGH | auth | GoTrue admits **any loopback IP literal** — the whole of `127.0.0.0/8`, and `::1` in any spelling — on any scheme, port and path, on **both** projects, regardless of Site URL or Redirect URLs. The publishable key is public, so anyone can `POST /auth/v1/recover` for a known address with `redirect_to=http://127.0.0.1:8080/x` and have a genuine DKIM-signed link deliver the victim's tokens to their own loopback. F-118's shape, surviving F-118's fix. **Re-graded MEDIUM → HIGH 2026-08-04**: the three things that made it cost nothing (zero users, dead Site URL, no working sender) were all removed by the same-day rollout. **Accepted 2026-08-07** — see `ACCEPTED.md` ("GoTrue accepts any loopback redirect"). Re-measured that day: unchanged, no drift. Cause read at the source rather than inferred — `IsRedirectURLValid` returns `ip.IsLoopback()` before the allow-list is consulted, deliberately, citing RFC 8252 §7.3, with **no config field gating it** in v2.195.0 or current master; so the 2026-08-04 fix sketch's "ask whether it can be disabled per project" is answered no. Also verified: **PKCE is not a fix** (`getFlowFromChallenge()` picks the flow from the caller's `code_challenge`, and the attacker omits it), and the tokens ride the **fragment** (`Location: …#error=…` confirmed live), so exploitation needs a loopback listener serving JS that reads `location.hash` — code execution on the victim's machine, or a local account on a machine they share. The acceptance covers the platform behaviour only; its consequences stay reportable, and F-179 (assert the boundary in CI) remains open as the monitoring half | Supabase dashboard → URL Configuration, both projects; GoTrue v2.195.0; `supabase/auth` `internal/utilities/request.go`; `audit/ACCEPTED.md`; `CLAUDE.md` ("Supabase auth configuration") | accepted | 2026-08-07 |
| F-135 | M2 | MEDIUM | auth | Signup's collision disclosure (`user_already_exists`) is dev's confirm-email setting talking, not a decision — production obfuscates and both forms go neutral; and the "check your inbox" branch, production's **only** terminal signup state, is one sentence with no resend, no address correction and no sign-in link. **Updated 2026-08-04:** the "`.invalid` origin" clause is obsolete — the link works and the round trip ran for real. What is newly live is the failure side: a typo'd address, or an existing confirmed account that GoTrue obfuscates, both land on this screen and no mail ever arrives. Held at MEDIUM (nobody is locked out) and compounded by F-168 | `src/app/core/auth.service.ts:260-286`, `src/app/auth/signup.component.ts:55-59`, `src/app/auth/signup.component.html:10-14` | fixed | 2026-08-07 |
| F-136 | M3 | MEDIUM | auth | `describeAuthError` has nothing to map for the two states users actually reach: `AuthSessionMissingError` carries **no `code`**, so a dead session on either password form says "Try again"; and `weak_password`'s copy hard-codes "use at least 8 characters" while the error carries a `reasons` array — false the day required characters or leaked-password protection are enabled | `src/app/core/auth-error.ts:13-23,31-42` | fixed | 2026-08-03 |
| F-137 | L1 | LOW | auth | `returnUrl` survives the straight invite path (executed: `/join/:token` → login → signup → **back to the join**) but is dropped by every detour — signup's "Sign in" link is a bare `/login`, and login's "Forgot password?" and the whole reset flow carry nothing | `src/app/auth/signup.component.html:87-88`, `src/app/auth/login.component.html`, `src/app/core/auth.service.ts:210-217` | fixed | 2026-08-07 |
| F-138 | L2 | LOW | auth | A whitespace-only display name is accepted end to end: Angular's `Validators.required` passes `'   '`, `.trim()` writes `''`, and `profiles` has only a `<= 80` length constraint — verified by writing `''` and reverting | `src/app/auth/signup.component.ts:21,52`, `src/app/profile/profile.component.ts:42,67`, `supabase/schema.sql` (`profiles_display_name_length`) | fixed | 2026-08-07 |
| F-139 | I1 | MEDIUM | auth | The credential-stuffing surface passwords brought: 33 consecutive wrong-password attempts before a per-IP `over_request_rate_limit` 429, no captcha, no leaked-password protection, no per-account signal. **Re-graded INFO → MEDIUM 2026-08-04**: the INFO rested on "production has zero users by design", and the F-118 rollout re-enabled signups (`disable_signup: false`, measured) on a project that now holds real accounts. `describeAuthError` already maps the `pwned` reason, so the copy for leaked-password protection is written and the feature is merely switched off | dashboard (unconfigured), `src/app/auth/login.component.ts`, `src/app/core/auth-error.ts` (`BY_WEAK_PASSWORD_REASON`), `docs/auth-roadmap.md:93-95` | open | 2026-08-04 |

Notes on round 9:

- **F-132 is the one to fix**, and it is a two-line change. `AuthService.ready` covers only the
  constructor's `getSession()`; reassigning it inside the `onAuthStateChange` callback
  (`this.ready = this.loadProfile(session)`) makes every guard's `await` cover the *current* auth
  state instead of the boot one. It is the only finding here that destroys data, it does so silently,
  and the data is what generates the settle-up payment links.
- **F-130 and F-131 are the same underlying gap seen from two sides**: `updatePassword` trusts
  whatever session is live and asks nothing else. F-131's half has a dashboard fix (Authentication →
  Providers → Email → **Secure password change**) that should be turned on for both projects before
  either code change lands.
- **F-134 is this lane's structural blind spot doing exactly what it was predicted to do.** Round 8
  measured `http://localhost:9999/steal` rejected on dev; the identical probe today says accepted.
  Nothing in the repo changed and no CI check exists that could have caught it. The report's Pass 5
  section names the one thing the owner must paste back: the verbatim **Redirect URLs** list for both
  projects. Until then the *cause* is `PLAUSIBLE`, though every landing URL is `CONFIRMED`.
- **F-121 holds at HIGH for a new reason.** Round 8 graded it on re-entry cost ("three more magic
  links"). Passwords made re-entry cheap and multi-device normal, so the severity now rests on
  revocation latency: a password change revokes every other device, and each of those devices keeps
  writing successfully for up to an hour (F-131).
- **F-123 should be reclassified LOW**, with a pointer to F-131. Its severity rested entirely on the
  magic-link re-entry cost, which no longer exists; global sign-out is a defensible default now. Do
  **not** "fix" it by switching to `scope: 'local'` — that would make F-131 strictly worse.
- **F-125 is closed** by `dba14f6`, verified by reading the rewritten section against the
  measurements that falsified the old one. Its replacement is itself incomplete (F-134), which is a
  new finding rather than a regression: the claims F-125 named are genuinely gone.
- **Dev writes disclosed.** Three dev auth users need owner deletion:
  `r9-throwaway@trippy.local` (the deliberate throwaway), `r9-recovery@trippy.local` (created to hold
  tokens for F-130's recovery-callback test), and **`nope@nope`, created by accident** — the probe
  that found GoTrue accepts a single-label domain created the account before it could be stopped.
  Angular's `Validators.email` accepts that address too, which is worth its own note. Also: the
  owner's dev session was cleared from `localhost:4200`'s `localStorage` (sign in again; no
  server-side revocation was performed for that account), and `trippy-theme` there now reads `system`
  rather than `trippy` — which is F-127 demonstrated on the owner's own browser. Two real
  password-reset emails were requested from the dev shared sender, both to `@trippy.local` addresses
  that no inbox receives. Seven read-only `GET /auth/v1/verify` requests with a deliberately invalid
  token were made against **production**, which send no mail, write nothing and consume nothing;
  they are the only production traffic in this run and the source of the confirmed Site URL.

### Regression pass, round 9 (auth lane)

Delta run: every `fixed` **and** `open` row in this lane re-verified. `last verified` refreshed to
2026-08-03 for each. **Nothing regressed.**

| ID | Re-verified how | Result |
|---|---|---|
| F-036 | hostile `?returnUrl=https://evil.example/steal` submitted through `/signup`; captured request carried `redirect_to=http://localhost:4200/dashboard`. Nine `return-url.spec.ts` cases inside 122 passing specs | holds |
| F-118 | measured production's Site URL by bogus-token `verify`: `https://sign-in-disabled.invalid`. The `localhost:3000` default is gone | mitigation in place, row stays `open` (no host chosen); F-134 shows the mitigation is narrower than believed |
| F-119 | `return-url.ts:50-54` returns `pathname + search`; re-ran the poisoned `/reset-password#error=…` chain — `authGuard` still puts the fragment in `returnUrl`, but `safeReturnUrl` strips it before `emailRedirectTo` | holds |
| F-120 | signed out, `/reset-password#error=access_denied&error_code=otp_expired&…` → `/login?…&authError=…` rendering "Email link is invalid or has expired", landing exactly once | holds — for signed-out users only; the signed-in gap is new, filed F-130 |
| F-121 | two tabs, real password sign-in, real UI sign-out: other tab kept the full dashboard, bounced only on a top-level nav (`/login?returnUrl=%2Fcalendar`) | still present; re-graded above |
| F-122 | `describeWriteError` untouched; the auth-side equivalent measured fresh as F-136 | still present |
| F-123 | probe `auth-signout-with-no-args-is-global-scope` passes | still present; re-grade to LOW proposed above |
| F-124 | the new throwaway's `profiles.display_name` reads `"Round Nine Throwaway"` at the database; probe still reports **2 of 5** whole-table rows are bare emails | narrowed as recorded, still open |
| F-125 | read the rewritten `CLAUDE.md` section: both Site URLs recorded, measured origin rule stated, the "deep links don't work on dev" claim gone | **fixed** (`dba14f6`) |
| F-126 | cold load of `/profile` → **3** `profiles` selects; `auth.service.ts:48-51` byte-identical to round 8 | still present |
| F-127 | localStorage after a real UI sign-out still holds `trippy-theme`, both itinerary filters and `sb-mbbgexgpxcljjukjkgav-auth-token` | still present, with new evidence: the theme value itself carried a previous user's preference across sign-out |
| F-128 | `search_users` still ends `limit 1` with no `order by`; both normalization probes pass | still present |
| F-129 | `grep -rn "signInWithOtp\|shouldCreateUser" src` → no hits (typo-orphan half gone with the magic link); email still static text at `profile.component.ts:29`; no deletion flow anywhere | narrowed as recorded, still open |

Neighbouring rows touched opportunistically:

| ID | Re-verified how | Result |
|---|---|---|
| F-022 | `**` → `''` still at `app.routes.ts:134`; exercised by landing on `/join/r9-invite-token` and unknown fragments | holds |
| F-026 | dev and production storage keys distinct; the dev origin talks only to `iyajwrexifaeqqnkepvy` | holds — the stale production token is still F-127 |

### F-134's cause, resolved (2026-08-03) — it is platform drift, not configuration

The report marked F-134 `PLAUSIBLE` on cause because the Redirect URLs lists could not be read. The
owner has now read both from the dashboard:

| project | Redirect URLs |
|---|---|
| production `mbbgexgpxcljjukjkgav` | *(empty)* |
| dev `iyajwrexifaeqqnkepvy` | `http://localhost:4200/` |

Both are **unchanged since 2026-08-02**, and neither contains `localhost:9999`, `127.0.0.1` or
`[::1]`. So the allow-list was never what admitted them, and nothing in the dashboard changed between
round 8 and round 9. **The cause is a server-side change by Supabase to how GoTrue treats loopback
origins** — the boundary moved with nothing in this repo or the dashboard to record it, and no check
that could have caught it. `PLAUSIBLE` → **CONFIRMED** on cause; severity unchanged.

Two consequences worth keeping:

- **An empty allow-list does not mean "Site URL only."** Production's list is empty and it still
  accepts `https://127.0.0.1:8080/x`. Any future reasoning that treats an empty list as a closed
  boundary is wrong.
- **The redirect boundary is not a read-once fact.** `CLAUDE.md` now records all three rules and
  says explicitly that rule 3 is unstable and must be re-measured. Every auth round should re-run
  the `verify` probes rather than trusting the table.

### Fixes applied after round 9 (2026-08-03, branch `auth-phase4-retirement`)

Only F-132, taken ahead of the others because it silently destroys money-adjacent data on an
ordinary path. The rest of round 9 is unfixed and awaits a plan.

- **F-132** — `ready` is now a getter over a field the `onAuthStateChange` handler reassigns, so it
  resolves when the profile for the **current** auth state has loaded rather than the boot one. That
  closes the class rather than the instance: any component reading `profile()` at construction is
  covered. A pristine-only `effect` in `ProfileComponent` re-syncs the form for profiles that arrive
  *after* activation, which the guard cannot cover — the `TOKEN_REFRESHED` re-read in F-126 is the
  live example.
  - **The one assumption was verified by execution**, per the report's own caveat: auth-js delivers
    `INITIAL_SESSION` and `SIGNED_IN` to the callback **before** `signInWithPassword` resolves, so
    `ready` is the new promise by the time the router navigates. The fallback (have
    `signInWithPassword` await its own load, at one extra select) was not needed.
  - **Five specs, all discriminating** — against the old code the service spec fails on `ready`
    still being the boot promise, and the form spec fails because the arriving profile never reaches
    the inputs. 127 pass.
  - **Not done, and deliberately**: `updateProfile` still writes all four fields unconditionally, so
    any future bug that empties the form destroys the handles again. A dirty-field-only write is
    real defence in depth but is a design change beyond this finding.
  - **Verification note:** the browser round trip was not re-executed here. Reproducing it requires
    typing the probe account's password into the sign-in form, which this session does not do; the
    ordering assumption it existed to test was settled directly against GoTrue instead, and the
    behavioural claims are covered by the five specs. The probe account's handles were seeded
    (`f132-*`) and restored to `null` afterwards.

### F-130 and F-131 fixed (2026-08-03, branch `auth-r9-highs`)

Taken together because they are one defect seen from both ends: `updatePassword` was a single bare
call serving two call sites with **opposite** trust models. The recovery landing legitimately skips
the current password — ownership was proved by receiving the email, and the user does not know the
old one — while the profile form had only a live session, which is not ownership. Split into
`setPasswordFromRecovery` and `changePassword`, so the precondition travels with the name.

- **F-130** — `/reset-password` is now **unguarded**, and the component owns three states.
  `authGuard` was the cause rather than the protection: it offered the form to any live session and
  read the error fragment only on its *deny* branch, which a session short-circuits. Verified in a
  browser, all three: signed-in + expired link renders "This link didn't work" and **no form** (it
  previously offered "set a new password to finish"); the form names the account it will act on;
  signed-out gets instructions instead of a dead end.
  - **The audit's `PASSWORD_RECOVERY` gate was deliberately not built.** Its own confidence note
    records that the event was never observed — the recovery fragment it tested was minted by
    password sign-in. A gate on an unobserved event fails toward "nobody can reset their password",
    and the fallback for that is the flow that just failed. All three measured defects are fixed
    without it. If the event is ever observed for real, the gate becomes cheap hardening.
- **F-131 — half fixed, half accepted.** The profile form gained a current-password field, verified
  on an isolated client (`persistSession: false`, no auth events) so checking a password cannot
  rotate the caller's real session as a side effect; `reauthentication_needed` is mapped. Supabase's
  **"Secure password change"** was turned on for both projects — that setting is the real boundary,
  and the field exists so a user meets a labelled input rather than a refusal.
  - **The revocation-latency half is accepted, not fixed** (`ACCEPTED.md`, "An access token stays
    valid for up to an hour"). Stateless JWTs; unfixable from the client. Shortening expiry was
    declined while F-126 still re-reads the profile on every refresh. Re-measured by probe each run:
    `refresh revoked=true; access token still accepted=true; ~60 min of life remained`.

**New probe suite** `audit/probes/suites/password-change.mjs`, 1 passed / 1 skipped:

- `access-token-outlives-its-revocation` passes and exists to *measure* the accepted window, so the
  acceptance can be re-examined against a number rather than a memory.
- `password-change-requires-reauthentication` **skips, and the skip is the finding**: the audit
  user's password is 7 characters, below dev's own minimum of 8, so GoTrue answers `weak_password`
  before it ever evaluates reauthentication. The safe same-password no-op is therefore unavailable.
  It must not be "fixed" by sending a different strong password — if the setting were ever off, that
  would really change the password, and the restore would fail the same length rule and lock the
  `.env.audit` credential out permanently. **Owner action to enable it: set a ≥8-character password
  on the dev audit user and update `.env.audit`.** Until then, "Secure password change" is on by the
  owner's report and unverified by probe.

### F-133 and F-136 fixed (2026-08-03, branch `auth-r9-reset-errors`)

One defect at two levels: F-136 is the set of missing mappings in `describeAuthError`, and F-133 is
what one of those gaps does on the app's only account-recovery path.

- **F-133** — a send failure on `/forgot-password` now renders the **same neutral screen** as
  success. The success copy was already neutral; the failure was not, which inverted the property
  the form exists to have, because GoTrue only attempts delivery for addresses that exist. Verified
  in a browser with a *registered* address whose sender rejects it: "If an account exists for
  audit@trippy.local, an email with a reset link is on its way", no form, nothing leaked — where the
  audit measured "Couldn't send the email. Try again."
  - **`over_email_send_rate_limit` is the deliberate exception**: it describes the requester's IP,
    not whether the account exists, so it discloses nothing and is the only failure here a user can
    act on.
  - **Accepted cost, stated rather than hidden:** a genuinely undeliverable address now gets no
    feedback at all. That is the right trade for a form whose purpose is to reveal nothing, and it
    is why the error is `console.error`'d rather than swallowed silently.
- **F-136** — `AuthSessionMissingError` is matched by `name` (it carries no `code`, and is the shape
  every long-open tab reaches), `email_address_invalid` is mapped for signup, and `weak_password`
  now reads GoTrue's `reasons` array instead of hard-coding the length rule. Only `length` has been
  observed; `characters` and `pwned` come from Supabase's documented values and anything
  unrecognised falls through to a generic sentence.
  - **Why guessing was acceptable here and not for F-130's recovery gate:** an unrecognised reason
    costs a vaguer sentence; an unfired recovery event would have locked users out of password reset
    entirely. The cost of being wrong is what decided it, not the confidence.
  - `MIN_PASSWORD_LENGTH` (`src/app/core/password-policy.ts`) replaces the `8` that had been
    duplicated across three validators and the error message. It mirrors a dashboard value nothing
    here can read, so it can still drift from the server — it stops the *client* drifting from
    itself.

**New probe** `audit/probes/suites/reset-enumeration.mjs`, 1/1, covering what the client is now
hiding. The oracle is Supabase's, not this app's, so the app can only mask it — and a mask nobody
re-measures is how a fix quietly stops being one. The probe asserts the asymmetry is **still
present** and fails if it disappears; a failure there is good news. Measured 2026-08-03:
`unknown=200 (414ms), known=400 (396ms) email_address_invalid`.

**Residual, unfixed and unfixable from the client:** the timing side-channel. Note the audit's
single measurement (360 ms unknown vs 576 ms known) did **not** reproduce as a clear signal this
run — 414 ms vs 396 ms, i.e. the known address was *faster*. Timing here is noisy enough that the
round-9 report overstates it as an oracle; the status-code asymmetry is the real one, and that is
what the probe pins.

---

## Round 10 — feature lane — `2026-08-03-feature.md`

First run of `trippy-feature-auditor`. Full run at `5a5b6ab`. Report:
`audit/reports/feature/2026-08-03-feature.md`. The instruments: the three-way inventory (promised
in `CLAUDE.md` vs designed in `schema.sql` vs built in `src/`), a route/template walk of every
screen (no browser tool in this environment — client claims are by reading current source), and a
new 7-probe suite (`audit/probes/archive/feature/2026-08-03-feature-probes.mjs`, **7/7**) for
every claim settleable at the database. The 36-probe baseline was green after this lane's dev
writes. Headline: **MVP items 1 and 2 are partially shipped** — "Photo/video upload" is photo-only,
"comments/reactions" is comments-only, and "Experience CRUD" has no U.

| ID | Ref | Sev | Auditor | Finding | Where | Status | Last verified |
|---|---|---|---|---|---|---|---|
| F-140 | H1 | HIGH | feature | Video upload (MVP item 2) is impossible at three layers — the media bucket's mime list refuses `video/mp4` (probed), the client filters to `image/*`, the timeline queries photos only — while `media.media_type` was designed for it | `supabase/schema.sql` (media bucket `allowed_mime_types` vs `media` type check), `src/app/experiences/timeline-photo.store.ts:82,139` | open | 2026-08-03 |
| F-141 | H2 | HIGH | feature | Reactions (MVP item 2) have a table, policies and zero client code — and no DELETE policy, so even as designed a reaction is irrevocable (probed: insert allowed, delete impossible). Decomposed from F-027; policy half handed to `trippy-auditor`. **Two further gaps found on fixing**: `emoji` was unbounded text (the text-limits migration skipped it, since nothing wrote to the table) and the table had no index | `supabase/schema.sql` (`reactions` policies) | fixed | 2026-08-07 |
| F-142 | M1 | MEDIUM | feature | An experience can never be edited (MVP 1's "CRUD" has no U): no UPDATE path, no UI, and the frozen `start_date..end_date` bricks the itinerary day grid for a rescheduled trip; the only correction path destroys all content. The schema comment already designs the fix (whitelisting definer RPC). **Built 2026-08-05 exactly as that comment prescribed** — `update_experience`, creator-only, still no UPDATE policy. **Scope narrowed the same day**: the name is *not* editable (location and dates only), so the RPC writes three columns and the name joins `created_by`/`cover_photo_url` as unreachable through it — see the `ACCEPTED.md` entry, and note the consequence it explicitly does not accept (a misspelled name is permanent); it also clears the cached lat/lng when the location text changes, since those are a geocode of the old string. `ExperienceContext.experience` was a snapshot captured at construction and is now a getter, without which the edit persisted correctly while the open page kept rendering the old name and dates | `supabase/migrations/20260805181153_update_experience.sql`; `supabase/schema.sql` (`update_experience`); `src/app/experiences/experience-context.ts`; `audit/probes/suites/experience-edit.mjs` (14/14) | fixed | 2026-08-07 |
| F-143 | M2 | MEDIUM | feature | **Fixed 2026-08-05.** Notifications were half-built with live data: the deletion trigger writes rows (real rows found in dev this run), nothing reads them, and no DELETE policy means they could never be dismissed — an experience deletion is silent for every member. Decomposed from F-045; unblocks F-054's probe | `supabase/migrations/20260805210334_notifications_readable_and_honest.sql`; `supabase/schema.sql` (`notify_attendees_of_itinerary_item_deletion`, notifications policies); `src/app/core/notifications.service.ts`; `audit/probes/suites/notifications-e2e.mjs` (15/15) | fixed | 2026-08-07 |
| F-144 | M3 | MEDIUM | feature | The roster is a one-way door for everyone: no self-leave policy exists at all, member removal has a live policy and no UI (the F-064 vector), and the `admin` role is unreachable, leaving two policies dead code. Decomposed from F-029/F-047 | `supabase/schema.sql` (`experience_members` policies), `src/app/experiences/experience-detail.component.html` (member row) | open | 2026-08-03 |
| F-145 | M4 | MEDIUM | feature | Itinerary items can't be edited; the delete-and-recreate workaround drops every attendee and pending invite (cascade) and writes two permanent chat messages per typo fix — worse collateral than the *decided* expense case in `ACCEPTED.md`. Decomposed from F-029/F-047. **Fixed 2026-08-05** with column grants rather than an RPC (the opposite choice from F-142 next door, because the rule here is "the creator, and only these four columns" rather than anything procedural): `title`/`item_date`/`start_time`/`end_time` are granted, and `is_private`/`experience_id`/`created_by`/`source_idea_id` are unwritable at the privilege layer — each attacked individually in the probe, since RLS WITH CHECK sees only the new row and cannot tell which columns moved. An after-update trigger rewrites the item's existing system chat message **in place**, so the transcript stays truthful without the second message that was the original complaint | `supabase/migrations/20260805182001_edit_itinerary_items.sql`; `supabase/schema.sql` ("creator can edit their itinerary item", `sync_chat_with_itinerary_item`); `audit/probes/suites/itinerary-edit.mjs` (14/14) | fixed | 2026-08-07 |
| F-146 | L1 | LOW | feature | Chat messages can be neither edited nor deleted — the only permanent-by-accident content in the app, an unexplained asymmetry with comments' edit/soft-delete (round 7's uncleanable `[collab]` messages are the proof by consequence) | `supabase/schema.sql` (`chat_messages` policies) | open | 2026-08-03 |
| F-147 | L2 | LOW | feature | `image/heic` is accepted end-to-end (client filter and bucket both admit it) and renders as a broken `<img>` in Chrome/Edge/Firefox — the upload appears to succeed and most viewers get a dead thumbnail | `supabase/schema.sql` (media bucket mime list), `src/app/experiences/tabs/timeline-tab.component.html:24` | open | 2026-08-03 |
| F-148 | I1 | INFO | feature | Dead designed columns with no write path anywhere: `expenses.category` (probed — RLS refuses, RPC takes no parameter), `expenses.receipt_url`, `experiences.description` — each a feature waiting on a decision | `supabase/schema.sql` (those columns, `create_expense` signature) | open | 2026-08-03 |
| F-149 | I2 | INFO | feature | The unification thesis stops at tab adjacency: no expense↔itinerary, photo↔event/day (blocked partly by F-056), or chat↔expense edges exist; `chat_messages.itinerary_item_id` is the only cross-pillar link and the model to copy. Enhancement, not defect | `supabase/schema.sql` (absence of cross-pillar references) | open | 2026-08-03 |
| F-150 | I3 | INFO | feature | The friends graph is an island — complete in itself, referenced by no other feature; "admins can add members" is the live, unused policy an invite-a-friend-to-experience picker needs. Enhancement, not defect. **Built 2026-08-05** (see the Round 18 note): `experience_member_invites` + `accept_experience_invite()`, a friend picker in the invite modal and an Invitations section on the dashboard. Not via the policy this row named — F-187 had since dropped it as unsafe, so acceptance goes through a definer RPC instead, which is what that policy's replacement comment asked for | `src/app/experiences/member-invites.service.ts`, `src/app/experiences/invitable-friends.ts`, `supabase/schema.sql` (experience_member_invites) | fixed | 2026-08-05 |

Notes on round 10:

- **F-140 is the one to fix** (or to *decide* — if video is out of scope, `CLAUDE.md` item 2
  should say so the way it says documents were cut). The probe pair is the finding in miniature:
  the storage layer refuses `video/mp4` while the database happily accepts a `media` row of
  `media_type 'video'` — the design and the deployment disagree.
- **The grab-bag decomposition:** F-027/F-045/F-028/F-046/F-029/F-047 (rounds 1–2 INFO catch-alls,
  each holding several findings under one status) are marked **obsolete as rows** — not fixed, and
  not gone: their still-true contents now live in F-141–F-145, where a severity and a status can
  attach to each. Remaining contents not re-filed: expenses/splits no-UPDATE (decided,
  `ACCEPTED.md`), friendships UPDATE (resolved by `accept_friend_request`), invites no-UPDATE
  (deliberate, argued in `schema.sql`).
- **Feature-lane regression pass:** no `fixed` rows owned (first run). Inherited open rows
  re-verified: F-056 holds (`created_at` ordering, zero `taken_at` writes — refreshed above) and
  F-067 holds (caption selected, rendered nowhere but photo detail). Verified adjacent but owned
  elsewhere: F-086 (`cover_photo_url` still written by nothing), F-114, F-054.
- **Dev writes, disclosed:** one `media` row + one `reactions` row created and removed (the
  reaction via parent-row cascade, because deleting it directly is *impossible* — that is F-141);
  refused writes left no rows (video upload, expense insert, notification delete). Not cleanable:
  the baseline suite's usual one `deleted_comments` archive row. Pre-existing dev
  `notifications` rows were left as found.

---

## Round 11 — code lane — `2026-08-03-code.md`

First run of `trippy-code-auditor`. Full run at `5a5b6ab`. Report:
`audit/reports/code/2026-08-03-code.md`. The whole toolchain was executed and is green: lint,
typecheck, **144/144 specs**, the production build, `db:check-sync`, `npm audit --omit=dev`. **No
probes were run and no dev writes were made** — no finding needed a database write to prove, and
the baseline was 36/36 at this same commit in round 10. Headline: the Angular-20 practice surface
is clean (21/21 standalone + OnPush, zero suppressions, zero legacy control flow, uniformly stable
`track` keys, discriminating specs), so this lane's findings are about the two places the craft
stops — **the schema has zero secondary indexes**, and three of the codebase's own conventions
(`describeWriteError`, the F-113 refresh discipline, the F-033 error-vs-empty split) each miss a
few sites.

| ID | Ref | Sev | Auditor | Finding | Where | Status | Last verified |
|---|---|---|---|---|---|---|---|
| F-151 | M1 | MEDIUM | code | Zero secondary indexes in the entire schema: every experience-scoped client query (`chat_messages`, `media`, `comments`, `expenses`, `itinerary_items`, `ideas`, `experience_invites`) is a sequential scan, no FK is indexed, and `check-schema-sync.mjs` has no `index` pattern so future indexes would be invisible to it | `supabase/schema.sql` (no `create index` anywhere), `scripts/check-schema-sync.mjs:36-42` | fixed | 2026-08-04 |
| F-152 | M2 | MEDIUM | code | The Supabase boundary is untyped: ungeneric `createClient`, hand-written `*Row` interfaces, `as unknown as` double-casts — no drift today (all shapes verified against schema this run), but nothing would catch a renamed/dropped column; `supabase gen types` is the systemic fix | `src/app/core/supabase.service.ts:7` + casts in `experience.service.ts:148,196,373`, `expenses.store.ts:161`, `itinerary.store.ts:125,139`, `ideas.store.ts:78`, `friends.service.ts:75,87,127` | fixed | 2026-08-03 |
| F-153 | M3 | MEDIUM | code | User-scoped caches in root singletons never reset on auth change: after an in-tab account switch, user B renders user A's experiences and friend lists — `AuthService` resets its profile on every auth event, the other two identity-scoped caches have no reset path at all. The in-memory half of F-121/F-127 | `src/app/dashboard/experience.service.ts:93,115-119`, `src/app/friends/friends.service.ts:46-55` | fixed | 2026-08-03 |
| F-154 | M4 | MEDIUM | code | `FriendsService` is the outlier to both established state conventions: a failed load renders as "no friends" (no `loadFailed`/`loading` signals — the F-033 class), and nothing ever re-reads (no `RefreshGate`, no `load()` call from the page — the F-113 class) | `src/app/friends/friends.service.ts:57-73`, `src/app/friends/friends.component.ts:21` | fixed | 2026-08-07 |
| F-155 | L1 | LOW | code | Write-path error policy stops at 7 of 10 call sites: chat/ideas/itinerary creates bypass `describeWriteError` (F-061's shape at three more sites), and `mark_split_paid`/`deleteExpense` discard the RPC's own `P0001` text that `addExpense` deliberately surfaces (the message F-116 observed) | `experience-chat.store.ts:197-199`, `ideas.store.ts:156-158`, `itinerary.store.ts:654-656`, `expenses.store.ts:277-305` | open | 2026-08-03 |
| F-156 | L2 | LOW | code | A failed idea post discards the user's typed text; chat and photo comments both restore theirs on failure | `src/app/experiences/tabs/ideas-tab.component.ts:96-100` vs `chat-tab.component.ts:109-117` | open | 2026-08-03 |
| F-157 | L3 | LOW | code | MapComponent's geocoding loop has no teardown: after destroy it keeps calling Nominatim + the coordinates RPC (1.1 s cadence), and `addMarker` targets a removed map because `ngOnDestroy` never nulls `this.map` | `src/app/map/map.component.ts:77-79,91-124,130-140` | fixed | 2026-08-05 |
| F-158 | L4 | LOW | code | `ExperienceChatStore`'s provider-placement comment promises a channel that "stays joined while you're looking at another tab", but the store is constructed lazily on first Chat open — nothing on the shell injects it (round 7's handoff, observed live there) | `experience-chat.store.ts:8-17` vs `experience-detail.component.ts:83-94`, `chat-tab.component.ts:29` | open | 2026-08-03 |
| F-159 | L5 | LOW | code | `layoutDayItems` — overlap-group chaining + greedy column assignment, the app's most intricate pure algorithm — sits inline in a component with zero specs, against the codebase's own extract-and-spec convention (`expense-math`, `payment-links`, `member-filter`…) | `src/app/experiences/tabs/itinerary-tab.component.ts:67-119` | open | 2026-08-03 |
| F-160 | L6 | LOW | code | Ten inline check constraints are unnamed (`role`, `media_type`, `amount > 0`, `split_method`, `share_amount >= 0`, `end_time > start_time`, attendee `status`, friendship `status`/ordering/`requested_by`) and therefore invisible to `db:check-sync` — the blind spot the naming convention exists to close, covering the money and roster rules | `supabase/schema.sql` (those checks), `scripts/check-schema-sync.mjs:39` | open | 2026-08-03 |
| F-161 | L7 | LOW | code | `handle_new_user`'s fallback (`coalesce(display_name, new.email)`) violates `profiles_display_name_length` for any email over 80 chars on a path without metadata (direct API signup; Phase 2 Google, whose metadata uses `full_name`) — the trigger aborts the auth insert and signup fails with "Database error saving new user" | `supabase/schema.sql` (`handle_new_user`, `profiles_display_name_length`) | fixed | 2026-08-03 |
| F-162 | I1 | INFO | code | The on-delete posture of ~18 profile FKs is undeclared (restrict-by-omission), so the account-deletion path F-060's cascade was built for is still blocked by every content table; each FK needs a decided cascade/`set null`/restrict when deletion is built (F-129) | `supabase/schema.sql` (every `references profiles (id)` without an `on delete` clause) **Measured 2026-08-07 (F-243 work): the count is 28 FKs, not ~18, and 22 of them declare no ON DELETE at all — i.e. NO ACTION, which refuses the delete. Full inventory and the four design categories in the section below.** | open | 2026-08-03 |

Notes on round 11:

- **F-151 is the one to fix**, and it is one migration (the report contains it) — plus one pattern
  added to `check-schema-sync.mjs` in the same commit, or the new indexes become the first objects
  the sync checker silently doesn't track. The gap has been invisible because the *hottest* path is
  covered by accident: `is_experience_member` rides the `experience_members (experience_id,
  user_id)` unique constraint, and the embedded child-row joins ride their composite uniques.
  Everything the client filters directly is uncovered.
- **F-152 found no live drift** — every hand-written row shape was checked against `schema.sql`
  this run and matched. The finding is the mechanism (a renamed column keeps `typecheck` green),
  which is the same two-copies shape `describeWriteError` and `db:check-sync` were built for.
- **F-153 is PLAUSIBLE, not CONFIRMED** — the two-account browser sequence was not executed (no
  browser tool in this lane's environment); the structural halves (no reset path, no `load()` call
  site) are grep-verified. It pairs with F-121: a session-loss fix that only navigates still leaks
  these caches.
- **F-155/F-156/F-159 are the convention-drift cluster**: each is an existing, deliberately built
  pattern (F-061's error routing, chat's draft restore, the pure-module spec convention) missing at
  its remaining sites. The report's test-quality section names the spec that would have caught each.
- **Regression pass: 14 `fixed` rows re-verified, nothing regressed** (table in the report):
  F-010, F-014, F-015, F-016, F-017/F-035, F-018, F-022, F-025, F-030, F-034, F-043 (still open —
  re-verified as *decision only*, no new zoneless blockers in today's auth code), F-050, F-053,
  F-061. `last verified` refreshed above.
- **Stated positively rather than filed:** 21/21 components standalone with OnPush and `inject()`;
  zero legacy structural directives; all 39 `@for` `track` expressions unique and stable; all 13
  `maxlength`↔constraint pairs in agreement; zero lint suppressions, `@ts-ignore`s, or
  focused/skipped specs; every leaf route titled; the modal directive, the shell's five-listener
  teardown, and the newest auth specs (rendering tests that fail against the historical bug) are
  reference-quality.
- Handoffs recorded in the report: scale (index growth curves), auth (F-153 with F-121/F-127),
  collab (`ExperienceContext.experience` roster snapshot excluded from F-113's refresh), auditor
  (F-161 probe if wanted; `notifications.recipient_id` index rides with F-143/F-054), docs (the
  `mark_itinerary_item_deleted_in_chat` comment says "before insert" for a BEFORE DELETE trigger).

### F-121 and F-122 fixed (2026-08-04, branch `auth-session-loss`)

Filed as separate findings a round apart, fixed as one: a 401 from PostgREST **is** session loss, so
the two are the same event seen at two layers. F-121 is the app not reacting to it; F-122 is what the
user reads while it doesn't.

- **The scaling problem in F-122's sketch.** It proposed a 401 branch in `describeWriteError`. There
  are **35 "Try again" strings** across the stores and only **7** route through that helper, so the
  branch would have fixed a fifth of the surface. Instead the 401 is intercepted once, in the
  `global.fetch` passed to `createClient` — every request the app will ever make, including ones
  nobody has written yet. The `describeWriteError` branch is still there, as a backstop for the
  moment between a 401 arriving and the redirect landing.
- **Two filters that keep it honest.** Only non-`/auth/v1/` endpoints count, because auth-js's own
  traffic (token refresh included) raises its own events and reacting twice to one thing is worse
  than reacting late; a wrong password is a 400 and can never be confused for this. And a 401 asks
  auth-js to **refresh** rather than assuming — verified in-browser: a forced `PGRST301` 401 produced
  a refresh attempt and the user **stayed signed in**, which is the behaviour that matters most,
  since a spurious sign-out loses work.
- **A trap in F-121's sketch.** It said "on `SIGNED_OUT`, navigate to `/login`". That breaks
  deliberate sign-out — supabase-js broadcasts a byte-identical event either way, so the user who
  clicked *Sign out* would land on `/login?returnUrl=/profile` as though something failed.
  `signOut()` now marks the transition expected, cleared in a `finally` so a failed sign-out cannot
  leave the flag set and silence the *next* real loss.
- **Verified in-browser** with the round-8 evidence method — a `SIGNED_OUT` posted on the
  `BroadcastChannel`, byte-identical to what another tab's sign-out sends:

  | before | after |
  |---|---|
  | `/dashboard`, fully rendered | `/login?returnUrl=%2Fdashboard`, "Your session ended." |
  | `/experiences/<id>/chat`, **composer enabled** | `/login?returnUrl=…%2Fchat`, composer gone |

  The second is the case that mattered: `authGuard` sits on the parent route and Angular does not
  re-run a parent `canActivate` for a child navigation, so nothing before this reached it.
- **Found by measuring, not by design:** one forced 401 produced **two** refresh attempts. A page
  load fires several queries at once, so a dead token would have produced a refresh storm. Collapsed
  behind an in-flight guard, with a spec.
- **Accepted cost, recorded rather than discovered later:** redirecting discards an unsaved draft.
  Leaving someone on a dead page whose every action fails is worse, and `returnUrl` returns them —
  but it is a real trade.
- **Not verified in-browser:** the deliberate-sign-out path, which needs a real sign-out and then a
  password to get back in. Covered by three specs instead.

151 specs (7 new). Lint, typecheck, production build, `audit:check-ledger` green.

### F-153 and F-127 fixed (2026-08-04, branch `auth-user-scoped-caches`)

Filed by different lanes a round apart and fixed together, because they are the same sentence at two
layers: **signing out does not actually clear you out.** F-153 leaves the previous user's data in
memory, F-127 leaves their preferences in storage.

- **F-153** — `clearOnUserChange` (`src/app/core/user-scoped.ts`) drops a root singleton's cache when
  `userId()` changes. Wired into the two services that actually hold user-scoped state:
  `ExperienceService` and `FriendsService`. `GeocodingService` is deliberately excluded — its
  Nominatim cache is public data and resetting it would just re-fetch.
  - **It fires only on a real change.** The cache records which user it was built for, so the
    effect's first run is a no-op. A clear at construction would re-fetch on every cold start, which
    is F-126's complaint reappearing somewhere new.
  - **`ExperienceService.ready` became a getter over a reassignable field.** It was a
    constructor-once promise awaited by the `experiencesLoaded` resolver — byte-for-byte the shape
    of F-132, which made a stale profile look live. Clearing the cache without re-establishing
    `ready` would have reproduced that bug in a second service. Cheaper to notice than to rediscover.
- **F-127** — sign-out clears `trippy-itinerary-filter*` keys (the prefix catches the v1 keys still
  on disk as well as v2).
  - **Kept deliberately: `trippy-theme`.** It is user-scoped enough to leak one person's theme to the
    next, but it is also the pre-auth fast path that stops every cold load flashing the wrong theme
    before the profile arrives. Clearing it would worsen F-089 for everyone to fix a cosmetic leak
    for a few. Decided 2026-08-04; **revisit if F-089 is fixed**, which removes the objection.
  - **Left alone deliberately: the stale production token** in the dev origin. This app never wrote
    it — it is an artifact of the dev/prod split — and having an app sweep another project's storage
    at runtime would be surprising behaviour. One-time manual clear, not code.

**A design gap the browser found, not the plan.** The sweep was first written inside `signOut()`,
which misses the case F-127 is actually about: sign out on your phone, and the laptop receives the
broadcast, redirects — and keeps your filters for whoever sits down next. It now runs on **any**
transition out of a session, deliberate or not. Only the *redirect* still distinguishes the two.

**Verified in-browser** by the `SIGNED_OUT` broadcast: 3 filter keys → **0**, `trippy-theme`
preserved, redirected to `/login?returnUrl=%2Fdashboard`. Session restored afterwards and the
dashboard re-rendered all 4 experiences, which is the evidence that `ready` was genuinely
re-established rather than left resolved against an empty cache.

**Not verified in-browser:** a true account *switch*, which needs two accounts and typed passwords.
Sign-out drives the same `userId → null` effect so the mechanism is exercised; the A→B case is
spec-only (5 specs on the helper). Recorded rather than implied.

**Disclosed:** the run deleted two of the owner's real itinerary member-filter keys from dev. That is
the feature working as designed, but it was their data.

158 specs (7 new). Lint, typecheck, build, `audit:check-ledger` green — and two specs that were
printing `NG04002` into the suite output were given a real `/login` route, since noise like that is
what hides a real failure later.

### F-151 fixed (2026-08-04, branch `db-indexes`)

`20260804162302_add_secondary_indexes.sql` — 15 indexes where there were **zero**. Applied to dev and
confirmed in the remote migration history; baseline probes 36/36 afterwards; `db:check-sync` green.

**Why the gap stayed invisible, which is the part worth remembering:** the hottest path was covered by
accident. `is_experience_member()` reads `experience_members`, whose `unique (experience_id, user_id)`
happens to index the lookup column — so RLS felt fine while everything it guarded was scanning.

**Two arguments, deliberately not collapsed into one list:**

- **9 read paths**, one per *measured* client query, column order matching the filter-then-sort the
  query actually issues. `chat_messages (experience_id, created_at)` also serves the realtime
  publication's filter, which is evaluated per change on the fastest-growing table in the schema.
- **6 delete paths** — cascade and set-null FKs, where an unindexed child makes the **parent** delete
  scan the child. Postgres does not index foreign keys automatically.

**Three of those delete-path indexes were not in the round-11 fix sketch.** Mapping every FK against
existing unique coverage found `comments (experience_id)` (cascade), `itinerary_items
(source_idea_id)` (set null, and deleting an idea is a live user action), and `notifications
(experience_id)` (set null — the deletion trigger already writes those rows, so it is present cost
rather than anticipated).

**The forcing function landed in the same commit, as the report required.**
`check-schema-sync.mjs` had no `index` pattern, so indexes were invisible to it and `schema.sql`
could have drifted on exactly the objects this finding adds. Adding the pattern immediately reported
all 15 as missing from the reference — the check working before it was satisfied. Its success line
now names `indexes`, since it had been understating its own coverage.

**Deliberately not indexed, and recorded rather than left to be rediscovered:** the ~18 `no action`
FKs to `profiles`. They are F-162's restrict-by-omission and matter only for account deletion, which
does not exist (F-129). Eighteen indexes carrying write cost for an unbuilt delete path is
speculative. The reasoning sits in both the migration and `schema.sql`, so whoever builds that flow
inherits the decision.

**Note for future index work:** plain `CREATE INDEX` only — the Supabase CLI runs migrations inside a
transaction and `CONCURRENTLY` cannot. Fine at present volumes; an index on a large hot table needs
its own migration outside a transaction.

**Handoff to `trippy-scale-auditor`:** this removes the defect, not the question. The growth curve —
`chat_messages` volume and per-change realtime filter evaluation — is still that lane's to size, and
it can now measure a schema that is indexed rather than one that is trivially slow everywhere.

### F-152 fixed (2026-08-04, branch `db-generated-types`)

`src/app/core/database.types.ts` is generated from the linked project by `npm run db:gen-types`
(`scripts/gen-types.mjs`), and the client is now `SupabaseClient<Database>`. All **7**
`as unknown as` casts are gone and two hand-written row interfaces — `ExpenseRow`, `IdeaRow` — were
deleted outright, because with a typed client the casts were their only consumers.

**Proven, not assumed.** The finding's claim was "rename a column and `typecheck` stays green while
the app breaks." Simulated exactly that — renamed `expenses.description` to `memo` in the generated
types — and got **8 type errors**, then restored to 0. That is the mechanism working.

**What typing the client immediately caught**, none of it known beforehand:

- **Every `check (x in (…))` column arrives as `string`.** This schema uses text plus check
  constraints rather than Postgres enums, so `theme_preference`, `split_method` and attendee
  `status` are all `string` at the boundary — and the app had been asserting narrower unions for
  free, invisibly, at four call sites. Narrowing now lives in `src/app/core/db-enums.ts` and
  `theme-preference.ts`, one function per column, each **falling back to the column's own default**
  so an older client meeting a newer migration's value degrades instead of breaking.
- **A provably-unprovable local pair.** `getOrCreateInviteLink` held `token` and `expires_at` as
  independent locals and narrowed only on `token`; the runtime behaviour was correct but the
  compiler could not see it. Restructured to carry the pair, which is what the guarantee actually
  is.
- **`ThemePreference` had to move** to `core/theme-preference.ts`: `theme.service` imports
  `AuthService`, and `AuthService` needed the narrowing *function*, which a shared type file avoids
  turning into an import cycle. Re-exported from the old location so existing importers are
  unaffected.

**The remaining hand-written row interfaces are no longer unchecked.** `ExperienceRow`,
`ItineraryItemRow`, `FriendshipRow` and `ProfileRow` still exist as documentation of their query
shapes — but they are now verified against the generated types by `tsc`, which is what the finding
was actually about. Disagreeing with the database is now a build failure, whether the shape is
hand-written or inferred.

**Supporting changes:** `database.types.ts` is excluded from ESLint (its style is the generator's
business, and any fix would be discarded on the next run), and `gen-types.mjs` refuses to write
output that does not contain `export type Database` — a generator that emits nothing on a bad
connection would otherwise truncate the file and let `tsc` "pass" against no types at all.

**Not done:** deriving the remaining row types from the query strings via supabase-js's `QueryData`.
It would remove the last hand-written shapes, but they are checked now, so the finding's mechanism
is closed either way and the restructuring is not worth the churn today.

158 specs, lint, typecheck, build, `db:check-sync`, `audit:check-ledger` all green.

### F-161 fixed (2026-08-04, branch `fix-long-email-signup`)

`20260804170419_truncate_display_name_fallback.sql` — `handle_new_user` now wraps its whole
`coalesce` in `left(…, 80)`. Applied to dev.

**Upgraded PLAUSIBLE → CONFIRMED first.** Round 11 filed this by reading, and left a note that a
probe would settle it. Running it was free, because a *failing* signup creates nothing:

```
status 500
{"code":"23514","message":"new row for relation \"profiles\" violates check
 constraint \"profiles_display_name_length\""}
```

A 94-character address, HTTP **500**, no account created — on the one flow with no signed-in user to
show an error to. The probe lives at
`audit/probes/archive/code/2026-08-04-f161-long-email-signup.mjs` and is written to be re-runnable:
it asserts signup *succeeds*, so it fails while the bug exists and passes once fixed. Same test
before and after — `deny` → `allow`.

**The fix is wider than the finding.** Round 11 named only the email fallback, but the *metadata*
branch is unbounded too: the signup form caps that field at 80, a direct API signup does not. The
truncation wraps the whole `coalesce`, so both paths are covered.

**It changes nothing that currently works.** `left()` on a value already inside the limit returns it
unchanged, so every successful signup produces a byte-identical `display_name`. Only the broken case
behaves differently. Verified the stored row rather than trusting the absence of an error: the
resulting `display_name` is exactly 80 characters.

**A process note worth keeping.** The probe was re-run before the migration had been pushed and
failed identically — and the first check of `db:status` appeared to show it applied, because a bare
grep matched the *local* column. `{"local":"…","remote":""}` is the thing to read. The probe and the
migration state agreeing is itself evidence the probe measures the live database rather than
anything cached.

**Left open, and adjacent rather than the same bug:** an empty-string `display_name` still passes the
length check (F-138), and a raw email as a display name is still shown to every co-member (F-124,
closed for app signups by collecting a name at registration).

**Owner cleanup:** delete dev auth user
`f161-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx@trippy.local`.
The two pre-fix runs created nothing; only the passing run leaves a row.

Baseline probes 36/36 afterwards, `db:check-sync` green.

---

## Round 12 — scale lane — `2026-08-04-scale.md`

First run of `trippy-scale-auditor`. Full run at `f7deea2`. Report:
`audit/reports/scale/2026-08-04-scale.md`. The instrument: a 20-probe volume suite
(`audit/probes/archive/scale/2026-08-04-scale-volume.mjs`, 20/20) that generated 5,000 chat
messages, 500 media rows, 100 expenses and 200 experiences in scratch experiences on dev, measured
the client's exact query shapes against them, and deleted everything it made (verified by its own
final probe); the 36-probe baseline was green afterwards. Supabase free-tier limits and auth email
rate limits were fetched from the live pricing page and docs during the run rather than remembered.
Headline: the indexed database is fine at volume (chat backfill at 5,000 rows: 413ms against a
318ms RTT baseline) — what breaks is the two edges: PostgREST's silent 1,000-row cap on the
unpaginated fetches, and full-resolution photos against the free tier's 1 GB storage / 5 GB egress.

| ID | Ref | Sev | Auditor | Finding | Where | Status | Last verified |
|---|---|---|---|---|---|---|---|
| F-163 | H1 | HIGH | scale | Every list query is unpaginated and PostgREST silently caps it at 1,000 rows: the chat backfill (ascending) returns the **oldest** 1,000 and drops the newest on every load with no error — measured `rows=1000 of 5000, first="msg 0", last="msg 999"`; an active trip crosses 1,000 messages in 3–10 days. Timeline gets the survivable direction (newest 1,000) | `src/app/experiences/experience-chat.store.ts:62-66`, `timeline-photo.store.ts:78-83` + every sibling list query (zero `.range()`, one `.limit(1)` in the client) | fixed | 2026-08-04 |
| F-164 | H2 | HIGH | scale | Photos are stored and served at full upload resolution (no downscale, no thumbnails; transformations not in the free plan): one modeled trip ≈ 630 MB, so free storage (1 GB) holds ~1.5 trips and one group viewing its own timeline once ≈ 5 GB — the whole month's free egress. First cost ceiling by an order of magnitude | `timeline-photo.store.ts:147-149` (original file uploaded), `timeline-tab.component.html:12` (full-res into a ~130px grid cell) | fixed | 2026-08-04 |
| F-165 | M1 | MEDIUM | scale | Every store refresh re-signs every photo URL and a re-signed URL differs (probed: two signings 1.1s apart), so tab entry / `visibilitychange` busts the browser cache and re-downloads the whole visible timeline at full resolution — multiplying F-164's egress by repeat visits. Signing itself is cheap (500 URLs in one 364ms request), answering round 11's TTL handoff | `timeline-photo.store.ts:98-103` via `refresh()` wiring at `tabs/timeline-tab.component.ts:17`, `experience-detail.component.ts:223-226,236` | fixed | 2026-08-04 |
| F-166 | H3 | HIGH | scale | Production can onboard at most **2 users per hour**: signup confirmations on, no custom SMTP, and the built-in sender's project-wide cap is 2 emails/hour (signup + recover + email change combined; only custom SMTP raises it) — an 8-person group takes 4 hours, a 400-signup launch over a week, and a password-reset storm shares the same bucket | Supabase built-in email provider (docs read 2026-08-04); consumed by `src/app/core/auth.service.ts` signup/reset paths | fixed | 2026-08-04 |
| F-167 | L1 | LOW | scale | Photo upload is a serial two-requests-per-file loop — 50 photos ≈ 100 sequential round trips (~2.5 min modeled at 3 MB/photo on 10 Mbps) under one "Uploading…" label; the media rows could be one bulk insert (a 500-row insert measured 438ms) | `timeline-photo.store.ts:138-165` | fixed | 2026-08-04 |

### Follow-up filed during the F-166 fix (2026-08-04, branch `resend-smtp`)

Not from a lane run — surfaced while configuring the fix for F-166. Custom SMTP was set up on
production (Resend, `itrippy.net` verified), which removed the 2-emails/hour ceiling F-166 named, so
that row is `fixed`. Configuring it exposed a distinct, separate problem, filed rather than folded
into the fix note so it stays tracked:

| ID | Ref | Sev | Auditor | Finding | Where | Status | Last verified |
|---|---|---|---|---|---|---|---|
| F-168 | — | MEDIUM | prod | Production confirmation/reset emails deliver but land in **spam** — a deliverability tune (DMARC record, SPF/DKIM alignment, sender-domain warmup), not a throughput problem. A confirmation email in spam is nearly as blocking to onboarding as no email, so this is a launch-readiness item, deferred by the owner 2026-08-04. **First live data point 2026-08-04**: the first real production signup's confirmation arrived in a Gmail **inbox**. One recipient, one provider, one day — encouraging, not closing. The measurable half is unchanged and re-measured by the round-15 production lane: DKIM present and aligned, SPF present on the Resend return-path, **`_dmarc.itrippy.net` still ENOTFOUND** | Resend + DNS for `itrippy.net`; production project SMTP config | open | 2026-08-04 |

Belongs to the production lane (email deliverability is its territory) and is its to verify when it
runs; recorded here as a known open item, not a lane finding.

Notes on round 12:

- **F-163 is the one to fix**, and the measurement contains its own fix budget: the paged shape
  (`descending, limit 50`) measured **281ms / 16.3KB** against the current shape's
  **413ms / 313KB-and-silently-truncated**. The store's merge-by-id already tolerates partial
  windows, so the refactor is small (handoff to `trippy-code-auditor` noted in the report).
- **F-166 is the first ceiling chronologically** — hit at user number 3 in any hour the day
  production opens — while **F-164 is the first cost ceiling** (~1.5 trips on free tier). The
  report's ceiling table is the artifact; its one-line answer: email stops a launch, then photos
  stop being affordable at 1–2 active trips, and everything else (realtime ~25–50 groups, database
  ~never) is 25–50× further out.
- **Deliberately not filed:** growth-without-pruning rows for `notifications`, `chat_messages`
  and `deleted_comments` — already owned by F-143, F-146 and the `ACCEPTED.md` retention entry
  respectively; the scale view (hundreds-of-bytes rows against a 500 MB database, years out) is
  recorded in the report's INFO section rather than duplicated as new IDs. Likewise the
  per-page request budget (dashboard 4–5, experience page 9–10 requests) is a table in the report,
  not a finding: API requests are unlimited on every Supabase plan, so the count is a
  latency/egress fact, and its worst term is already F-126.
- **Clean at volume, stated positively:** dashboard select at 203 experiences 194ms / 93.6KB;
  expenses at 100 rows 135ms / 33.2KB; bulk insert of 200 experiences (trigger per row) 189ms;
  realtime delivery at a 5,000-row table 555–683ms including insert RTT; production bundle
  550.98 kB initial vs a 600 kB warn budget. The round-11 indexes hold under generated volume —
  F-151's `last verified` refreshed above by measurement rather than reading.
- **Handoff worth a probe next collab round:** in a fresh-channel test the *first*
  post-`SUBSCRIBED` insert was never delivered (1 of 3 lost); F-111's backfill masks it only on
  the next reconnect.
- Dev writes disclosed per operating rule 2: everything this run created was deleted (202 scratch
  experiences and all cascaded rows; 5 storage files removed first; final probe verified
  `experience count back to 1, scratch storage folder empty`; the deletion trigger wrote zero
  notifications because the deleter was each scratch experience's only member). Not cleanable: the
  baseline suite's usual one `deleted_comments` archive row.

### Regression pass, round 12 (scale lane)

First run; the lane owns no prior rows. Adjacent rows re-verified by measurement:

| ID | Re-verified how | Result |
|---|---|---|
| F-151 | measured, not read: chat 5,000 rows → 413ms; timeline 500 → 346ms; dashboard 203 → 194ms; expenses 100 → 135ms (all vs 318ms RTT baseline) | holds under generated volume |
| F-113 | read `RefreshGate` + all four `refresh()` wirings; request cost quantified in the report's budget table | holds (its signing interaction is the new F-165) |

### F-163 fixed (2026-08-04, branch `chat-timeline-pagination`)

Chat and the photo timeline are paginated: a newest-first page of `PAGE_SIZE` (50) with a "load
earlier / load more" affordance, sharing one helper (`page-query.ts`). The scope was chat + timeline
only — the decision to leave `expenses`/`itinerary`/`ideas` unpaginated is recorded in `ACCEPTED.md`,
because their realistic volumes are two orders of magnitude under the cap.

**Verified against the exact volume the finding measured.** Generated a scratch experience with
**1,050 messages** (owned by the audit user, session injected into the browser via the SDK rather
than a typed password; the experience deleted afterward, cascading all messages — confirmed 0
remaining):

| | old behaviour | measured after fix |
|---|---|---|
| initial load | 1,000 rows, **oldest** (msg 0000–0999), newest silently dropped | **50 rows, newest** (msg 1000–1049) |
| reload | same days-old window every time | msg 1000–1049 again, msg 0 never touched |
| load earlier | n/a | +50 rows, and the anchored message moved **0 px** in the viewport |

The 0-px anchor movement is the part worth calling out: prepending older messages grows the list
*above* the viewport, and without compensation the content jumps down by that height. The component
captures `scrollHeight` before the prepend and restores the delta after — verified, not assumed.

**Two subtleties the sketch didn't name, both handled:**

- **The reconnect backfill must not re-enable "load earlier."** F-111 re-runs the newest-window
  fetch on every reconnect; naively re-deriving `hasOlder` from a newest-only window would wrongly
  offer "load earlier" after the user had already paged to the top. The older-boundary state is set
  only on the *first* load (empty-list check) and left alone on backfills. Spec-covered.
- **The cursor is the raw DB `created_at` string, never a `Date`.** Postgres has microsecond
  precision, JS `Date` milliseconds; a Date-derived `.lt()` cursor would skip or double-count a
  boundary row. Both stores track the raw string.

**The reconnect gap this accepts:** if more than 50 messages arrive during a single disconnect, the
backfill's newest page misses the middle until a manual "load earlier". A long drop on a very active
chat; cheaper to accept with a comment than to reconcile.

**Timeline note:** a refresh (tab re-entry) collapses any loaded-older pages back to the newest
window, which is also what re-signs the newest URLs. For a photo grid, losing scroll depth on a tab
switch is minor, and it keeps the re-sign cost bounded to one page.

168 specs (10 new: the `fetchPage` core and the chat backfill/cursor subtleties). Lint, typecheck,
build, `audit:check-ledger` green. The round-12 scale probe's `rows=1000 of 5000` measurement is now
`50` for the client shape.

---

## Round 13 — production lane — `2026-08-04-production.md`

First run of `trippy-production-auditor`, the last of the nine lanes to run. Full run at `248009e`.
Report: `audit/reports/production/2026-08-04-production.md`. The instruments: production's
migration state **measured by relinking** (`db:link:prod` → `db:status` → `db:link:dev`, read-only,
link restored), DNS resolution of `itrippy.net`'s mail records
(`audit/probes/archive/production/2026-08-04-f168-deliverability-dns.mjs`), the GitHub
branch-protection API, `npm audit --omit=dev` (0 vulnerabilities), `db:which`/`db:push:dry`/
`db:check-sync` (all green), and the live Supabase pricing/backup docs fetched during the run.
No dev or production rows were created, and no mail was sent. Headline: the unrecoverable-incident
surface — **no backups anywhere, no restore ever rehearsed, storage objects outside database
backups on every plan** — plus production sitting 2 migrations behind dev with nothing to notice,
and a legal surface of exactly zero documents.

| ID | Ref | Sev | Auditor | Finding | Where | Status | Last verified |
|---|---|---|---|---|---|---|---|
| F-169 | H1 | MEDIUM | prod | No data-durability story: no backups on the (apparently free) production plan, no restore ever rehearsed, storage objects excluded from DB backups on **any** plan, and none of it recorded in the repo. **Re-graded HIGH → CRITICAL 2026-08-04** on the condition this row itself named — production reopened, `disable_signup: false` measured, and it holds real user data, so an unrecoverable loss has unbounded cost. **Re-graded CRITICAL → HIGH 2026-08-05:** `npm run db:backup` now takes a verified pg_dump of production's public/auth/storage schemas with a row-count manifest, and `npm run db:restore:rehearse` **passed against the real first dump** — restored into dev, all 21 table counts matched, dev round-tripped to its pre-state, `db:check-live` green after. The rehearsal's first run caught a silent data-loss mode (identities restored before users, FK discarded every row, exit 0) — the "never rehearsed" clause was load-bearing. **Re-graded HIGH → MEDIUM 2026-08-05 (same day), on the condition that grade named:** the mirror's download path had never moved a real object, so the photos were the untested half. Production then acquired its first media, and the pre-flight backup before the F-150 migration push captured it — 2 objects (a photo and its thumbnail), mirrored to disk and byte-verified as a real JPEG (`FF D8 FF E0`), with the next run correctly reporting them `unchanged`. Every claimed capability has now executed against real production data: dump, verify, manifest, restore, round-trip, and photo download. What keeps it open at MEDIUM: **no offsite copy** — every backup lives on one laptop, which survives a bad script but not a dead disk or a stolen one, and the folder holds production emails, bcrypt hashes and users' photos; **no automation**, so durability equals whoever remembers to run it (manual by decision); and **restores log every user out**, since sessions are deliberately not restored. Closing this means choosing an offsite destination and encrypting what goes there. See `CLAUDE.md` "Backups and restore" | `scripts/db-backup.mjs`, `scripts/db-restore-rehearse.mjs`, `scripts/backup-common.mjs`; CLAUDE.md "Backups and restore (F-169)" | open | 2026-08-05 |
| F-170 | M1 | HIGH | prod | Production is 2 migrations behind dev and nothing notices — no check enforces parity. Live half closed the same day (see below); **re-graded MEDIUM → HIGH 2026-08-04** because hosting changed what the structural half costs: `netlify.toml` deploys the client from `main` on push while migrations are pushed by hand, so the two halves of one change ship in the unsafe order with nothing enforcing it, and every migration is forward-only. ~~Concretely today: the repo holds **22** migrations … and production's migration state **could not be measured**~~ — **that clause is void (F-205)**, and it was the part that made this read as urgent. Measured 2026-08-05: `supabase projects list` succeeds, and production reported **25 local / 25 remote, identical to dev**, including the reactions migration the clause worried was missing behind the live bundle's DELETE call. As of 2026-08-07 the repo holds **37** and parity is again **unmeasured** — 12 migrations later, with at least two (F-234's ceiling, F-192's avatar narrowing) deliberately dev-only pending the Sunday push. The structural half is untouched and is the whole finding: nothing *enforces* parity, the client deploys itself from `main` while migrations go by hand, and every migration is forward-only | production `mbbgexgpxcljjukjkgav` migration history; `netlify.toml`; live `https://itrippy.net/chunk-A5A34LZE.js` | open | 2026-08-04 |
| F-171 | M2 | MEDIUM | prod | Nothing watches production. **Partly answered 2026-08-04** by `.github/workflows/uptime.yml` (15-minute cron; its Supabase step was broken from the moment it shipped and was fixed in `9b9ff56` — re-measured correct: `/auth/v1/health` is 401 without an `apikey`, 200 with the publishable key). **Stays MEDIUM, does not close**, because what shipped answers a different question: three of four steps cannot fail while the origin resolves — `<app-root>` is in `index.html` whether or not the app boots (it would have stayed green through the hour-long unstyled outage), the CSP step greps for the header's presence not its content, GoTrue's `/health` never touches Postgres (`/rest/v1` is unprobed), and the deep-route step asserts a 200 that *every* path returns (F-181). And the alert is a failed-run email, so not-running reads as healthy: private repo, GitHub Free's 2,000 Actions minutes/month, ~2,880 scheduled runs/month before CI, plus GitHub's documented dropping of queued cron jobs at high load. Free-tier log retention of 1 day is unchanged | `.github/workflows/uptime.yml`; client half is F-180 | open | 2026-08-04 |
| F-172 | M3 | HIGH | prod | The legal surface is zero: no privacy policy, no ToS, no data-export path — for an app holding photos, emails, location text and payment handles, with third-party egress to Nominatim and payment providers; deletion-flow absence is F-129/F-162, this row is the policy/ToS/export surface. **Fixed 2026-08-06**: unguarded `/privacy` and `/terms` routes (`src/app/legal/`), linked from welcome, login, signup (agree-to-terms line), and profile; both pages name `privacy@itrippy.net` as the export/deletion request path (manual fulfilment — self-serve export deliberately not built, see F-196's warning about export-as-definer-RPC). Policy discloses Supabase/Netlify/Resend/OSM egress, the payment-link note contents, the `deleted_comments` retention story, and localStorage sessions. Two things pending outside the repo: the pages reach production only when the deploy freeze lifts, and the `privacy@itrippy.net` forward still needs creating at Squarespace — until both, the *hosted*-policy condition in `docs/auth-roadmap.md` D2 stays unmet | `src/app/app.routes.ts` (`/privacy`, `/terms`); `src/app/legal/privacy.component.html`, `terms.component.html` | fixed | 2026-08-06 |
| F-173 | L1 | LOW | prod | No abuse ceiling beyond auth: the only storage bounds are per-object (15 MB media / 5 MB avatars), so one member — or one buggy retry loop — can fill the shared bucket and exhaust the app-wide quota; PostgREST writes are unmetered | `supabase/schema.sql` (`storage.buckets` inserts), media INSERT policy (membership only) | open | 2026-08-04 |
| F-174 | L2 | LOW | prod | Interrupted photo operations leave unreconciled states nothing lists or repairs: upload (object→row) orphans a quota-consuming invisible file until the *experience* is deleted; delete (object→row, ordering forced by the storage RLS lookup) can leave a ghost `media` row rendering a broken image forever | `timeline-photo.store.ts:232-249`, `photo-detail.component.ts:456-466`, sweep at `experience.service.ts:273-301` | open | 2026-08-04 |
| F-175 | I1 | MEDIUM | prod | `main` cannot be protected on the current GitHub plan (API: 403 "Upgrade to GitHub Pro or make this repository public"), CI is advisory, and no release is ever tagged. **Re-graded INFO → MEDIUM 2026-08-04** on the trigger this row named — deploys now track `main`. Netlify builds independently of GitHub Actions and its command is `npm run build` alone, so lint, typecheck, `db:check-sync`, `audit:check-ledger`, `test:scripts` and the spec suite are advisory *with respect to what reaches users*: a red CI run and a green production deploy can coexist. Netlify's publish-a-previous-deploy rollback is good and is written down nowhere; it is also not the story for a migration (F-170) and re-breaks sessions per F-181 | GitHub repo `nvaline/trippy` (private, confirmed by an unauthenticated 404); `netlify.toml`; `.github/workflows/ci.yml`; `git tag` empty | open | 2026-08-04 |

Notes on round 13:

- **F-169 is the one to fix**, and its severity is graded honestly rather than reflexively:
  production holds zero user data *by design*, so nothing can be lost today — HIGH now, CRITICAL
  the day the first real user exists, because an unrecoverable loss has unbounded cost. The two
  platform facts that shape the fix, quoted from docs fetched during the run: automatic daily
  backups exist for **Pro plans and above** (free tier is told to `db dump` itself — which this
  machine cannot do, no Docker), and on every plan *"Database backups do not include objects you
  store via the Storage API"* — so the photos need their own copy strategy even after a Pro
  upgrade.
- **F-170's immediate half is a ten-minute owner action** (`db:link:prod` → `db:push:dry` → push →
  relink, per CLAUDE.md's confirm-first rule); the row stays `open` until the push happens *and*
  something structural exists — the report sketches a CI job (`supabase migration list` against
  both refs on a `SUPABASE_ACCESS_TOKEN` secret) so parity becomes a check instead of a memory.
  The drift is 24 hours old and was found by measurement, not by anything the process itself
  raised — that is the finding.
- **F-168 verified to the limit of this run's rules** (its canonical row stays in the round-12
  follow-up table, `open`): the DNS half is now **measured** — DKIM and SPF present and aligned,
  `_dmarc.itrippy.net` **ENOTFOUND** (probe archived at
  `audit/probes/archive/production/2026-08-04-f168-deliverability-dns.mjs`) — on a domain whose
  zone SOA serial is 1. The placement half needs an owner-run production send to a seed inbox,
  which creates rows and sends mail and was therefore not done. Smallest unblock: publish a
  `p=none` DMARC record, then re-test.
- **The structural observation the launch-blocker table exists for:** five of the seven
  must-have-before-any-real-user items (schema parity, backups, error-monitoring wiring, DMARC,
  legal drafting) are **not blocked on the hosting decision** — only the origin-dependent bundle
  (Site URL, sign-in re-enable, CSP/rewrite, deploy pipeline) actually waits for it. F-044's
  monitoring half in particular needs no host: an error-reporting DSN works from any origin, and
  `app-error-handler.ts` was explicitly built as the single named place to receive it.
- **Stated positively rather than filed:** dependency surface clean (`npm audit --omit=dev` 0
  vulnerabilities, lockfile + `npm ci` pin CI); secret hygiene clean (publishable keys only, per
  `ACCEPTED.md`; `.env.audit` gitignored; nothing would need rotating if the repo went public);
  environment separation works as documented (`db:which`, `db:push:dry` with both markers,
  `fileReplacements` verified); the payment surface has not drifted toward handling funds
  (`payment-links.ts` still a pure string builder).
- **Nothing regressed.** F-044 re-verified still open (`console.error` only); F-166's fix is
  corroborated by the live Resend DNS records; F-118 unchanged (not re-measured — the `verify`
  probes are the auth lane's instrument).

### F-170's live half closed (2026-08-04, same day as the finding)

The two pending migrations were pushed to production by the owner (dry-run previewed first, exactly
the two expected files) and re-verified by `db:status`: both now show a matching `remote` — **19/19
on both projects**. That closes the finding's live consequence: the F-161 signup-500 and the missing
indexes are no longer production-only gaps, and F-151/F-161's `fixed` statuses are true of both
projects again.

**F-170 stays `open` for its structural half**: nothing but memory enforces parity, and this drift
accumulated in under a day. The fix it names — a parity check, or at minimum a documented
push-to-both workflow step — has not been built.

---

## Open items carried into round 12

Auth-lane rows refreshed 2026-08-03 by round 9; feature-lane rows added/refreshed 2026-08-03 by
round 10; code-lane rows added 2026-08-03 by round 11, which also re-verified 14 pre-split `fixed`
rows (nothing regressed); other lanes' rows are unchanged from the previous revision of this table.

Corrected 2026-08-03 by the auth lane: an earlier version listed the round-5, -6 and -7
blocks as wholly `open` when most of them had been fixed the same day by the branches recorded
above — 14 of the 15 round-5 rows, three of the four round-6 HIGHs, and three of the round-7 rows.
Statuses below match the per-round tables.

| ID | Sev | Summary | Blocked on |
|---|---|---|---|
| F-118 | CRITICAL | **Closed 2026-08-04 — canonical status is `fixed`.** Production Site URL was `http://localhost:3000`, parked on `https://sign-in-disabled.invalid` 2026-08-03, and flipped to `https://itrippy.net` when hosting shipped; re-measured by the round-14 auth lane. The crafted-`redirect_to` residual it never covered lives on as F-134, now HIGH | nothing — the host decision it waited on was made |
| F-132 | HIGH | ~~Saving your profile after signing in deletes your payment handles.~~ **Fixed 2026-08-03**, branch `auth-phase4-retirement` — see the fixes section above | — |
| F-130 / F-131 | HIGH | ~~`/reset-password` and `updatePassword` both act on whatever session is live~~ **Fixed 2026-08-03** (`auth-r9-highs`). F-131 half accepted: revocation latency, see `ACCEPTED.md` | — |
| F-133 | HIGH | ~~Password reset says "Try again" when the send has permanently failed, and the failure discloses that the account exists~~ **Fixed 2026-08-03** (`auth-r9-reset-errors`). Residual: a timing side-channel the client cannot close — and one this round could not reproduce | — |
| F-134 | HIGH | Redirect boundary admits every loopback IP literal on both projects, on any scheme/port/path, regardless of Site URL or allow-list. Cause **confirmed 2026-08-03**: server-side Supabase behaviour, not configuration. **Re-graded MEDIUM → HIGH 2026-08-04** — production reopened with real users and a working sender, which is exactly the condition round 9 said would make it live. **That decision was taken 2026-08-07: accepted** (canonical row, line 911; `ACCEPTED.md`) once the upstream source showed no switch exists to disable it | decided — the platform behaviour is accepted, its consequences are not; F-179 carries the monitoring half |
| F-135, F-137, F-138, F-139 | MEDIUM/LOW | The remaining round-9 rows. **F-136 fixed 2026-08-03** with F-133; **F-139 re-graded INFO → MEDIUM 2026-08-04** when production reopened | an auth pass |
| F-121 / F-122 | HIGH/MEDIUM | ~~No reaction to session loss, and an expired session reading as "Try again"~~ **Fixed 2026-08-04** (`auth-session-loss`) — one interception point, verified in-browser on the child-route case `authGuard` could not reach | — |
| F-123, F-124, F-126, F-128, F-129 | MEDIUM/LOW/INFO | The rest of the round-8 rows, all still `open` and all re-verified in round 9. **F-127 fixed 2026-08-04** with F-153. **F-123 should drop to LOW** — round 9 re-graded it and warned against the obvious fix (do not switch `signOut` to `scope: 'local'`; the real defect was F-131, now fixed). That re-grade has not been applied | an auth pass |
| F-114 / F-115 / F-116 / F-117 | MEDIUM/LOW | The collab-lane round-7 rows still `open` — F-111, F-112 and F-113 were **fixed** in `collab-round7-fixes`. F-116 and F-117 are each under ten lines | a collab pass; F-115 needs a decision about ghost pages |
| F-086 … F-089, F-091 … F-110 | MEDIUM/LOW/INFO | The ux-lane round-6 rows still `open` — F-083, F-084, F-085 and F-090 were **fixed** in `ux-round6-highs`. F-086 (nothing writes `cover_photo_url`) is the trust one | a UX pass; F-102 needs real design time |
| F-082 | INFO | The `is_experience_member`/`is_experience_admin` revoke/grant pair — the only round-5 row still `open`; the other **fourteen** (F-068 … F-081) were fixed in `docs-truth-fixes` | `trippy-auditor`'s call; needs a read-path exercise, not a probe |
| F-054 | LOW | `notifications` UPDATE pins only `recipient_id` | **now fixed** (2026-08-05, with F-143) — it waited for the notifications UI, and was closed by the same migration that built it |
| F-043 | LOW | Zoneless flip not made | a decision, not work |
| F-044 | LOW | **Closed 2026-08-04 — canonical status is `fixed`.** Host chosen (Netlify), SPA rewrite and CSP shipped in `public/` and verified live. Its console-only-monitoring clause carries on as F-180 | nothing — the host decision it waited on was made |
| F-064 | — | Comment/media UPDATE and `delete_comment` membership re-check: **fixed** 2026-08-03 in `collab-round7-fixes` (`20260803234212_require_membership_for_content_writes.sql`) | nothing — listed only because the previous table still called it open |
| F-027 / F-045 | INFO | **Obsolete as rows** — decomposed by round 10 into F-141 (reactions, HIGH) and F-143 (notifications, MEDIUM). Payment deep-links (MVP 4) shipped 2026-08-03; `documents` was cut and its table dropped | — |
| F-140 … F-150 | HIGH…INFO | The round-10 feature-lane rows. **F-141 (reactions) fixed 2026-08-05** — see the fixes section above; **video (F-140) is now the only unfinished half of MVP item 2** and the one to take first. F-142…F-145 are the edit/roster/notification gaps; F-146…F-150 the LOW/INFO tail | product decisions; F-140 next |
| F-154 … F-160, F-162 | MEDIUM…INFO | The round-11 code-lane rows still `open`. **F-151 (indexes), F-152 (untyped boundary) and F-161 (long-email signup) all fixed 2026-08-04.** F-155 (write-path error policy stops at 7 of 10 call sites) is the largest remaining — same class as F-122, which was closed on the auth side only | a stores pass for F-155 |
| F-028 / F-046 | INFO | **Obsolete as rows** — decomposed by round 10: experiences UPDATE → F-142, itinerary UPDATE → F-145; the rest decided (`ACCEPTED.md`) or resolved (`accept_friend_request`) | — |
| F-029 / F-047 | INFO | **Obsolete as rows** — decomposed by round 10 into F-144 (roster: leave/removal/roles, MEDIUM) and F-145 (item editing, MEDIUM) | — |
| F-056 | INFO | Timeline ordered by upload time, not capture time — also blocks the photo↔day edge in F-149 | nobody has asked |
| F-065 / F-066 | INFO | Blank comment bodies, no comment realtime. F-066's INFO grading understates it. (**F-067 left this group 2026-08-07** — the caption now names the timeline tile as well as rendering on the detail page; its canonical row is `fixed`) | nobody has asked |

The old note that "the Supabase auth redirect allow-lists have no `/**` path wildcard and no
production origin" is **retired as misleading**. Both halves are still true and the conclusion drawn
from them was wrong: the Site URL's origin admits every path on it by itself, so deep links work on
dev, and production's problem is not a missing allow-list entry but a Site URL of
`http://localhost:3000`. See F-118 and F-125. The "CI has never run on an actual runner" caveat
remains retired: verified 2026-08-02 on PR #1, both jobs (`verify`, `timezone-check`) pass on
GitHub Actions for `push` and `pull_request`.

---

## Photo pipeline fixes — F-164 / F-165 / F-167 (2026-08-04, branch `photo-signed-url-cache`)

Not an audit round: the three open scale-lane photo findings, taken as one piece of work because
they compound. Four commits, each independently shippable. Spec count 168 → **209**; `lint`,
`typecheck`, `db:check-sync` and `audit:check-ledger` green throughout; dev at **20/20** migrations.

**The headline number, measured on one photo through the real UI rather than modelled:** what the
timeline grid downloads per photo went **712,725 B → 20,034 B**, a 35× cut. Against the scale
report's own model (8 members viewing a 210-photo trip once ≈ 5.0 GB, the whole monthly free
egress) that becomes ~145 MB, and free-tier storage goes from ~1.5 trips to ~24.

### F-165 fixed (`69afd74`)

`SignedUrlCache`, root-provided, caching by storage path and re-signing only past half the 12-hour
TTL. The point is URL *stability*, not saving the signing call: a re-signed URL is a different
string, so every `<img [src]>` changed on refresh and the browser cache was bypassed.

**Verified in-browser, not just by spec.** A real Timeline → Chat → Timeline round-trip spaced past
the `RefreshGate` window: the `media` select fired (`limit=51`, so the refresh genuinely ran), the
`<img src>` was byte-identical token and all, and **zero** `createSignedUrls` calls and zero storage
GETs appeared in the network log. The refresh happening while the signing does not is precisely the
split the finding described.

Root-provided rather than store-owned because `PhotoDetailComponent` is a sibling route that can
inject neither the store nor `ExperienceContext` — so it also stops double-signing an object the
grid already holds. It clears on user change (`clearOnUserChange`): a signed URL is a bearer
capability that outlives sign-out, the F-153/F-127 class.

`downloadPhoto()` deliberately still signs directly — `{ download: true }` is a different URL for
the same object, and caching it under the path key would hand the `<img>` a downloading URL.

### F-164 fixed (`3957763` downscale, `3308abf` thumbnails)

1600px/q0.80 for the photo page, 400px/q0.75 for the grid, both written at upload. Constants chosen
by comparing 1:1 crops of a 4032×3024 photo at q0.70/q0.80/q0.85 — q0.80 is indistinguishable from
q0.85 at 1:1 and 34 KB smaller, with headroom kept for high-frequency detail the comparison shot
lacked. Output size tracks output dimensions rather than source size, so a 3 MB phone photo lands at
the same ~175 KB as a 700 KB one: ~17× against real phone photos, not the 4× the test source showed.

**The plan was wrong that this was client-only, and the error would have shipped a permanent
orphan.** The uploader's storage DELETE policy matched `storage.objects.name` against
`media.storage_path` only, so a thumbnail matched no `media` row and its own uploader could not
delete it — every deleted photo would have stranded an undeletable, quota-consuming object.
Migration `20260804202538_media_thumbnails.sql` adds nullable `thumb_path` and widens the policy to
accept either column. Verified by attempting it: upload produced two objects, delete removed both.

`thumb_path` is nullable with **no backfill** — rows predating thumbnails fall back to
`storage_path`, confirmed live against the two such rows in dev.

Two things landed better than planned. **EXIF is stripped**, including GPS: phone photos carry the
coordinates of wherever they were taken and those were reaching storage — spec-pinned, marker
present before and absent after. And the re-encode bakes in EXIF **orientation**, spec-pinned with a
hand-built orientation-tagged JPEG (600×800 tagged "rotate 90° CW" → 400×300 with the colour band
correctly moved from top edge to right edge).

### F-167 fixed (`ad16caa`)

Files run 3-wide through `mapWithConcurrency`, rows go in one insert, and partial success is real:
each file reports its own outcome, successes are inserted, and the message says how many were
skipped / unopenable / failed. Previously any single failure threw, abandoned the batch, orphaned
whatever had already uploaded, and told the user "couldn't upload one or more photos" even when most
had worked.

Concurrency is 3 rather than higher because each in-flight file holds a decoded bitmap (~48 MB for a
12MP photo) and phones are the primary device. Verified with a six-file batch: the label stepped
`0/6 → 2/6 → … → 6/6`, all six landed with thumbnails via one insert.

### The Web Worker that was proposed and then measured away

The plan called for moving the downscale into a worker, on a reading of ~300 ms per photo. That
number was `performance.now()` around an **awaited** call — wall clock, which swallowed Chrome's
off-thread decode/resize/encode. Measured against a 6 ms idle baseline, the pipeline blocks the main
thread for **54–71 ms** per photo. The worker was dropped: a second tsconfig, a message protocol, a
fallback path and untestable plumbing, to remove blocks already interleaved with network I/O. The
six-file progress counter repainting every tick is the confirmation.

Recorded because the mistake is reusable: a wall-clock timing around an async browser API is not a
main-thread cost, and this repo's own performance notes should not be read as if it were.

A second correction of the same kind: EXIF orientation was flagged in the plan as a near-certain
regression (sideways portrait photos). Chrome 150's `createImageBitmap` already defaults to
`from-image` — verified against a hand-built tagged JPEG, where the default, the explicit option and
the `<img>` tag all agreed. The explicit option stays, for older Safari/Firefox and for intent, but
the hazard was overstated.

### Notes on adjacent open findings (status unchanged)

| ID | note |
|---|---|
| F-147 | Materially improved, **not closed**. Through the app, HEIC is now transcoded to JPEG on Safari (where it decodes) and explicitly refused elsewhere with a message, instead of uploading "successfully" and rendering broken. The bucket's `allowed_mime_types` still lists `image/heic`, so a direct API upload can still store one — that half is untouched |
| F-174 | The orphan surface **grew**: a photo is now two objects, so an interrupted upload can strand a thumbnail as well. Bounded by the same sweep, and the row's reconciliation gap is unchanged in kind |
| F-170 | Its open half is worse than filed — see F-178. Both projects sat at matching migration history while holding objects the migrations never declared, so a parity check comparing migration *lists* would have passed all day |

### New findings from this work

Filed against the lane that owns the subject matter; all three were found while pushing the
thumbnails migration, not by a lane's own pass.

| ID | Ref | Sev | Auditor | Finding | Where | Status | Last verified |
|---|---|---|---|---|---|---|---|
| F-176 | — | MEDIUM | code | Dev's `media` table carried a `thumb_path` column that no migration declared, `schema.sql` never mentioned, and the committed `database.types.ts` did not contain — a hand-applied change, discovered only because a migration adding the same column failed with `42701`. The exact workflow `CLAUDE.md` says never to return to ("hand-applied with no record… nothing could have detected that") | dev `iyajwrexifaeqqnkepvy`, `public.media`; reconciled by the `media_thumbnails` migration | fixed | 2026-08-04 |
| F-177 | — | MEDIUM | prod | Production's `itinerary_item_attendees.invited_by` has a **DEFAULT** that no migration declares and dev does not have — the repo declares `not null references profiles (id)` with no default, which dev matches and production does not. The two databases have drifted from the repo in *opposite* directions. **Measured 2026-08-04**: the default is `auth.uid()`, column `not null`. Benign and in fact unreachable — every insert supplies `invited_by` explicitly (three sites in `itinerary.store.ts`, plus `handle_new_itinerary_item()`), and both insert policies pin `invited_by = auth.uid()`, exactly what the default produced. Drift, not a defect. Migration `drop_invited_by_default` removes it, restoring the outlier to what the repo declares and dev already matched — applied to both projects 2026-08-04 (21/21 each), after which a full type-level diff of the two **live** schemas returns nothing | production `mbbgexgpxcljjukjkgav`, `public.itinerary_item_attendees`; `information_schema.columns` read in the production SQL editor, after `supabase gen types --linked` showed Insert optional on prod and required on dev | fixed | 2026-08-04 |
| F-178 | — | MEDIUM | code | **Nothing compares the declared schema against a live database.** `db:check-sync` compares `schema.sql` to the migrations; `tsc` compares client code to the generated types; neither reads a database, and `db:status` compares only migration *lists*. So an object added by hand is invisible to every check in CI — which is not hypothetical: F-176 and F-177 are one each, in different directions, both under fully green CI. The gap also means a `fixed` status in this ledger can be true of one project and false of the other (F-170's open half) | `scripts/check-schema-sync.mjs` (reads two files, never a database), `db:status`; the guarantee `CLAUDE.md` claims for the pair | fixed | 2026-08-04 |

**F-178 is the one to fix**, and it subsumes the other two: with it, F-176 and F-177 would have been
caught the day they were made rather than by a migration failing weeks later. The shape is a
`db:check-live` that diffs the linked project's `information_schema` (plus `pg_policies`) against
what the migrations declare, run per project — the probes are the only thing that touches the live
database today, and they test behaviour, not shape.

### Dev writes, disclosed (operating rule 2)

Dev held **zero** photos before this work and holds **zero** after it. Everything created through
the real UI was removed: six batch test photos (12 storage objects, 6 `media` rows), one
thumbnail-delete test photo (2 objects), and the two photos that carried the before/after evidence —
a 4032×3024 original and a 1600px re-encode, both `thumb_path` null, which were the live case for
the no-backfill fallback. Confirmed by listing the folder (empty) and counting `media` rows across
**all** experiences (0). The seed experience and both dev accounts are otherwise untouched.

Consequence worth stating: the fallback path — `thumb_path` null renders `storage_path` — no longer
has a live example in dev, and it has no unit spec either (`TimelinePhotoStore` has no spec file).
It was verified against those two rows before they were deleted; re-verifying it means uploading a
photo and clearing its `thumb_path`, or writing the spec.

---

## F-178 fixed — `db:check-live` (2026-08-04, branch `db-check-live`)

`npm run db:check-live` reads `information_schema.columns`, `pg_policies` and `pg_indexes` from the
**linked** project and diffs them against what `supabase/schema.sql` declares. Since `db:check-sync`
already proves `schema.sql` and the migrations agree, live-vs-`schema.sql` gives live-vs-migrations
transitively — without replaying SQL to compute a schema, which would mean reimplementing Postgres.

**Verified by reproducing the drift, not by passing on a clean database.** A green check against a
correct schema proves nothing about detection, so both findings were recreated against dev and
reverted, each in a `finally`:

| reproduced | what the check said |
|---|---|
| F-176 — a column no migration declares | `in the database but NOT DECLARED in supabase/schema.sql: column media.scratch_drift_col` |
| F-177 — a default no migration declares | `default differs: column itinerary_item_attendees.invited_by — schema.sql says no default, database has auth.uid()` |
| a policy no migration declares (stage 2) | `in the database but NOT DECLARED in supabase/schema.sql: policy "scratch drift policy"` |

7 of 7 assertions passed: clean baseline, each drift detected and named, and clean again after each
revert. The scratch policy used `using (false)` so it granted nothing for the second it existed.

Both projects then verified clean by it, at identical counts — **124 columns, 53 policies, 14
indexes** each — which independently confirms the same day's F-176/F-177 reconciliation by a route
that does not trust migration history.

### Why this is `fixed` and not a full close

**The check cannot run in CI.** It needs a linked project and a database password, so what F-178
described — "invisible to every check in CI" — is *reduced to one command*, not eliminated. Closing
that means database credentials in GitHub Actions secrets, which is a decision nobody has made and
which F-175 (no branch protection on the current plan) makes less attractive. Its **unit tests** do
run in CI (`npm run test:scripts`), so the parsing cannot rot silently; the live comparison is
manual. Anyone reading `fixed` here should read it as "the check exists and is proven to work",
not "drift is now impossible to ship".

Second limit: scope is columns, policies and indexes. Constraints, functions, grants and extensions
are not compared — Postgres rewrites check expressions and reformats function bodies, so each needs
normalisation with real false-positive risk, and a noisy check gets ignored. That was stage 3 of the
plan and was deliberately not built.

### What the build actually cost, which is the reusable part

The SQL was trivial. **Every difficulty was in parsing `schema.sql`**, and the first run against a
*correct* database produced ~100 false positives — the exact failure mode that makes a checker
worthless. Three bugs, all now unit-tested:

- The type pattern `[\w ]+` swallowed modifiers, reading `timestamptz not null default now()` as a
  type name. Types now stop at the first modifier keyword.
- `alter table … add column` was not read at all, so `chat_messages`' three `itinerary_item_*`
  columns — declared that way in `schema.sql`, mirroring the migration — reported as undeclared
  drift. It is a first-class declaration form here, not an afterthought.
- A default ran past an inline named constraint, so `profiles.theme_preference` read as
  `systemconstraintprofiles_theme_preference_check`.

Plus two normalisation gaps that survived to the second run: Postgres elides `extensions.` from
`extensions.gen_random_bytes(...)`, and renders `interval '7 days'` as `'7 days'::interval`. Both are
narrowly stripped; `auth.uid()` deliberately stays qualified, since "no default vs `auth.uid()`" is
precisely F-177.

**A plan error worth recording**, in the same spirit as the photo pipeline's: the plan claimed this
needed "no new credential to manage" because `supabase/.temp/pooler-url` held a connection string. It
holds `postgresql://<user>@<host>:5432/postgres` — user and host, **no password**. The CLI keeps the
password in the OS credential store, which the script deliberately does not read. So the check does
need a credential, in `.env.audit` per project, and that is what makes the CI story a decision rather
than a detail.

### Dev writes, disclosed (operating rule 2)

Three scratch objects created against dev and removed in the same run: a `media.scratch_drift_col`
column, a `default auth.uid()` on `itinerary_item_attendees.invited_by`, and a
`"scratch drift policy"` on `public.media` (`using (false)`, granting nothing). Each reverted in a
`finally`, and `db:check-live` confirmed the database clean again after every one. Production was
read only — never written, and the link returned to dev after each read.

---

## F-141 fixed — reactions (2026-08-05, branch `reactions`)

MVP item 2 promises "comments/reactions". Reactions had a table, a SELECT policy and an INSERT
policy since the baseline, and nothing else. Fixing it turned up **four** gaps, not the two filed:

| gap | state before |
|---|---|
| DELETE policy | absent — RLS denied every delete, so a reaction was a one-way door |
| client code | none |
| `emoji` constraint | none at all — unbounded `text`, so a member could store a megabyte of anything |
| index on `reactions (media_id)` | none — F-151 skipped the table, correctly, because nothing queried it |

The last two were not in the finding. Neither was reachable before, because there was no client; both
became live the moment one existed.

### What shipped

Migration `20260805003250_reactions_delete_and_emoji_set.sql`: a DELETE policy keyed on **current
membership** as well as authorship (mirroring "uploader can delete their media" — authorship is not
permanent, and a removed member must not reach back into content, F-064); a
`reactions_emoji_allowed` check constraint fixing the palette at six; and `reactions_media_idx`.

A fixed palette rather than a length cap, decided with the owner: it bounds the column absolutely,
makes the picker six buttons instead of an emoji-keyboard dependency, and makes "add another
reaction" an explicit migration rather than a silent data change. The client's copy lives in
`src/app/core/db-enums.ts` per the `check (x in (…))` convention.

Client: `reaction-summary.ts` (pure, spec'd) folds rows into one tally per emoji in palette order,
always returning all six — the picker is also the only affordance for *adding* a reaction, so hiding
zero-count emoji would make the first reaction on any photo impossible to place. IO sits inline in
`PhotoDetailComponent`, matching how that component already handles comments and the caption. A
per-emoji in-flight guard, because "Mark paid" shipped without one and a double-click rendered an
error beside the row it had just settled (F-116).

### Verified by attempting the writes

Five probes added to the baseline suite — **41/41 passing, zero skips**:

| probe | result |
|---|---|
| `reaction-insert-allowed-for-member` | allow |
| `reaction-delete-allowed-for-owner` | **allow** — impossible before this migration; the finding itself. Re-reads the row, since PostgREST returns 204 for a delete RLS filtered to zero rows |
| `reaction-foreign-user-id-insert-denied` | deny — `new row violates row-level security policy` |
| `reaction-emoji-outside-the-set-denied` | deny — `violates check constraint "reactions_emoji_allowed"` |
| `reaction-every-client-palette-emoji-accepted` | allow — **6 of 6 round-tripped byte-identically** |

That last probe reads the palette out of `src/app/core/db-enums.ts` by regex rather than
hand-copying it, so it tests the *client's actual list* against the *live constraint*. The reason is
U+FE0F: `'❤️'` is U+2764 U+FE0F and `'❤'` is U+2764, which are different strings to Postgres. A
duplicated array here could drift from the client and the probe would keep passing while the app
failed — the opposite of what a probe is for.

Browser pass on dev: 👍 → count 1, `aria-pressed="true"`, highlighted, label `"👍, 1 reaction"`
(singular); clicked again → count 0, `aria-pressed="false"`; ❤️ → inserted, proving the U+FE0F path
works end to end through the real UI. Deleting the photo afterwards left **zero** reaction rows,
exercising the `on delete cascade`.

`db:check-live` confirmed the migration landed exactly as declared — **54 policies (was 53), 15
indexes (was 14)** — the first real use of the check built for F-178 the same day.

### One probe this suite cannot make

"A user cannot delete someone else's reaction" is not proven here. The baseline suite runs as a
single user, and the INSERT policy pins `user_id = auth.uid()`, so there is no way to create another
user's reaction to attempt deleting. It follows from `user_id = auth.uid()` in the DELETE policy's
USING clause plus the foreign-`user_id` insert denial above, but *follows from* is reading, not
probing — the distinction this repo exists to maintain. It needs two clients, so it belongs to
`trippy-collab-auditor`. Recorded here rather than left implied.

### Deliberately out of scope

- **No realtime.** Photo comments have none either (F-066); adding it for reactions alone would be
  an inconsistency, and F-066 is the row that should cover both surfaces at once.
- **No reaction counts on the timeline grid.** Grid-polish territory (F-108/F-110), and a separate
  product decision.
- **No optimistic update.** The row is re-read after each write. A six-button row does not earn
  rollback machinery, and being briefly wrong about your own reaction is worse than being briefly
  slow.

### Dev writes, disclosed (operating rule 2)

One photo uploaded through the real UI to `[seed] Kyoto Autumn 2026`, reacted to, and deleted —
storage folder confirmed empty and reaction rows back to zero afterwards. The probe suite's own
media row and reactions clean up after themselves, as always. **Not mine and left untouched:** three
photos in `TEST02` uploaded by the owner at 21:30 UTC, each with a thumbnail, which are the F-164
pipeline working on real user-initiated uploads.

---

## Round 14 — auth lane — `2026-08-04-auth.md`

Third run of `trippy-auth-auditor`. **Delta**, scoped to the F-118 rollout of 2026-08-04 and its
consequences, at `39f045d`. Report: `audit/reports/auth/2026-08-04-auth.md`.

The instruments were entirely unauthenticated this run: 60 read-only `GET /auth/v1/verify` calls with
a deliberately invalid token across both projects
(`audit/probes/archive/auth/2026-08-04-redirect-boundary.mjs`,
`audit/probes/archive/auth/2026-08-04-loopback-shape.mjs`), `GET /auth/v1/settings` and
`GET /auth/v1/health` on both, four `POST /auth/v1/recover` on **dev** for an address with no account,
and a fetch-and-grep of the live production JS bundle. `npm run typecheck` clean, **218 specs** pass.

**Two instruments this lane normally has were unavailable, and it matters.** There was no browser, so
**no flow was driven through the UI** — the flow table marks every such row. And `.env.audit` does not
exist in this working copy, so `npm run audit:probe` and all three auth probe suites could not run.
Nothing below rests on them.

| ID | Ref | Sev | Auditor | Finding | Where | Status | Last verified |
|---|---|---|---|---|---|---|---|
| F-179 | M1 | MEDIUM | auth | The "dashboard-only" auth configuration is **publicly measurable and unmeasured**: `/auth/v1/settings` returns `disable_signup` and `mailer_autoconfirm` and the provider list, the bogus-token `verify` technique returns the Site URL and the whole redirect boundary, `/auth/v1/health` returns the GoTrue version — all with the publishable key that already ships in the bundle. Nothing asserts any of it; the uptime workflow probes this host every 15 minutes and checks none of it. Compounded by a documentation error: `CLAUDE.md` calls the boundary "not stable — three measurements, three shapes", which is wrong (see below) and is the belief that makes a CI assertion look pointless | `CLAUDE.md` ("Supabase auth configuration (dashboard-only)"), `.github/workflows/uptime.yml` | fixed | 2026-08-07 |

Notes on round 14:

- **F-118 is closed**, and closed by measurement rather than assertion. Thirteen declined redirect
  candidates all land on `https://itrippy.net`, which is how the Site URL is read without dashboard
  access. Separately, the live bundle at `https://itrippy.net/chunk-F4WPUB3J.js` carries
  `mbbgexgpxcljjukjkgav` and the production publishable key with **zero** occurrences of the dev ref,
  so the apex deploy is the production configuration and `netlify.toml`'s preview-builds-dev rule is
  not leaking. The lane's only CRITICAL is gone.
- **The redirect boundary is deterministic, and the "third shape of drift" reading is wrong.** This is
  the round's main correction. Production's behaviour today is byte-for-byte what round 9 recorded on
  the same project — `http://localhost:3000/steal` rejected, IP literals accepted — with only the Site
  URL changed in between. Dev is likewise unchanged since round 9. **There has been one drift event
  (round 8 → round 9), not three.** The full rule, measured:

  1. Any path **and query** on the Site URL's exact scheme+host+port. Other ports and schemes of the
     same host are rejected (`https://itrippy.net:8443`, `http://itrippy.net` both fall back).
  2. The Redirect URLs list governs other origins. Production's `https://itrippy.net/**` entry is
     **entirely redundant** with rule 1 — it admits nothing rule 1 did not already admit.
  3. Any Go-parseable **loopback IP literal** on any scheme, port and path, regardless of either
     setting, on both projects: all of `127.0.0.0/8` (`127.0.0.0` and `127.255.255.254` measured in,
     `126.255.255.255` and `128.0.0.1` measured out), and `::1` in every spelling (`::2` out). These
     are `net.IP.IsLoopback()` semantics; `127.1` is out because Go will not parse it.
  4. `localhost` **by name** is admitted at any port *only* when the Site URL's host is `localhost`,
     and only on the Site URL's scheme. Dev qualifies; production rejects even `http://localhost:3000`,
     its own former default. This one rule is the entire apparent dev/production difference.
  5. Integer/hex host forms (`http://2130706433:8080`), `[::ffff:127.0.0.1]` and `169.254.169.254`
     never reach GoTrue — Supabase's edge WAF answers 403 with no `Location`. Recorded because an
     ad-hoc classifier that only asks "is the Location the Site URL?" scores those as accepted; they
     are not.

  Because the rule is describable, it is assertable — which is F-179.
- **F-134 re-graded MEDIUM → HIGH.** Round 9 wrote that the loopback exemption "costs nothing today —
  production has zero users by design — and becomes live the moment users and a working sender exist."
  All three conditions were met on 2026-08-04. The attack needs nothing privileged: the publishable key
  is in the bundle, `POST /auth/v1/recover` for a known address with a loopback `redirect_to`, and the
  victim receives a genuine DKIM-signed `no-reply@itrippy.net` mail whose link hands their tokens to
  their own loopback port. Client code is not the gap — `AuthService.emailRedirectTo` pins every
  redirect to `window.location.origin` and runs `safeReturnUrl` first; an attacker calling GoTrue
  directly never touches it.

  **The confidence split is deliberate and should not be collapsed.** Every redirect decision is
  CONFIRMED. The end-to-end chain is PLAUSIBLE: verifying that `/recover` stores the attacker's
  `redirect_to` into the emailed link needs an inbox. The request side is not decisive — dev returns
  `200 {}` for `redirect_to=https://evil.example/steal` exactly as it does for the loopback, so GoTrue
  downgrades silently rather than erroring.
- **F-139 re-graded INFO → MEDIUM.** Its severity sentence read "INFO because production has zero users
  by design"; production measures `disable_signup: false` and now holds real accounts, so the premise
  is gone. The surface itself is unchanged and was not re-measured (no credentials, and the run rules
  forbid wrong-password sequences against production).
- **F-135 keeps MEDIUM but its reasoning inverted.** The clause "whose link today points at a
  `.invalid` origin" is obsolete; the round trip ran for real. What is newly live is the failure side —
  typo'd address, or an existing confirmed account GoTrue obfuscates — landing on a screen with no
  resend, no correction and no sign-in link, while F-168 keeps the mail's arrival uncertain. HIGH was
  considered and declined: nobody is locked out.
- **Stated positively rather than filed.** Every host-shaped near-miss is rejected on production —
  `www.itrippy.net`, `itrippy.netlify.app`, `evil.itrippy.net`, `itrippy.net.attacker.example`,
  `https://itrippy.net@evil.example/x` (userinfo), wrong scheme, wrong port, `evil.example`.
  `safeReturnUrl` is applied at all three call sites and again inside `emailRedirectTo`. No OAuth
  provider is enabled on either project, independently confirming roadmap Phase 2 has not shipped.
  `Referrer-Policy: strict-origin-when-cross-origin` is served on the apex. No auth source file changed
  today.
- **Handoff, not filed (monitoring is the production lane's).** `.github/workflows/uptime.yml`'s
  "production Supabase is up" step calls `/auth/v1/health` with a comment saying "no key needed". That
  is no longer true: the endpoint returns **401** without an `apikey`, and the step's exact
  `curl -sf --retry 2 --retry-delay 5` exits non-zero. The check has been failing since it shipped. One
  header fixes it. Same class of platform drift as F-134, one day after the workflow landed.
- **Dev writes disclosed (operating rule 2).** Four `POST /auth/v1/recover` against **dev** for
  `no-such-account-audit-r14@trippy.local`, which has no account — GoTrue sends no mail for an unknown
  address. **Nothing was written to either project and no account was created anywhere**, so unlike
  rounds 8 and 9 there is no throwaway user awaiting owner deletion. All production traffic was
  read-only: bogus-token `verify` (consumes nothing, sends nothing), `/auth/v1/settings`,
  `/auth/v1/health`, and static asset fetches from `https://itrippy.net`.

### Regression pass, round 14 (auth lane)

Rows whose subject matter today's change touches. `last verified` refreshed to 2026-08-04 for each.
**Nothing regressed.**

| ID | Re-verified how | Result |
|---|---|---|
| F-118 | 13 declined `verify` candidates all landing on `https://itrippy.net`; live bundle carries the production ref and key, zero dev refs | **fixed** — the `localhost:3000` default and the `.invalid` placeholder are both gone. The crafted-`redirect_to` residual was never this row's; it is F-134's |
| F-134 | 60 verify measurements, both projects, five link types, the full loopback range and its boundaries | still present, **re-graded to HIGH**, rule now fully characterised. Production's shape is unchanged since round 9 |
| F-125 | re-read `CLAUDE.md`'s redirect section against today's measurements | the claims F-125 named are still gone, so it holds as **fixed**. Its replacement's rule 3 is now measurably wrong — carried forward into F-179 rather than filed as a regression, because it is different content |
| F-135 | read the template; measured `mailer_autoconfirm: false` on production | still present; one clause obsolete, reasoning inverted |
| F-139 | re-read the severity sentence against measured `disable_signup: false` and production holding users | still present, **re-graded to MEDIUM** |
| F-036 | all four `safeReturnUrl` call sites read; 15 `return-url.spec.ts` cases inside 218 passing specs | holds — by code and spec, not by browser this session |
| F-129 | `grep -rn "signInWithOtp\|shouldCreateUser" src` → no hits; no email-change or deletion flow in `src/app/profile` | still open, unchanged — and materially worse in principle now that production holds real accounts |

Not re-verified, for lack of credentials and a browser: F-123, F-124, F-126, F-128, F-137, F-138.
Their subject matter is untouched by today's change; they need the next full run.

---

## Round 15 — production lane — `2026-08-04-production-2.md`

Second run of `trippy-production-auditor`. **Delta**, scoped to the Netlify launch of 2026-08-04 and
its consequences, at `982bdfe`. Report: `audit/reports/production/2026-08-04-production-2.md`.

The instruments: a production build at HEAD diffed byte-for-byte against the live `index.html`; a
second production build of the **previous** deploy (`09316e9`, in a throwaway worktree, removed
after) to recover its content-hashed chunk names, which were then fetched from the live site;
`audit/probes/archive/production/2026-08-04-launch-surface.mjs` (headers, cache policy, stale
chunks, SPA-fallback content types, the Supabase endpoints the uptime workflow does and does not
probe, the extra origins, sender DNS); `npm audit --omit=dev` (0 vulnerabilities);
`npm run db:check-sync` (green); `npm run db:which` / `db:push:dry`; `GET /auth/v1/settings` and
`/auth/v1/health` on production; and GitHub's Actions-billing and `schedule` documentation fetched
during the run. All production traffic was read-only — no rows written anywhere, no mail sent, no
dashboard touched.

**Three instruments this lane had in round 13 were gone**, and it bounds the round: `supabase/.temp/`
does not exist and the Supabase CLI has no access token (`supabase projects list` →
`LegacyPlatformAuthRequiredError`), so **production's migration state could not be measured**;
`.env.audit` is absent, so `audit:probe` and `db:check-live` could not run; and no browser was
available, so nothing was driven through the UI. Nothing below rests on any of them.

Headline: the launch converted this lane's ledger from hypothetical to live. F-169 crossed the line
it named for itself, and the two new HIGHs are both silent failures the launch created.

| ID | Ref | Sev | Auditor | Finding | Where | Status | Last verified |
|---|---|---|---|---|---|---|---|
| F-180 | H2 | HIGH | prod | Nothing the browser experiences leaves the device. `AppErrorHandler` is still `console.error` and nothing else, and the CSP carries **no `report-uri`/`report-to`** (measured), so a CSP violation is as invisible as an exception. The F-044 remainder, and no longer theoretical: today's launch shipped a production-only Beasties transform the CSP blocked, leaving the live site **unstyled for roughly an hour** with real signups happening — no JS threw, so an exception reporter would also have said nothing, while every page load emitted a CSP violation that died in the user's console. Detection was a person looking at the site. **Fixed 2026-08-07** (migration `20260807093536`, dev-probed 10/10 via `audit:probe:client-reports`): errors and CSP violations report through `src/app/core/error-reporter.ts` (deduped, 10/session cap, pathname only — query and fragment carry returnUrls and auth tokens) into the write-only `client_reports` table (insert-only RLS *and* revoked read/update/delete privileges — the F-215 double spelling; 30-day self-purge trigger). CSP half uses a `securitypolicyviolation` listener rather than `report-uri` — Supabase can't accept header-less report POSTs — so a CSP broken enough to kill the app's own JS stays invisible here and is covered only by `uptime.yml`'s header check. Alerting: `recent_client_report_count()` (definer, anon-EXECUTE by design, bare integer) called by a new `uptime.yml` step, threshold 25/24h, verified live against production (answered 0, HTTP 200). Migration is on both projects; the client half reaches production with the first post-freeze deploy | `src/app/core/error-reporter.ts`; `supabase/schema.sql` (client_reports section); `.github/workflows/uptime.yml`; `audit/probes/suites/client-reports.mjs` | fixed | 2026-08-07 |
| F-181 | H1 | HIGH | prod | A deploy silently breaks every navigation for anyone with the app already open. All 19 routes are `loadComponent`; Netlify deploys are atomic, so a superseded deploy's content-hashed chunks stop existing and `public/_redirects`' `/*  /index.html  200` answers for them — **measured against the real chunks of this morning's deploy** (`09316e9`): ~~`main-6V42CWBM.js` and `chunk-FM3HJAJR.js` both return `200 text/html`~~ — **that half is no longer true** (fixed by `1fa18be`/`5794656`; re-measured 2026-08-07: `/main-DEADBEEF.js` and `/chunk-DEADBEEF.js` both **404**). What keeps this row open is the other half: no `withNavigationErrorHandler`, confirmed absent in `src/app/app.config.ts` on 2026-08-07 (F-204). Severity should be re-graded by `trippy-production-auditor`, not here, the 1,666-byte app shell. `nosniff` (set by the same `_headers`) makes the browser refuse the module, the router rejects the navigation into `AppErrorHandler` (F-180), and with deferred URL updates the user clicks a link and nothing at all happens. Trigger is routine operation: `main` took fifteen merges on launch day | `public/_redirects`, `src/app/app.routes.ts` (19 lazy routes), `src/app/app.config.ts:12` (no `withNavigationErrorHandler`) | open | 2026-08-04 |
| F-182 | M2 | MEDIUM | prod | The production build path is the one nobody verifies. `optimization.styles.inlineCritical` runs on production builds only; `ng serve` and `npm test` build the development configuration and skip it entirely, and CI's `npm run build` produces `dist/trippy/browser/index.html` and then asserts nothing about it. So the defect was observable only where the built HTML and `public/_headers` meet, and nothing in the repo puts those in the same room — the whole toolchain was green throughout the outage. `inlineCritical: false` closed the instance; the class is open, and the CSP script hash sits on the same unwatched seam | `angular.json` (production `optimization` block vs `development`), `.github/workflows/ci.yml`, `public/_headers` | fixed | 2026-08-05 |
| F-183 | L1 | LOW | prod | Every content-hashed asset is served `cache-control: public,max-age=0,must-revalidate` — Netlify's default, and `public/_headers` sets no `Cache-Control` at all. `outputHashing: "all"` exists precisely so these can be cached immutably. Measured on `styles-UCDLSUMH.css`, `chunk-MKFMXNCU.js`, `chunk-VJTY2A3C.js` and `assets/images/favicon-32.png`. Revalidations return 304 so bandwidth is fine, but the render-blocking stylesheet costs a full round trip before first paint on every repeat visit, on a phone-first product | Netlify default cache policy; `public/_headers`; `angular.json` (`outputHashing`) | open | 2026-08-04 |
| F-184 | L2 | LOW | prod | Production's blast radius is wider than the apex, twice over. The CSP names the **dev** Supabase project in `connect-src`/`img-src`/`media-src` — unavoidable in `_headers`, which cannot vary by deploy context, but dev has open signups and confirmation off, so it is a marginally better exfiltration destination than an arbitrary origin. And `https://itrippy.netlify.app` returns **200 serving the production app** rather than redirecting the way `www` correctly 301s — a second indexable copy with no canonical. Both are config-only: `netlify.toml` supports `[[context.<name>.headers]]`, which is exactly the per-context tool `_headers` lacks | `public/_headers`; Netlify's default subdomain | open | 2026-08-04 |

Notes on round 15:

- **F-169 is re-graded HIGH → CRITICAL, on the condition the row wrote for itself.** Round 13's text
  read "becomes CRITICAL the day a real user exists". Production measures `disable_signup: false`,
  `CLAUDE.md` records the first real signup, and the durability gap is byte-for-byte unchanged —
  `grep -ril backup` across `src`, `supabase`, `docs`, `scripts` and the root markdown still returns
  one hit, the auditor-roster line. Nothing was discovered; a precondition arrived. This is the only
  finding in the lane whose cost is unbounded, which is what the severity scale reserves CRITICAL
  for.
- **F-171 stays MEDIUM and is rewritten rather than closed or downgraded.** The uptime workflow is a
  real improvement and the `9b9ff56` fix is correct — verified independently: `/auth/v1/health`
  returns 401 without an `apikey` and 200 with it, and the inlined key is byte-identical to the one
  in `environment.ts`, which is the right call (publishable by design, already in the bundle, and a
  secret would only make the file harder to read). What blocks the close is that the workflow's green
  is nearly unfalsifiable while the origin resolves — it would have stayed green through the
  unstyled hour — and its only alert is a failed-run email, so every way it can stop running looks
  exactly like health. One extra assertion would change that: fetch the `main-*.js` name out of the
  live `index.html` and require a `javascript` content-type, which covers F-181's class and today's
  incident at once.
- **F-175 re-graded INFO → MEDIUM, also on its own trigger.** It said the gap would matter "the day a
  host exists and deploys track `main`". Netlify builds on push with `npm run build` alone and does
  not consult GitHub Actions, so the entire verify suite is advisory with respect to what reaches
  users. The plan constraint on branch protection is real but sidesteppable — put the checks in the
  Netlify build command and the deploy becomes the gate.
- **F-170 re-graded MEDIUM → HIGH.** Not new evidence of drift; a new amplifier. The client now
  deploys itself and the schema does not, in the unsafe order, with nothing enforcing it and no
  rollback for a forward-only migration. The concrete instance is unresolved rather than benign: the
  reactions DELETE call is live in production's bundle and this working copy cannot say whether the
  migration carrying its policy reached production.
- **F-044 closed and split.** Host, SPA rewrite and CSP all shipped and were verified on the live
  origin; the console-only-monitoring clause continues as F-180. Same treatment F-026 got, for the
  same reason.
- **Two `ACCEPTED.md` "watch this one" triggers fired and both landed benign**, recorded because
  those entries ask for it. Payment deep-links are `<a target="_blank">` navigations, which
  `form-action 'self'` does not govern and no `navigate-to` directive is shipped — unbroken.
  Nominatim still receives `https://itrippy.net` as its `Referer` origin, because the shipped
  `strict-origin-when-cross-origin` is what browsers already default to, and `connect-src` lists the
  host explicitly — unbroken.
- **Stated positively rather than filed:** the header set is genuinely good (`object-src 'none'`,
  `base-uri 'self'`, `frame-ancestors 'none'`, no `unsafe-eval`, the single inline script hash-pinned
  and the hash verified correct against the live page); the deployed artifact is exactly the repo (a
  build at HEAD reproduces the live `index.html` byte for byte); `npm audit --omit=dev` still reports
  0 vulnerabilities and nothing would need rotating if the repo went public; environment separation
  fails safe (with nothing linked, `db:push:dry` refuses rather than guessing, and preview contexts
  build the dev configuration); `payment-links.ts` has not drifted toward handling funds.
- **Nothing regressed.** F-173 and F-174 re-verified unchanged at LOW; F-177 could not be
  re-verified for lack of a link, which is stated rather than assumed.

---

## Round 16 — security lane — `2026-08-04-security.md`

**First run of `trippy-security-auditor`**, and the first audit of the security dimension since it
was transferred out of `trippy-auditor` earlier the same day at `326986d`. **Full**, at `326986d`.
Report: `audit/reports/security/2026-08-04-security.md`. Every security row in rounds 1–14,
whatever its byline, is now this lane's to own and regress.

Instruments: `audit/probes/archive/security/2026-08-04-anon-surface.mjs` — 51 unauthenticated
requests against **dev**, enumerating every table, every RPC, both storage buckets and the OpenAPI
route as `anon`; a count-only unauthenticated avatars-bucket listing against **both** projects; live
header, CSP-hash and 46-chunk bundle measurement of `https://itrippy.net`; storage bucket-flag probes
on both projects; `npm audit --omit=dev` (0 vulnerabilities); `npm run db:check-sync` (green);
`npm run typecheck` (clean); `git log --all -p` secret scan (nothing). All production traffic was
read-only and unauthenticated — no rows written anywhere, no signed-in session, no mail sent.

**Three instruments were unavailable and it bounds the round.** `.env.audit` does not exist, so
`npm run audit:probe` and all four suites could not run — **no authenticated database claim below
was executed**, and every such row is labelled PLAUSIBLE. No browser, so nothing was driven through
the UI. `supabase/.temp/` is absent and the CLI has no token, so `db:check-live` could not run and
**neither project's live schema was compared to `schema.sql`** (F-176/F-177 not re-verified). The
dev publishable key is committed, which is why the entire **anon** surface could still be executed.

| ID | Ref | Sev | Auditor | Finding | Where | Status | Last verified |
|---|---|---|---|---|---|---|---|
| F-185 | C1 | CRITICAL | security | Storage authorizes object deletion by consulting `public.media`, whose `storage_path`/`thumb_path` the client writes and no policy validates. `"members can upload media"` pins only `experience_id` and `uploaded_by`, so any member can insert a row naming **another user's** object with `uploaded_by = self`, and `"uploader can delete their media file"` then admits the delete. Consequences: silent destruction of another member's photo file; **content substitution** (no bucket UPDATE policy, but delete-then-reupload passes the folder-only INSERT check); and reach into folders of experiences the caller is **not** a member of, since the fake row's `experience_id` need not match the path — so a removed member can keep destroying an experience's photos indefinitely, defeating F-064's premise. No backups (F-169), no orphan reconciliation (F-174) | `supabase/schema.sql` (`media` INSERT policy; `"uploader can delete their media file"` on `storage.objects`) | fixed | 2026-08-05 |
| F-186 | H1 | HIGH | security | `profiles for select using (true)` now dumps every user's **Venmo, Cash App and PayPal handle** to anyone who registers. Both of the `ACCEPTED.md` entry's own revisit triggers have fired: payment deep-links shipped 2026-08-03 making the handles load-bearing, and production opened to public signups 2026-08-04 with real users, so "every authenticated user" now means anyone on the internet. No column grants restrict SELECT, so one unfiltered `.select('*')` is the whole directory. The careful design of `search_users` (exact email, never returns it, `limit 1`) guards a door this leaves open beside it | `supabase/schema.sql` (`"profiles are readable by authenticated users"`), `src/app/experiences/expenses.store.ts:107-109`, `audit/ACCEPTED.md` (`profiles` entry) | fixed | 2026-08-05 |
| F-187 | H2 | HIGH | security | Any user can conscript any other user into an experience they own and attach an unpayable debt. `"admins can add members"` pins `role` but not **who**, `is_experience_admin` is true for the owner of any self-created experience, and there is no acceptance step and no self-leave policy — so the victim cannot leave, cannot delete the expense (`paid_by`-keyed) and cannot settle it (`mark_split_paid` is payer-only). `create_expense`'s "every participant must be a member" guard is satisfied by the membership the attacker just fabricated. The security consequence of F-144's one-way door: the door is one-way *inward* as well | `supabase/schema.sql` (`"admins can add members"`, `create_expense`, absent self-leave policy) | fixed | 2026-08-05 |
| F-188 | H3 | HIGH | security | Stored HTML injection: `bindTooltip(experience.name)` reaches Leaflet's `node.innerHTML = content` (`leaflet-src.js:10034`) with an unsanitized 120-char user-typed string, on `/map`, rendered to every member of a shared experience. The codebase is otherwise clean — zero application hits for `innerHTML`/`bypassSecurityTrust`/`eval`. Script execution is blocked by the live CSP (no `unsafe-inline` in `script-src`, verified), but `style-src 'unsafe-inline'` permits a full-viewport overlay and navigation is not a CSP-governed sink, so an `<a href>` phishing surface renders inside a trusted origin — and `ng serve` on `localhost:4200` has **no CSP at all** | `src/app/map/map.component.ts:132-134`, `node_modules/leaflet/dist/leaflet-src.js:10027-10034`, `public/_headers` (CSP) | fixed | 2026-08-05 |
| F-189 | M1 | MEDIUM | security | A signed media URL outlives the membership that minted it by up to **12 hours**. `SIGNED_URL_TTL_SECONDS` was raised from 1 h to 12 h for F-165's cache-stability reasons; `clearOnUserChange` drops the local copy on an account switch but cannot revoke a URL and does not fire on removal from an experience. So membership removal — the app's only revocation control — is not effective for half a day on the data most worth revoking. No code change closes it; the TTL is the only lever, and 12 was chosen for UX without the security meaning being recorded **Round 24 (2026-08-07): CONFIRMED by execution, and broader than filed** — a signed URL minted by a member was fetched by a client with no session and no `apikey` header at all and answered **HTTP 200**, so the 12 h window is not "the removed member's own client may still hold a copy" but 12 h during which the URL is a transferable bearer capability anyone can redeem  | `src/app/experiences/signed-url-cache.ts:13,55-60`; `audit/probes/archive/security/2026-08-07-new-surface-attacks.mjs` | open | 2026-08-07 |
| F-190 | M2 | MEDIUM | security | Removal from an experience is undone by the invite link the removed member already holds. `join_experience_by_token` gates on token validity alone — no record that anyone was ever removed, and no check against one — so a removed member re-inserts themselves by revisiting the URL, for as long as the token lives (≤7 days, and `getOrCreateInviteLink` keeps handing the same one out). Revoking the link works but revokes it for everyone, so the owner's choice is "keep them out" or "keep the share link working", not both. Restores everything F-064 took away. **Fixed 2026-08-06** (migration `20260806052032`, dev-verified): removals are recorded in `experience_member_removals` (RLS on, zero policies — definer-only, the `deleted_comments` pattern), written by the new `remove_experience_member()` definer RPC that replaced the raw `"admins can remove non-owners"` DELETE policy (which no client code called), checked by `join_experience_by_token` (refuses with a distinct error while the same token keeps working for everyone else), and cleared by `accept_experience_invite` — a directed, member-vouched invite is the deliberate re-admit path, which means any member (not only an admin) can re-admit a removed friend; the ban targets the self-service token path. Removals predating the migration left no record and are not retroactively blocked. Measured by `audit/probes/suites/member-removal-e2e.mjs` (17/17, three accounts): the removed member's own still-valid token is refused, a bystander's copy keeps working, the record survives a client-side delete attempt, and a second removal cycle re-blocks after re-admission | `supabase/schema.sql` (`join_experience_by_token`, `remove_experience_member`, `experience_member_removals`) | fixed | 2026-08-07 |
| F-191 | M3 | MEDIUM | security | CI hands a repo-write token to every dependency install script, on a branch nothing protects, that Netlify deploys. Neither workflow declares `permissions:`, and `actions/checkout@v4` defaults to `persist-credentials: true`, writing the `GITHUB_TOKEN` into `.git/config`; `npm ci` then runs four install scripts (`@parcel/watcher`, `esbuild`, `lmdb`, `msgpackr-extract`) in the same job. With `main` unprotectable (F-175) and Netlify building `main` on push without consulting Actions, a single compromised transitive **dev** dependency reaches production users with no human in the path — and `npm audit --omit=dev`, the repo's only supply-chain signal, does not look at dev dependencies at all **Re-verified unchanged at `438a3a6` (round 24)**, and the row's own point now has a concrete instance: `npm audit` *with* dev dependencies reports **4 moderate** advisories (`@hono/node-server` path traversal, `hono` CORS ReDoS, both transitive under `@angular/cli` via `@modelcontextprotocol/sdk`) that `npm audit --omit=dev` — the only supply-chain signal CI runs — sees none of. `permissions: contents: read` on both workflows is two lines and closes the token half  | `.github/workflows/ci.yml`, `.github/workflows/uptime.yml`, `netlify.toml` | open | 2026-08-07 |
| F-192 | L1 | LOW | security | `"avatar images are publicly readable"` is the **only** policy in the schema with no `to <role>` clause, so it defaults to `public` and admits `anon`. Objects are stored at `<user_id>/avatar`, so an unauthenticated listing returns one entry per user with an avatar, plus timestamps and sizes — a user-id and headcount oracle. **Probed on both projects: HTTP 200, not 403**; empty only because nobody has uploaded an avatar yet. The bucket's `public: true` flag is what serves the images, and that route bypasses RLS, so narrowing the policy to `authenticated` costs nothing **Round 24: settled properly.** The original "HTTP 200, not 403" evidence does not discriminate — `storage/v1/object/list` answers `200 []` for the *private* `media` bucket too, measured as a control. With one real object uploaded to dev and removed again, anon listing returns **one folder per user and each folder name is that user's `auth.users` UUID**, plus a per-user avatar-change timestamp and object size; the public URL then answers 200. Mechanism CONFIRMED, severity unchanged (empty today), fix still one word  | `supabase/schema.sql` (`"avatar images are publicly readable"`); `audit/probes/archive/security/2026-08-07-f192-avatar-listing.mjs` | open | 2026-08-07 |
| F-193 | L2 | LOW | security | Five DELETE policies still key on authorship alone — `ideas`, `itinerary_items`, `expenses`, `idea_votes`, `itinerary_item_attendees` — where F-064's migration fixed four objects and stated the principle it did not then apply: *"relying on the shape of someone else's query planner is not a security boundary."* Filed as a **hazard, not a bug**: there is no exploit path today, because each table's SELECT policy requires membership and a filtered DELETE reads the row. Any future widening of a SELECT policy (public experiences, a guest role, a shareable recap) silently re-opens all five at once, with nothing in the diff to show it **Round 24: the "no exploit path today" claim executed, and true.** Three accounts — a member authored a row in all five tables, was removed with `remove_experience_member`, and issued a bare filtered DELETE against each: **all five survived**, including an expense two other members owed $60 against, with its three splits intact. The protection is the SELECT policy being consulted because PostgREST's generated statement carries `RETURNING` — which is the hazard restated, not removed: **dev runs PostgREST 14.15 and production 14.5**, so this measurement does not transfer. Deliberately not promoted to `probes/suites/`: a suite is a commitment to keep something passing, and this asserts the absence of a bug that depends on someone else's query shape  | `supabase/schema.sql` (the five DELETE policies), `supabase/migrations/20260803234212_require_membership_for_content_writes.sql`; `audit/probes/archive/security/2026-08-07-removed-member-deletes.mjs` | open | 2026-08-07 |
| F-194 | L3 | LOW | security | `https://itrippy.net/.well-known/apple-app-site-association` returns **200 with `Content-Type: application/json` and the Angular app shell as the body** — measured. `public/` contains only `_headers` and `_redirects`; no `.well-known` directory exists, the SPA fallback answers, and the `_headers` rule relabels it. The file's own comment says "the rule only fires if the file does", which is measurably false. Low today (`nosniff`, nothing consumes it) but every `/.well-known/` path now 200s, so a missing well-known file is indistinguishable from a present one — and iOS will fetch this exact URL when Capacitor lands **Re-measured live 2026-08-07, unchanged**: both `.well-known` paths answer 200 with `content-length: 1666` and etag `8d0acdee8270c2f54047374c7030ba07-ssl`, **identical to `GET /`** — which is the proof the body is the SPA shell rather than an inference from the redirect rule  | `public/_headers:44-47`, `public/_redirects` (catch-all), measured on the live origin | open | 2026-08-07 |
| F-195 | I1 | INFO | security | Three functions are executable by `anon` and only two are on the accepted list. Probed: `is_experience_member` → `200 false`, `is_experience_admin` → `200 false` (both the deliberate exclusion in `ACCEPTED.md`/F-082, and both leak nothing since `auth.uid()` is null), and `normalize_search_email` → `200 "abc@example.com"` — a third unrevoked function that **no entry covers**, falling between F-057's seven client RPCs and `ACCEPTED.md`'s two helpers. Pure and harmless; the finding is the inventory gap. Also recorded: `normalize_search_email` and `normalize_friendship_pair` are the only two functions with no `set search_path`, and both are sound because neither is `security definer` **Round 24: all three actually called as `anon` and the set is now four.** `is_experience_member` → `false`, `is_experience_admin` → `false`, `normalize_search_email` → `"abc@example.com"`, plus the new and separately documented `recent_client_report_count` → an integer (clamp verified both directions: `p_hours: 100000` → 168 h, `p_hours: -5` → 1 h). Every *other* client-callable RPC was probed anonymously the same run — **13 of 13** refused with `permission denied for function`. The finding remains the inventory gap: the anon-executable set is documented in three places and derived in none  | `supabase/schema.sql` (`normalize_search_email`, `normalize_friendship_pair`, `recent_client_report_count`), `audit/ACCEPTED.md` (`is_experience_*` entry) | open | 2026-08-07 |
| F-196 | I2 | INFO | security | Future-vulnerability register: eight forward-looking classes with their preconditions, in `audit/reports/security/2026-08-04-security.md`. Headlines — video upload (F-140) adds a decode surface and has no EXIF-stripping equivalent, so **fix F-185 before video ships**; AI features are the first user content leaving for a third party and the first provider key, which is `ACCEPTED.md`'s publishable-key revisit condition verbatim; Capacitor makes deep links an input surface and needs F-194 fixed first; a real payment API would forfeit five security properties the current string-builder design has for free; account deletion (F-129/F-162) makes ~18 undeclared FK on-delete choices into money-integrity decisions; data export (F-172) is an exfiltration primitive if built as a definer RPC; and the two most likely contributor mistakes are widening a SELECT policy (re-opens F-193) and adding `unsafe-inline` to `script-src` (converts F-188 to full stored XSS) **Superseded 2026-08-07** by the register in `audit/reports/security/2026-08-07-security.md`, which is this row's current content. What changed: the data-export prediction **fired and was heeded** — F-172 shipped as static pages plus an email address, citing F-196 by number, with no definer RPC and no new read path; F-185 (video's stated prerequisite) is now probe-verified, so that precondition is met; and Capacitor gained a named hazard it did not have — the CSP is a *Netlify response header*, so every protection provided only by it (including the sole defence against F-238) moves to "must be re-declared in the app config" the day a WebView loads bundled assets  | `audit/reports/security/2026-08-07-security.md` (Future-vulnerability register — 2026-08-07) | open | 2026-08-07 |
### Regression pass, round 16 (security lane — all lanes' security rows)

| ID | How re-verified | Result |
|---|---|---|
| F-057 | **executed**: all seven client-callable RPCs answered `permission denied for function` as `anon` against dev | holds — proven, not read |
| F-002 | attendee UPDATE policy's WITH CHECK re-pins `user_id`, `status`, `invited_by` and the parent-item EXISTS | holds |
| F-004 | `expires_at not null default (now() + interval '7 days')` plus a DELETE (revoke) policy | holds |
| F-005 | `friendships` has no UPDATE policy at all; `accept_friend_request` is the only status write path | holds |
| F-009 | `SignedUrlCache.signAll` re-signs on staleness; `refresh()` calls it | holds — but the TTL grew 1 h → 12 h, filed as F-189 rather than as a regression |
| F-011 | `npm audit --omit=dev` → 0 vulnerabilities; Angular `^20.3.27` | holds |
| F-013 | `experiences` has no UPDATE policy | holds |
| F-021 | both `is_experience_*` helpers carry `security definer set search_path = public` | holds |
| F-032 | invite INSERT WITH CHECK carries `expires_at <= now() + interval '7 days'` | holds |
| F-036 | `safeReturnUrl` read in full — five escape shapes handled, fragment dropped (auth's row, re-read as the guard in front of this lane's data) | holds |
| F-048 | `expenses` has no INSERT policy; `create_expense` is the only write path | holds |
| F-049 | `experience_members` split per operation with pinned columns; no `FOR ALL` policy anywhere in the schema | holds |
| F-059 | `npm run db:check-sync` green, output names `grants` | holds |
| F-060 | both `deleted_comments` profile FKs named, `on delete cascade`, and indexed | holds |
| F-064 | membership clause present on all four objects it fixed | holds **as written** — its *premise* is defeated elsewhere by F-185 and F-190, filed as new rows because they are different objects |
| F-044 | CSP, SPA fallback and asset-404 rules measured on the live origin; script hash recomputed from the deployed HTML and matching | holds |
| F-181 | `/main-DEADBEEF.js` and `/chunk-DEADBEEF.js` both → 404 on the live site | holds — the trailing-splat fix works |
| storage ambiguous-`name` fix (`20260802234808`) | `"experience creator can delete its media files"` uses fully-qualified `storage.foldername(storage.objects.name)` | holds |
| F-176 / F-177 | **not re-verifiable** — `db:check-live` needs a linked project and `.env.audit`, neither of which exists | not verified, stated rather than assumed |

Notes on round 16:

- **Nothing regressed.** Two rows carry a caveat rather than a clean tick, and the distinction
  matters: F-009's fix is intact but its constant grew 12× (F-189), and F-064's four objects are
  still correct while the property it set out to establish — "removed means removed for writes in
  both directions" — is defeated by two objects it never touched (F-185, F-190). Neither is a
  regression under this ledger's definition, since the fixed code is still fixed. Both are cases
  where closing a row created the impression that a *class* was handled.
- **The anon boundary is completely sound and was proven so**, not read: all 17 tables `200 []`,
  every attempted insert refused by RLS, all seven RPCs `permission denied`, and
  `GET /rest/v1/` (the OpenAPI schema dump) 401. `deleted_comments` behaves exactly as its zero-policy
  design intends.
- **Two `ACCEPTED.md` entries had their revisit conditions fire, and unlike round 15's pair these did
  not land benign.** The `profiles` entry named payment deep-links as the change that would make the
  handles load-bearing; they shipped 2026-08-03 (F-186). The publishable-key entry's condition
  ("revisit if the app gains a server/edge-function tier that holds real credentials") has **not**
  fired, and is recorded in F-196 as the thing AI features will trip.
- **Stated positively rather than filed:** no secret of any kind exists in the repo, in
  `git log --all -p`, or in the 46 chunks of the live bundle — only the publishable key, and the
  production bundle references only the production project; the CSP is strict, complete and
  byte-identical to `public/_headers` with its script hash verified against the deployed HTML;
  the application code contains zero `innerHTML`/`bypassSecurityTrust`/`eval` sinks (F-188 is
  entirely inside Leaflet); `payment-links.ts` `encodeURIComponent`s every interpolation and has not
  drifted past `ACCEPTED.md`'s scope; EXIF including GPS is stripped from uploads by an
  always-re-encode path; invite tokens are 128 bits with the expiry pinned on the write side;
  storage bucket flags were verified **live on both projects** (media private, avatars public);
  realtime is scoped by RLS rather than by the channel filter; and cross-tenant media *reads* are
  closed even though `media.storage_path` is unvalidated.
- **`npm run lint`, `npm run test:ci` and `npm run build` could not run**: the local Node is v20.9.0
  and the Angular CLI requires ≥ v20.19. `npm run typecheck` (plain `tsc`) is clean. Handed to the
  code lane.
- **What the next run of this lane must do first:** restore `.env.audit`. F-185, F-187 and F-193 are
  precisely the shape the probe suite exists for — "the policy reads like it refuses this" — and all
  three went unprobed. They should be promoted into `audit/probes/suites/` once they can run.

---

## Round 17 — docs lane — `2026-08-05-docs.md`

Second run of `trippy-docs-auditor`, and the first since round 5 (`88d3242`, 2026-08-03). **Delta**,
scoped to the 2026-08-04/05 launch window, at `3a8562c`. Report:
`audit/reports/docs/2026-08-05-docs.md`.

Instruments — every documented command was executed rather than read: `lint`, `typecheck`, `test:ci`
(226/226), `build`, `check:deploy`, `test:scripts` (17/17), `db:check-sync`, `audit:check-ledger`,
`db:which`, `db:push:dry`, `npm audit --omit=dev`, `npx ng version`, a `--configuration development`
build to check preview filenames, ten live HTTP measurements against `https://itrippy.net`, and five
`dig` queries including one straight at `nsc1.squarespacedns.com`. **`db:status` was run against both
projects** by relinking to `mbbgexgpxcljjukjkgav` read-only and relinking to dev afterwards — which is
how F-205 below could be measured at all. All production traffic was read-only; nothing was pushed
anywhere.

**Three instruments were unavailable and it bounds the round.** `.env.audit` does not exist, so
`audit:probe`, `audit:probe:security` and `db:check-live` all refused — no probe of any kind ran, and no
live *schema* was compared to `schema.sql`. No browser, so nothing was driven through the UI. Each
refusal was itself checked against its documentation and matched.

Headline: the prose written during the launch is unusually accurate — every documented command does what
it says, the whole Netlify section survived live measurement including its DNS and splat lessons, and the
file's most load-bearing caveat ("nothing has been probed since 2026-08-04 … three security fixes closed
on a reading of the SQL") is right in every clause. What failed is *lag*: sections written before the
launch that the launch made false, and two `ACCEPTED.md` entries whose premises flipped on 2026-08-04.

| ID | Ref | Sev | Auditor | Finding | Where | Status | Last verified |
|---|---|---|---|---|---|---|---|
| F-197 | H1 | HIGH | docs | `trippy-feature-auditor` still lists **maps** under "Known scope decisions — never report these as gaps", so the feature lane is told not to audit a shipped feature with third-party network egress. This is **F-072 re-reported at +1 severity** (MEDIUM → HIGH, convention 7; F-072's own row is now `regressed`): that row cites this exact file and these exact lines and had said `fixed` since 2026-08-03, but `git log -- .claude/agents/trippy-feature-auditor.md` returns **one** commit (`88d3242`) and `git log -S'face grouping, maps, stories'` the same one — the fix commit `1420f4c` edited `CLAUDE.md` and the *collab* agent and missed this file. `CLAUDE.md:18-23` now says the opposite and names this precise harm. **Verified present at `3a8562c`, the audited commit.** An *uncommitted* working-tree edit removing `maps` from that list appeared during this run, authored by neither this lane nor the coordinator; left in place rather than reverted, but not credited as a fix — confirming it is the next docs regression pass's job, against a commit | `.claude/agents/trippy-feature-auditor.md:42-44` vs `CLAUDE.md:18-23`; original F-072 | fixed | 2026-08-05 |
| F-198 | M1 | MEDIUM | docs | "It does **not** compare either file against the live database; only the probes do that" is asserted in three places, and `db:check-live` — documented twelve lines below one of them — reads `information_schema.columns`, `pg_policies` and `pg_indexes` from the linked project and diffs them against `schema.sql`. The third reference case in this lane's charter reproduced exactly: a caveat true when written, falsified by a fix, left standing in the direction that discourages using the fix. F-176/F-177 are what the absence of a live check cost | `CLAUDE.md:433-434`, `CLAUDE.md:492`, `supabase/schema.sql:819-821` vs `scripts/check-live-schema.mjs` | fixed | 2026-08-07 |
| F-199 | M2 | MEDIUM | docs | `Verified working` is dated 2026-08-04 at `9a4a711` and every number in it has moved 30 commits later: **209 specs** (measured 226), **21 migrations "all 21 applied to both projects"** (25, and 25/25 on both — measured by relinking), **178 findings** (196), **551.88 kB / 138.49 kB** initial bundle (553.11 / 138.57), **36/36 baseline probes** (the suite is 41). Parity does still hold, but the file cannot be the reason anyone believes that. The section's own closing paragraph is the argument against its current state | `CLAUDE.md:130-168` | fixed | 2026-08-07 |
| F-200 | M3 | MEDIUM | docs | `ACCEPTED.md`'s `profiles` entry still reads as an unqualified acceptance of "readable by every authenticated user", with its payment-handle trigger written as not yet fired — when both of its revisit conditions fired (deep-links 2026-08-03, public signups 2026-08-04), the result was reported at HIGH as F-186, and the tradeoff was **reversed** on both projects by a column-level grant. `schema.sql:590-605` says all of this explicitly and names the entry; the entry says none of it. This is the file `AUDITOR-CONVENTIONS.md` rule 5 makes all ten lanes read first, and column grants are invisible to a policy read — so it is also the only place a contributor would look before restoring a table-wide `grant select`, which re-opens F-186 verbatim | `audit/ACCEPTED.md:34-47` vs `supabase/schema.sql:590-605`, migration `20260805052014` (present on both projects) | fixed | 2026-08-07 |
| F-201 | M4 | MEDIUM | docs | `ACCEPTED.md`'s access-token-window entry declines a shorter expiry partly because "the app currently has zero production users to protect" — false since production reopened on 2026-08-04, which is also the entry's own stated revisit condition ("or when real users exist"). `CLAUDE.md:180-184` names the general hazard ("every 'zero users, so low stakes' judgement … should be re-read") without applying it here. The most dangerous shape of stale doc in this repo's taxonomy: an accepted tradeoff whose stated reason is false, in the file that tells every lane not to re-report it | `audit/ACCEPTED.md:290-320` vs `CLAUDE.md:180-184` | fixed | 2026-08-07 |
| F-202 | M5 | MEDIUM | docs | `CLAUDE.md`'s mobile bullet lists F-151 and F-127 among "**open** findings [that] are mobile-blocking" and parenthesises F-151 as "zero indexes". Both are `fixed` (F-151 2026-08-04, F-127 2026-08-03) and `grep -c '^create index' supabase/schema.sql` returns **15**, applied to both projects. Half of a four-item list is closed, and the false half undercuts the two items that are still open (F-147, F-140) | `CLAUDE.md:102-105` vs ledger rows F-151/F-127, `supabase/schema.sql` (Indexes block) | fixed | 2026-08-07 |
| F-203 | M6 | MEDIUM | docs | "Preview builds use the development configuration, so their filenames are **unhashed**" is false for `chunk-*`. Measured: `ng build --configuration development` emits `main.js`/`polyfills.js`/`styles.css` unhashed but `chunk-2MZNRL47.js`, `chunk-ZVDVWA43.js` … hashed, because the development configuration does not override `outputHashing`. The paragraph exists to say how to test the asset-404 rules on a branch preview; `/chunk-*` is the rule all 19 lazy routes depend on and is the one that *is* testable there, so the doc sends you to skip the only pre-production check of the launch-day defect class | `CLAUDE.md:256-258` vs `angular.json:60-71` and a measured development build | fixed | 2026-08-07 |
| F-204 | M7 | MEDIUM | docs | F-181's canonical row leads with evidence that is no longer true — "`main-6V42CWBM.js` and `chunk-FM3HJAJR.js` both return `200 text/html`" — where `/main-DEADBEEF.js` and `/chunk-DEADBEEF.js` now both measure **404** on the live origin, fixed by `1fa18be`/`5794656`. What remains open is the row's other half (no `withNavigationErrorHandler`; `grep` confirms). Round 16's regression table meanwhile records "F-181 … holds — the trailing-splat fix works" against a row whose canonical status is `open`, a shape `audit:check-ledger` does not catch because it only guards the inverse. Bookkeeping only — the status call belongs to `trippy-production-auditor` | `audit/FINDINGS.md` (F-181's canonical row, and round 16's regression table); live `https://itrippy.net`; `src/app/app.config.ts` | fixed | 2026-08-07 |
| F-205 | M8 | MEDIUM | docs | F-170's "concretely today" clause is void, and it is the part that makes a HIGH read as urgent: it says the repo holds **22** migrations and that "production's migration state **could not be measured** — no link, no access token". Measured today — `supabase projects list` succeeds, the repo holds 25, and production reports **25 local / 25 remote, identical to dev**, including the reactions migration the clause worried was missing behind the live bundle's DELETE call. F-170's structural half (nothing *enforces* parity; the client deploys itself and the schema does not) is untouched and still real | `audit/FINDINGS.md` (F-170's canonical row) vs `supabase migration list --linked` on `mbbgexgpxcljjukjkgav` | fixed | 2026-08-07 |
| F-206 | L1 | LOW | docs | Nine of the ten agent definitions tell their lane to write `audit/YYYY-MM-DD-<lane>.md`; `AUDITOR-CONVENTIONS.md:144` mandates `audit/reports/<lane>/YYYY-MM-DD-<lane>.md`, which is what every report on disk actually uses. Only `trippy-security-auditor.md:295`, the newest file, is right. Low because each sentence defers to the conventions file — but the foldering exists so a run can find the previous report in its lane, and nine files point away from it | the Output section of every `.claude/agents/trippy-*-auditor.md` except `trippy-security-auditor.md`, vs `audit/AUDITOR-CONVENTIONS.md:144` | fixed | 2026-08-07 |
| F-207 | L2 | LOW | docs | The roster is ten and five places still say nine — including this ledger's own header, which is where a lane learns it shares one `F-nnn` space, and the docs lane's own definition, twice. `CLAUDE.md`, `AUDITOR-CONVENTIONS.md` and `audit/README.md` all correctly say ten. (`audit/README.md:30`'s "predate the nine-lane split" is correct history and should stay) | `audit/FINDINGS.md:41`, `.claude/agents/trippy-docs-auditor.md:12` and `:70`, `.github/workflows/ci.yml:34`, `scripts/check-ledger.mjs:5-6` | fixed | 2026-08-07 |
| F-208 | L3 | LOW | docs | `audit/README.md`'s suite table says `baseline.mjs` is "36 probes". It holds 42 named entries (one a cleanup) and this ledger records "Five probes added to the baseline suite — **41/41** passing" at the reactions fix. The count is how a lane knows it ran the whole suite, and with `.env.audit` absent it is currently the only handle on completeness | `audit/README.md:59` vs `audit/probes/suites/baseline.mjs`, and the reactions fix section of this ledger | fixed | 2026-08-07 |
| F-209 | L4 | LOW | docs | `CLAUDE.md` says "Still open from that cluster: F-044's monitoring half (**F-171**)". This ledger says twice that F-044's console-only-monitoring clause carries on as **F-180**; F-171 is the separate server-side uptime row, recorded as *partly answered*, so the citation reads as "being handled" when the F-171 row itself says the workflow would have stayed green through the unstyled outage. `grep -n 'F-180' CLAUDE.md` returns nothing, although `CLAUDE.md:272-274` describes F-180's content exactly | `CLAUDE.md:128` vs F-044's canonical row and round 15's carried-items entry in this ledger | fixed | 2026-08-07 |
| F-210 | L5 | LOW | docs | `schema.sql`'s `experience_members` header still says "owners/admins can manage it". After F-187 the table has no INSERT policy and no UPDATE policy; the only write is `"admins can remove non-owners"`. The 30 lines beneath the header explain the truth thoroughly, which is why this is LOW — but the header is the line that gets skimmed, and "manage it" is precisely what F-187 removed. **Fixed 2026-08-06** alongside the F-190 fix, which rewrote the whole block: the header now reads "members can view the roster; every WRITE goes through a security-definer function", which became literally true the same day when F-190's migration dropped `"admins can remove non-owners"` (the last client-writable operation) in favour of `remove_experience_member()` | `supabase/schema.sql` (the `experience_members` policy block header) | fixed | 2026-08-06 |
| F-211 | L6 | LOW | docs | `ACCEPTED.md` addresses itself to one auditor — "`trippy-auditor` reads this before every run" — where `AUDITOR-CONVENTIONS.md` rule 5 binds all ten. And two entries' "**Watch this one**" triggers fired on launch day without being recorded in the entries: the Nominatim entry still calls a CSP "an open item (audit I3)" and the payment-links entry still says "when a host is chosen, a CSP must still permit these outbound navigations". Both fired 2026-08-04 and both landed benign — recorded only in round 15's notes here, so the next lane re-derives them | `audit/ACCEPTED.md:3`, `:68-82`, `:191-212` | fixed | 2026-08-07 |
| F-212 | L7 | LOW | docs | `Common commands` omits `check:deploy`, `verify:deploy` and `test:scripts` — all three in `package.json`, two of them CI steps, and `check:deploy` the one command that would have caught two of the three launch-day defects. `Directory layout` describes `scripts/` as four things where nine files live, and has no entry for `docs/`, `netlify.toml`, `public/_headers`, `public/_redirects` or `.nvmrc`, all load-bearing per the Hosting section. F-077's class recurring | `CLAUDE.md:49-59`, `CLAUDE.md:37-47` vs `package.json`, `ls scripts/` | fixed | 2026-08-07 |
| F-213 | I1 | INFO | docs | The live origin is not serving HEAD. A production build at `3a8562c` emits `main-O62IJXWK.js` and `styles-ZZPSIMAT.css`; the live `index.html` (fetched `Cache-Control: no-cache`, `age: 0`) references `main-PNUMAR2U.js` and `styles-UCDLSUMH.css`, and both HEAD artifacts **404**. The build is reproducible — `polyfills-5CFQRCPP.js` and all seven `modulepreload` chunks are byte-identical to the HEAD build — so the two that differ are exactly the two `3a8562c` would change. `origin/main == main == 3a8562c`, nothing unpushed; the commit landed 22 minutes before the measurement, so this may be deploy lag. F-188's and F-157's fixes *are* live (the deployed map chunk contains the `textContent` tooltip construction a pre-F-188 build lacks). Filed here only because round 15's "a build at HEAD reproduces the live `index.html` byte for byte" is not currently true and nothing in the repo would say so | `https://itrippy.net` vs a build at `3a8562c`; round 15's notes above | fixed | 2026-08-07 |

### Regression pass, round 17 (docs lane — F-068…F-082)

| ID | How re-verified | Result |
|---|---|---|
| F-068 | `angular.json` test target carries `fileReplacements` to `environment.development.ts`; `CLAUDE.md:177` says dev serves `ng serve` **and** `npm test` | holds |
| F-069 | `schema.sql:819-820` now states grants **are** compared as per-role atoms; `db:check-sync` output names `grants` | holds — but the next sentence of the same comment is a fresh instance of the same class, filed as F-198 |
| F-070 | `ACCEPTED.md:176-184` carries the "Resolved 2026-08-03" paragraph; `expense_splits` still has no INSERT/UPDATE policy | holds |
| F-071 | `scripts/audit-probe.mjs:20-32` documents the direct `node … --file` form and guards the `--` form | holds |
| F-072 | `CLAUDE.md:18-23` fixed; `.claude/agents/trippy-feature-auditor.md:42-44` unchanged since `88d3242` and still lists maps | **regressed** — its canonical row above moves `fixed` → `regressed`, and it is re-reported at HIGH as **F-197**. Strictly, the fix never landed at one of the two locations the row cites |
| F-073 | `supabase/seed.sql:8-18` carries the hash-clearing procedure and the "Seeding data from…" proof-string | holds |
| F-074 | `CLAUDE.md:562-566` records both dev test accounts and where each credential lives | holds |
| F-075 | `npx ng version` → CLI 20.3.32, Angular 20.3.27, byte-matching `CLAUDE.md:78-79` | holds |
| F-076 | `Directory layout` names `migrations/`, `schema.sql` and `seed.sql` with correct roles | holds — stale in a new direction (F-212) |
| F-077 | `lint`, `typecheck`, `test:ci`, `db:seed`, `db:seed:dry` all documented | holds for those five; recurs for the three new scripts (F-212) |
| F-078 | `Verified working` is dated and states what it did not check | holds as a form; contents 30 commits stale (F-199) |
| F-079 | Four `Where` citations into `schema.sql` sampled from recent rows (F-185, F-186, F-187, F-193): all four name **objects**, not lines, per this file's rule at `:12-15` | holds — the convention took |
| F-080 | `trippy-ux-auditor.md:65-68` lists welcome and denies a not-found screen; `app.routes.ts` agrees | holds |
| F-081 | `ACCEPTED.md:216-238` is the delete-and-re-add entry the agent file cites | holds |
| F-082 | `ACCEPTED.md:116-136`'s amendment intact, still declining the grant pair | still open, unchanged — now cross-referenced by F-195, which found a third unrevoked function no entry covers |

Notes on round 17:

- **One regression, and it is the interesting one.** F-072 was closed against two locations and only one was
  edited; its canonical row above is now `regressed`, with F-197 carrying the +1 severity. The sharp detail:
  round 5's *fix note* (`Fixes applied after round 5`) only ever claimed `CLAUDE.md`, and listed F-074/F-080
  — not F-072 — under "agent definitions corrected". So the prose was accurate the whole time and the
  overclaim lived purely in the status column. Nothing in the repo could have caught it: `audit:check-ledger`
  verifies that cited *files* exist, not that they contain the fix, and the docs lane had not run since.
  Every `fixed` docs row whose `Where` names an agent definition is worth this check, because those files
  are edited rarely — five of the ten have been touched exactly once, ever.
- **Two bookkeeping hazards this run hit directly, recorded because they affect how much to trust it.**
  First, an earlier append of this very section did not persist: it was written, `audit:check-ledger`
  printed 213 findings, and the file was later found back at 196 with `git status` clean. Second,
  `.claude/agents/trippy-feature-auditor.md` acquired an uncommitted edit *during* the run which removes
  `maps` from the never-report list — i.e. applies F-197's fix. Neither was this lane's doing. F-197 stays
  `open` against the audited commit `3a8562c` because an uncommitted, unattributed working-tree change is
  not a fix a lane may close on; the next docs run should re-verify it against committed code, and if it
  holds, close F-197 and move F-072 from `regressed` to `fixed` in the same pass.
- **The security fixes are `fixed` on both projects and unprobed, and the docs say so accurately.** F-185,
  F-186 and F-187's migrations were confirmed present in production's history by measurement, and their SQL
  matches `schema.sql`, which `db:check-sync` confirms matches the migrations. No attack was attempted before
  or after. `CLAUDE.md:554-560` states this in full and correctly, including that
  `audit/probes/suites/security-fixes.mjs` (15 probes, six of them deliberate allow-cases) has never run.
  Verified as *bookkeeping*, not as security: the row claims match the code. `trippy-security-auditor` owns
  whether that is enough.
- **F-182, F-188, F-157 and F-116 were spot-checked against the code and all four hold.** `check:deploy`
  exists, runs green, is wired into `ci.yml` after the build, and asserts each of the four things F-182's
  fix needed; `map.component.ts` builds tooltips as DOM nodes and nulls `this.map` behind a `destroyed`
  flag with `clearTimeout` on the pending delay; `expenses-tab.component.html:163` carries
  `[disabled]="expenses.settling().has(split.id)"` against the `settling` signal in `expenses.store.ts:280`.
- **Stated positively rather than filed:** every documented command behaves as documented — `db:push:dry`
  prints both the banner and `"dryRun": true`; `db:check-live`, `audit:probe` and `audit:probe:security`
  each refuse with exactly the message and the variable name their docs promise; `db:status` prints the ref
  first. The whole Netlify section survived live measurement, including CSP byte-identity, HSTS without
  `includeSubDomains`, the `www` 301, the trailing-splat 404s, the four hashed prefixes, the authoritative
  `nsc1-4.squarespacedns.com` records and the `*.netlify.app` wildcard lesson. `schema.sql`'s reasoning
  comments for F-185, F-186, F-187 and F-151 are current and cross-reference the ledger correctly — the
  annotated reference is in better shape than `CLAUDE.md`. The GoTrue rule set matches the auth lane's 60
  measurements clause by clause, and the "exactly one drift event" correction is exactly what that lane
  prescribed.
- **The lane's own definition is stale** (`nine agent definitions`, and the pre-foldering report path), which
  is in F-206 and F-207. Recorded explicitly because an auditor correcting its own brief is the one case
  where "verify before reporting, and not from your own agent file" has to be applied to itself.


## Round 18 — feature work, not an audit — F-150 built 2026-08-05

Not an audit round: `F-150` (invite a friend into an experience) was implemented at the user's
request, and `F-214` below was **found by probing the feature's own security assumption** rather
than by a lane. Recorded here because the ledger is the memory and a finding discovered during
feature work counts the same as one an auditor filed.

Verification: `npm run typecheck`, `npm run lint`, `npm run test:ci` (**240 specs**, up from 226 —
seven for `invitableFriends`, seven for the invitee's dashboard card), `npm run db:check-sync`,
`npm run db:check-live` against **both** projects (129 columns, 57 policies, 16 indexes, identical),
`npm run audit:probe` (**41/41 baseline**, no regression), the new single-user suite
`audit/probes/suites/member-invites.mjs` (**10/10**), and the three-account suite
`audit/probes/suites/invite-flow-e2e.mjs` (**22/22**). Both migrations are applied to **dev and
production**, the latter after a pre-flight backup, with production's policy *expressions* read back
directly — `db:check-live` compares policy names, and F-214's fix kept the name while changing the
clause, so a green schema check could not have proven it landed.

Driven in a real browser, both sides: the inviter's modal (empty picker → friend appears → invite →
"Invited · awaiting response") and the invitee's dashboard (card renders → Accept lands them in the
experience → Decline removes it without joining, confirmed against the database afterwards).

Still not executed: two clients racing the *same* invite (double-accept, accept-while-revoked),
which is `trippy-collab-auditor`'s lane and now has the accounts it needs.

| ID | Ref | Sev | Auditor | Finding | Where | Status | Last verified |
|---|---|---|---|---|---|---|---|
| F-214 | — | HIGH | security | `"users can send a friend request"` pinned `requested_by` and the pair but **not `status`**, so any signed-in user could insert a friendship already marked `accepted` against any user id they could see — and profiles are readable app-wide. **Measured on dev, not read**: the insert returned `status = 'accepted'`. Two consequences: the victim's friends list shows an accepted friend they never accepted, and anything trusting an accepted friendship inherits the forgery — including the friends-only rule on `experience_member_invites`, whose entire premise it defeats. `accept_friend_request()` was already the only legitimate path to `accepted` and already refused self-acceptance; the insert policy simply disagreed with it. Fixed the same day by pinning `status = 'pending'`; the client never sent `status`, so nothing legitimate changed. Re-probed after, on dev and on production's live policy expression: denied | `supabase/migrations/20260805162134_pin_friendship_insert_status.sql`; `supabase/schema.sql` ("users can send a friend request"); `audit/probes/suites/member-invites.mjs` (f214-*) | fixed | 2026-08-05 |

Notes on round 18:

- **The bug was one INSERT away from the feature and invisible to reading.** The invite policy's
  friendship check is correct and was verified correct; it sat on top of a friendship anyone could
  forge. Reading `experience_member_invites` forever would not have shown it — the defect was in a
  different table's policy, written months earlier, and only attempting the write exposed it. A
  policy that pins *who* a row is about may still leave *what state it is in* unpinned.
- **Three accounts, not two, is what proved the boundary.** Two can show "a friend may, a stranger
  may not"; only a third can show that a *non-member who is a friend* still cannot reach in, which
  is a different policy clause. The owner created `dev1/2/3@trippy.local` mid-round for this.
- **F-187's replacement comment predicted this feature's shape and was followed.** It said a bare
  INSERT policy on `experience_members` would reopen F-187 verbatim, and that adding someone to a
  shared space "is a request needing acceptance, not a write". `accept_experience_invite()` is that
  acceptance step; `f150-direct-member-insert-still-denied` proves the roster stayed closed.
- **Deliberately not faked in the probes.** The friends-only *allow* case needs two real accounts,
  so the single-user suite proves only the denial. Self-accepting a friendship to manufacture the
  allow case would have used exactly the forgery F-214 closed — the probe would have passed by
  exploiting the bug it was meant to guard.
- **This file was corrupted and repaired during the round.** A PowerShell `Get-Content -Raw` without
  `-Encoding` read it as cp1252 and wrote it back as UTF-8, mangling 720 sequences (every em-dash,
  arrow and curly quote) in commit `c0af063`. Reversing the round-trip recovered all but 23
  characters, which cp1252's five undefined slots had destroyed outright, so it was rebuilt from
  `07880ca` with the round's edits re-applied. **Never read a UTF-8 file with `Get-Content` in
  Windows PowerShell 5.1** — use `[System.IO.File]::ReadAllText`, or Node, or the Read/Edit tools.


## Round 19 — a restore that un-hardened the database — 2026-08-05

Not an audit round either. `.env.audit` was **present and complete** all along (the "absent from the
working copy" claim in `CLAUDE.md` was stale), so the probes were run for the first time since
2026-08-04 — and `audit/probes/suites/security-fixes.mjs`, written on 2026-08-05 to settle F-185,
F-186 and F-187 and never once executed, was run for the first time ever. It failed 5 of 15.

The failures were not in those three fixes. Every one of them was intact in the migrations and on
production; **dev's database had lost them**, along with much else, to that morning's restore
rehearsal. F-215 below is that defect. The three original findings are now probe-verified rather
than reasoned-about, which is what the suite existed for.

Verification after the fix, all against dev: `npm run audit:probe` (**41/41**, one expectation
corrected — see below), `npm run audit:probe:security` (**15/15**, first ever green),
`npm run db:check-sync`, `npm run db:check-live` (129 columns, 57 policies, 16 indexes),
`npm run test:scripts` (**29**, four new). Migration `20260805175354_reapply_declared_grants`
is applied to **dev only** — production never lost these privileges and the migration is a
deliberate no-op there, but it is still pending on production for history parity.

| ID | Ref | Sev | Auditor | Finding | Where | Status | Last verified |
|---|---|---|---|---|---|---|---|
| F-215 | — | HIGH | prod | A restore **cannot narrow a privilege**, so `db:restore:rehearse` silently un-hardened every revoke the migrations had made. `pg_restore --clean` re-CREATEs each object, Supabase's `ALTER DEFAULT PRIVILEGES` then grant ALL on it to `anon`/`authenticated`, and pg_dump's ACL output is **purely additive** — measured in the dumps themselves: not one `REVOKE` for any public table. Measured on dev after the 15:51/15:55 UTC rehearsals: `profiles` had regained table-level SELECT (F-186's payment handles world-readable again), `comments` table-level UPDATE (column pinning gone), and **eight** security-definer functions EXECUTE for `anon` (F-057 wholesale). The two functions created by a migration applied *after* the rehearsals were the only clean ones, which dated the event. The rehearsal reported **PASSED** throughout: row counts were the only thing verified, and counts cannot see a permission. Production was never affected (its 17:12 UTC dump still carries the hardened ACLs) — but the documented real-restore procedure is "the same sequence into a fresh project", so a genuine disaster restore would have rebuilt production with all of this removed | `scripts/db-restore-rehearse.mjs` (`applyDump`, `verifyPrivileges`); `scripts/backup-common.mjs` (`declaredGrantStatements`, `restrictedPrivileges`); `supabase/migrations/20260805175354_reapply_declared_grants.sql` | fixed | 2026-08-05 |

Notes on round 19:

- **The blast radius is not fully explained, and that is part of the finding.** `profiles` regained
  SELECT and `comments` regained UPDATE, but `media`'s revoked UPDATE survived the same restore.
  Neither candidate mechanism (default privileges re-granting ALL on re-CREATE; the dump's additive
  GRANTs reproducing the recorded set) predicts that mix — one predicts all three break, the other
  predicts none do. So "which privileges a restore loses" is currently unpredictable, which is why
  the fix re-applies *every* declared atom unconditionally and then verifies, rather than targeting
  the ones observed to break.
- **The green run was the evidence.** `db:check-sync`, `db:check-live`, `tsc`, the build and the
  rehearsal's own PASSED verdict were all green while dev sat with its payment handles exposed.
  Each was honest about its scope — `db:check-live`'s scope is "columns, policies and indexes",
  and it says so — but nothing anywhere compared *privileges* to anything. `CLAUDE.md`'s standing
  line that green "never meant the system is sound" earned itself again.
- **A restore is not the inverse of a backup.** The backup was verified (`pg_restore --list`), the
  restore was verified (row counts), both were honest, and the round trip still lost something
  neither measured. This is the same class as the publication defect the first rehearsal caught:
  pg_dump omits a thing, and the restore must put it back. The difference is that the publication
  failed *closed* (realtime stopped, visibly) and this one fails *open*, silently.
- **A probe passed for the wrong reason, and the regression is what exposed it.**
  `anon-cannot-read-profiles` expected `empty` — correct before F-186, when `anon` held SELECT and
  RLS returned no rows. After F-186 the honest answer is `deny` (no grant at all), and the probe
  only kept passing because dev had regressed to the pre-F-186 privilege state. Corrected to
  `deny`. An assertion that is satisfied by both the fixed and the broken state is not an
  assertion.
- **"Fixed" had meant "reviewed" for F-185/F-186/F-187.** All three were closed on 2026-08-05 on a
  reading of the SQL plus a green toolchain, with the suite written to settle them never run —
  exactly the standard the auditing section says is not enough. They are now measured. The lesson
  is not that they were wrong; it is that nobody knew either way for a day.


## Round 20 — feature work, not an audit — the edit cluster, 2026-08-05

`F-142` (edit an experience) and `F-145` (edit an itinerary item) were built at the user's request;
both canonical rows above are now `fixed`. Between them they close MVP item 1's missing "U" and the
worst correction path in the app — until today, fixing a typo in an event's start time meant
deleting it, which cascaded away every attendee and pending invite and left two permanent system
messages in chat.

The two were deliberately built **differently**, and the contrast is the round's main note. F-142
went through a security-definer RPC because an experience edit is procedural: it has to be
creator-only and re-derive state (clearing the geocode cache). F-145 went through column grants
because an item edit is a plain UPDATE whose only rule is "the creator, and only these four
columns". Reaching for the same tool twice would have been wrong once: an RPC for the item would
have re-implemented an UPDATE, and a policy for the experience could not have expressed "clear
latitude when location changed" at all.

What neither approach can do is pin columns in RLS. `WITH CHECK` sees only the new row, so it
cannot tell which columns moved — which is why F-145's four pinned columns live in the grant and
are attacked one at a time in the probe, and why F-142 has no UPDATE policy even now.

Verification, all against dev: two new suites — `audit/probes/suites/experience-edit.mjs`
(**14/14**) and `audit/probes/suites/itinerary-edit.mjs` (**14/14**) — plus `npm run audit:probe`
(**41/41**), `npm run test:ci` (**255 specs**, up from 240), `npm run db:check-live` (129 columns,
**58** policies, 16 indexes), `db:check-sync`, lint and typecheck. Both migrations are applied to
**dev only**; production has neither.

Notes on round 20:

- **Read-backs are the arbiter, again.** A `void` RPC returns no rows and an RLS-filtered UPDATE
  answers 204, so neither verdict alone can distinguish success from silent refusal. Both suites
  therefore re-read every row they touch, and two probes exist only to assert that the *refused*
  writes changed nothing — the check that separates "denied" from "denied, but applied anyway".
- **A probe suite that litters the shared fixture is a probe suite that gets deleted.** The first
  version of the itinerary suite ran against the seeded Kyoto experience and left a tombstoned
  system message behind on every run, because a system message has `author_id = null` and the chat
  delete policy correctly refuses to let any member remove one. It now creates its own experience
  and deletes that, which cascades everything — and asserts the cascade actually emptied.
- **A four-branch ternary in a template fell through silently.** The conflict dialog's confirm
  button labelled itself from a nested ternary over the `PendingConflict` kinds; adding `edit` made
  it read "Remove conflicting events & accept" on a button that saves. Replaced with an exhaustive
  `switch`, which the compiler checks. The button deletes events the user is attending, so a wrong
  verb there is not cosmetic.
- **Still not done for either finding: nobody who is not the creator has been tested.** Both
  suites are single-user, so "another member cannot edit my experience / my item" is asserted by
  reading the policy and the grant, not by attempting it. That needs the three-account suite and
  is the obvious next probe.

| ID | Ref | Sev | Auditor | Finding | Where | Status | Last verified |
|---|---|---|---|---|---|---|---|
| F-216 | — | MEDIUM | prod | A production deploy from a Windows working copy would have shipped a **CSP-blocked theme script**. `src/index.html`'s inline script is allowed by a sha256 in `public/_headers`, and a hash is over bytes: with no `.gitattributes`, git checked the file out CRLF, so a local `npm run build` emitted `sha256-7y39ZWTM8…` where `_headers` declares `sha256-L5ZnCHqv9…` (the LF form) — measured both ways. Netlify builds on Linux, so CI and auto-deploys were never affected and production is correct today; the exposure is the deploy path `CLAUDE.md` documents **while auto-deploys are paused** — `npm run build` then `netlify deploy --prod --dir dist/trippy/browser` from a developer machine. That ships the local bytes, and a blocked theme script is the launch-day Beasties defect over again (unstyled until someone looks). Found by `npm run check:deploy`, which is exactly what F-182 built it for; fixed by pinning `eol=lf` on the three files whose bytes are part of the deployment contract | `.gitattributes` (new); `src/index.html`, `public/_headers`, `public/_redirects`; `scripts/check-deploy-config.mjs` | fixed | 2026-08-05 |

Note on F-216: this is the first defect `check:deploy` caught that was **not** deliberately
reintroduced to test it. It also failed in the useful direction — the check compares the build to
the config rather than trusting either, so a machine-specific build difference surfaced as a
disagreement instead of as a green run. The three fixed rows above it (F-181, F-182, F-183) all
came from the same lesson: **a config that parses is not a config that works**, and only the
bytes that will actually be served can settle it.

Follow-up on round 20, same day — the three gaps that section named as "still not done":

- **The non-creator boundary is now measured.** `audit/probes/suites/edit-permissions-e2e.mjs`
  (**14/14**, `npm run audit:e2e:edit-permissions`) runs three real accounts: the owner, a member
  who joined through a real invite token, and a non-member. Both denials are asserted against a
  member who can *see* the experience and the item — so the refusal is about editing, not about
  visibility, which a two-account run could not have separated. The system chat message is checked
  too, since it is derived from the item by trigger and would have been rewritten by a silent edit
  the row comparison might have missed. The owner's own edit is re-asserted afterwards, because a
  suite that only proves denials passes just as happily against a feature nobody can use.
- **The store logic is covered where a browser cannot be driven.** `itinerary-edit.spec.ts` (7) and
  `experience-edit.spec.ts` (6) bring the suite to **268**. The self-conflict exclusion was
  verified the way this repo verifies checks — by reintroducing the defect and watching the spec
  fail — since without it every edit, including a pure retitle, offers to delete the event being
  edited.
- **Still genuinely not done: nobody has clicked either form.** Signing a browser in requires
  entering a password, which is out of scope for the assistant, so the UI is verified by AOT
  production build, component-level specs and probes — not by use. That is a real gap and is worth
  a human five minutes with `npm start`.

**Rolled out to production 2026-08-05**, at the user's instruction and after a pre-flight
`db:backup --db-only` (299 kB, 610 TOC entries, 25 rows / 22 tables). Three migrations applied —
`update_experience`, `edit_itinerary_items`, `experience_name_not_editable`; the dry run showed
`reapply_declared_grants` was already there, confirming the F-215 fix had landed earlier. Database
before client, deliberately: Netlify auto-deploys are paused, so production runs the older bundle,
and a schema that is *ahead* of the client is the safe half of F-170's unsafe ordering.

Verified on production rather than assumed, because `db:check-live` reports columns, policies and
indexes and **not** functions or grants — the exact blind spot F-215 lived in. `db:check-live` is
green (129 columns, 58 policies, 16 indexes, identical to dev), and the privilege state was read
directly: `update_experience` exists with the **new four-argument signature only** (the original
five-argument form was dropped, not left behind as a second overload anyone could still call),
`itinerary_items` holds no table-level UPDATE for `anon`/`authenticated` with exactly the four
column grants, and all ten previously guarded functions are still `authenticated`-only.

One observation from that read, deliberately not filed as a finding: the new trigger function
`sync_chat_with_itinerary_item` carries PUBLIC and `anon` EXECUTE, exactly as every other trigger
function in this schema does (`handle_new_user`, `notify_chat_of_new_itinerary_item`, …). Checked
rather than reasoned about — PostgREST does not expose trigger functions at all ("could not find
the function … in the schema cache"), so the grant is unreachable. The general question of
anon-executable functions remains F-195.

**F-171 cadence measured 2026-08-05, and the documented figure was wrong by ~9x.** The uptime
workflow is scheduled `*/15` and delivers roughly one run every two hours: over its first 16.4
hours, **9 runs where the cron implies 66** (14%), gaps of 45–158 minutes, median 138. GitHub
deprioritises scheduled workflows on free accounts, so this is the steady state rather than a bad
hour, and tightening the cron cannot help — the schedule is already 4x what is delivered.

Nothing in the workflow is broken; what was wrong is what `CLAUDE.md` and the file's own header
claimed about it ("probes every 15 minutes", "can lag by 15+ minutes under load"). Both now carry
the measured numbers. This does not change F-171's status — production *is* watched — but it does
change what F-171 can be said to promise: an outage is noticed in about two hours, with an observed
worst case over two and a half. That is the number to weigh when deciding whether to replace this
with a real uptime service.

Two corrections to the record made at the same time, both from misreading rather than from the
system:

- The 02:29 UTC failure on 2026-08-05 was the **last pre-fix run**, not an incident.
  `/auth/v1/health` answers 401 without an `apikey` header on both projects, so the keyless step
  failed every run from the moment it shipped until `9b9ff56` added the key at 03:14 UTC. Every
  run since has passed, and production auth was healthy throughout (GoTrue v2.195.0, 200 with the
  key). The already-recorded "its Supabase step was broken from the moment it shipped" clause in
  F-171's canonical row is exactly this, and it was already fixed.
- An assistant reading of that run concluded the endpoint had *newly started* requiring the key and
  that the live workflow lacked it — both false, and produced by a `grep` whose pattern excluded
  the `-H "apikey: …"` line. The workflow has carried the header since 03:14 UTC. Recorded because
  the ledger is the memory: a filtered log is evidence about the filter as much as about the
  system, and "verify before reporting" applies to one's own greps.


## Round 21 — feature work, not an audit — notifications, 2026-08-05

`F-143` was built at the user's request and `F-054` closed alongside it, since both live in the same
table and the second was waiting on the first. The round also turned up a defect nothing had
recorded.

**The app claimed a notification it never sent.** Deleting an itinerary item told the deleter
*"'Sushi dinner' was removed from the calendar — AB, CD were notified."* Nobody was notified: the
only trigger on `itinerary_items` delete tombstones a chat message, and no notification row was
written by that path or any other. The `notifications` table's own comment uses this exact scenario
as its example — the feature had been described in the schema, advertised in the UI, and never
built in between. It is fixed here rather than filed, but it is worth its own line because it is a
different failure from F-143: not "the data is invisible", but "the interface asserts something
untrue about the data".

Verification, all against dev: `audit/probes/suites/notifications-e2e.mjs` (**15/15**,
`npm run audit:e2e:notifications`), `npm run audit:probe` (41/41), `npm run test:ci` (**285
specs**, up from 268 — 8 for the service, 9 for the dashboard section),
`audit:e2e:edit-permissions` (15/15), `db:check-live` (129 columns, **59** policies, 16 indexes),
`db:check-sync`, lint, typecheck. Applied to **dev only**; production has this migration pending.

Notes on round 21:

- **The cascade guard is the part that needed measuring.** Deleting an experience cascades to its
  itinerary items, so the new per-item trigger would fire once per item *on top of* the single
  "experience deleted" notification — twenty-one messages for one action on a twenty-event trip.
  The guard is that during a cascade the parent row is already gone from the transaction's view,
  which is what distinguishes "this item was removed" from "all of this is being removed". No
  policy read shows this; the probe deletes an experience holding two attended items and asserts
  the other member received exactly **one** notification.
- **The suite found four notifications already waiting for a dev user**, left by earlier e2e runs
  that delete experiences. That is F-143 stated as evidence rather than as a claim: rows had been
  accumulating for anyone who was ever a member of a deleted experience, and nothing could show or
  clear them. The suite now sweeps `[e2e]` notifications for both users, including other suites'.
- **Cleanup order is load-bearing and was wrong first time.** Deleting an experience *writes* a
  notification, so any id collected before that point is stale — the first run passed every real
  assertion and failed its own cleanup check. Experiences first, then sweep by body.
- **Adding a dependency to `DashboardComponent` broke a sibling spec**, and only in the full run:
  `dashboard-invitations.spec.ts` did not provide `NotificationsService`, so the real one was
  constructed and reached for `SupabaseService`. Running one spec file in isolation cannot catch
  that class of failure, which is the argument for running `test:ci` before believing anything.

**Rolled out to production 2026-08-05**, after a pre-flight `db:backup --db-only` (305 kB, 620 TOC
entries, 25 rows / 22 tables). `db:check-live` green on production — 129 columns, **59** policies,
16 indexes, identical to dev — and the privilege and trigger state read directly, since
`db:check-live` covers columns, policies and indexes and **not** grants or triggers, which is the
F-215 blind spot: `notifications` holds no table-level UPDATE for `anon`/`authenticated`, the only
column grant is `authenticated.read_at`, all three policies are present (SELECT/UPDATE/DELETE), and
`on_itinerary_item_deleted_notify_attendees` is attached alongside the four existing triggers with
its function security-definer.

Note the deployed client still predates all of this, so on production the notifications section is
not yet visible — but the triggers are live, which means rows will start accumulating for real
users from now, and will be waiting when the bundle ships. That is the right order (schema ahead of
client) and worth knowing: the first production deploy will surface a backlog rather than an empty
list.


## Round 22 — core lane — `2026-08-07-audit.md`

First run of `trippy-auditor` since **round 4** (`0d2b56e`, 2026-08-03) and the first since the
security dimension was split out of this lane on 2026-08-04 — 150 commits, 115 `src/` files and 15
migrations later. **Full**, at `87f63d0`. Report: `audit/reports/core/2026-08-07-audit.md`. Security
rows are not in this lane's regression pass; `trippy-security-auditor` owns them.

Toolchain entirely green: `lint`, `typecheck`, **299 specs** (`test:ci`), `db:check-sync`,
`audit:check-ledger`, `npm audit --omit=dev` (0 vulnerabilities). Probes, all against **dev**:
`audit:probe` **38 passed / 0 failed / 3 skipped of 41**, `audit:probe:edit` 14/14,
`audit:probe:itinerary-edit` 14/14, `audit:probe:client-reports` 10/10,
`audit:e2e:edit-permissions` 15/15, `audit:e2e:notifications` 15/15, `audit:e2e:member-removal`
17/17, and a **new two-account money suite**
`audit/probes/archive/core/2026-08-07-money-invariants.mjs` — **21 passed, 2 failed of 23**, the two
failures being F-217.

The three baseline skips are missing seed data, not policy drift, and are not filed: measured this
run, the probe user is a member of exactly one experience with **one member and zero expenses**.
That fixture is also *why* this round had to write a two-account suite — the baseline runs as a
single user, and a single user is always the payer, so **not one money invariant with two sides had
ever been executed**. Three of them (`mark_split_paid` restricted to `paid_by`, settled shares
leaving both sides, balances summing to zero across two people) are now measured rather than argued.

**Bounds on this run, stated rather than worked around.** `.env.audit` on this machine holds only
`SUPABASE_AUDIT_*` and `DEV_USER_{1,2,3}_*` (→ `dev4`/`dev5`/`dev6@trippy.local`), so
`db:check-live` and `db:backup` cannot run: **no live schema was compared to `schema.sql`**. There
is no browser, so nothing was driven through the UI — every finding below that depends on rendering
or focus is `PLAUSIBLE` and says so. No production traffic of any kind was made.

| ID | Ref | Sev | Auditor | Finding | Where | Status | Last verified |
|---|---|---|---|---|---|---|---|
| F-217 | M1 | MEDIUM | auditor | `create_expense` compares `round(sum(shares))` against `round(p_amount)` and then rounds each share **individually** on insert — sum-then-round is not round-then-sum, so a share set carrying sub-cent precision is admitted and stored as splits that do not add up to the expense. Measured on dev: `[3.334, 6.664]` against 10.00 accepted, stored `[3.33, 6.66]` = **999¢ vs 1000¢**; and `[5.004, 4.994]` (raw total 9.998, not 10.00 at all) likewise accepted. Bound is ±(0.005 × participants + 0.005). This is the one invariant the function exists for — `schema.sql` says so, and `ACCEPTED.md`'s `expense_splits` entry rests the whole no-INSERT-policy decision on it. Unreachable from the shipped UI, which sends `amountCents / 100` (always 2dp), which is exactly the hazard: the guarantee comes from the caller, not the function, so the next one (receipt import, an edit RPC, a native client doing float arithmetic) inherits inconsistent money rows with no error. Balances stay sound — `netBalances` reads splits only, never `expenses.amount` | `supabase/schema.sql` (`create_expense`); `audit/probes/archive/core/2026-08-07-money-invariants.mjs`; `audit/probes/suites/expense-shares-e2e.mjs` | fixed | 2026-08-07 |
| F-218 | M2 | MEDIUM | auditor | The expense **balance card is outside** the loading/`loadFailed` guard that correctly wraps the list below it, so a failed fetch renders **"Everyone's settled up"** directly above "Couldn't load the expenses" — `expenses()` is `[]`, `netBalances([])` is empty, `myBalanceCents()` is 0, and the card's `@else` branch is unconditional. On a *refresh* failure the array keeps its previous contents, so the card shows a stale balance with nothing marking it stale. The lane's reference bug (a failed fetch rendered as a fact) landing on the one surface where the fact is about money | `src/app/experiences/tabs/expenses-tab.component.html:7-53` vs `:109-115`; `src/app/experiences/expenses.store.ts:149-152` | fixed | 2026-08-07 |
| F-219 | M4 | MEDIUM | auditor | The dashboard renders a failed notifications **or** invitations fetch as "you have none". `NotificationsService` builds `loadFailed` with the comment *"Lets the UI tell 'nothing to show' apart from 'couldn't ask' — the F-033 class"* and **no template reads it**; the whole section sits behind `@if (notifications().length > 0)`, so a failed load removes it — taking `notificationError()`, which renders *inside* the section, with it. `MemberInvitesService.loadMyInvites` has no failure signal at all (`if (error \|\| !data) return;`). The two things this screen exists to tell you — an experience you were in was deleted, and someone invited you into a trip — both fail closed and silent | `src/app/core/notifications.service.ts:45-47,71-74`; `src/app/dashboard/dashboard.component.html:121`; `src/app/experiences/member-invites.service.ts:52-72` | fixed | 2026-08-07 |
| F-220 | M3 | MEDIUM | auditor | Deleting an expense destroys **settled** splits with a confirm dialog that says nothing — measured: an expense with one `is_paid` split deleted by its payer, split gone with it, confirm affordance reads only "Confirm delete"/"Cancel". **This is `ACCEPTED.md`'s delete-and-re-add entry asking to be reported**: its Scope line says *"if delete-and-re-add ever silently discards `is_paid` on a split someone had settled, that is a real finding."* The asymmetry compounds it — `payer can delete their expense` keys on `paid_by`, so the only person who can erase the record that a debt was settled is the person who was owed, and the debtor has no copy, no history and no notification | `src/app/experiences/expenses.store.ts:312-327`; `src/app/experiences/tabs/expenses-tab.component.html:172-200`; `audit/ACCEPTED.md` (delete-and-re-add entry) | fixed | 2026-08-07 |
| F-221 | M5 | MEDIUM | auditor | Five buttons inside the itinerary item **`appModal` dialog** remove themselves when clicked ("Edit event", "Delete event", both Cancels, the invite toggle) and nothing moves focus — `experience-detail.component.ts` contains no `afterNextRender`/`.focus()` at all, while `photo-detail.component.ts:85` does exactly this for its own inline edits. Focus falls to `<body>`, and because `ModalDirective` binds both behaviours to the host (`host: { '(keydown)': 'onKeydown($event)' }`), **Escape stops closing the dialog and Tab walks the page behind the overlay** — the trap defeated by a caller rather than by the directive. Filed new rather than as an F-062 regression (whose four sites were re-verified and hold), the same treatment F-063 got against F-039: the itinerary edit shipped 2026-08-05, after that fix, and did not inherit its convention | `src/app/experiences/experience-detail.component.html:183-196,210,270,325,379,392-403`; `src/app/shared/modal.directive.ts:30-35` | fixed | 2026-08-07 |
| F-222 | M6 | MEDIUM | auditor | Every photo in the timeline grid is an `<a>` whose only child is `<img alt="">`, with no `aria-label` — so MVP item 2's shared timeline is up to 50 indistinguishable "link" announcements with no way to choose one. A static scan of all 21 templates for controls with neither text nor an accessible name returns **exactly this one site**, which is also the positive finding: every `<button>` in the app passes. `media.caption` is already selected by the store and carried on `TimelinePhoto` (F-067), so the name is sitting unused in the component | `src/app/experiences/tabs/timeline-tab.component.html:8-13` | fixed | 2026-08-07 |
| F-223 | L1 | LOW | auditor | `createItineraryItem` correctly re-fetches rather than trusting the insert's `RETURNING` (the trigger-ordering workaround), then uses the result as `if (item) { … }` with **no `else`** — and `fetchItineraryItem` returns `null` on any error. A transient failure on that second request leaves the item created in the database, absent from the list and `itineraryError` untouched, while `notify_chat_of_new_itinerary_item` has already posted the announcement — so the event appears in Chat and not on the calendar, and the user re-creates it | `src/app/experiences/itinerary.store.ts:799-808`, `:141-153` | fixed | 2026-08-07 |
| F-224 | L2 | LOW | auditor | `loadPendingFriendInvites` swallows its failure with the comment *"The list is auxiliary"* — it is not: `pendingFriendInvites` is one of the two exclusion sets `invitableFriends()` consumes, and that module's own doc names the consequence. On a failed fetch already-invited friends reappear in the picker and every click fails permanently against `unique (experience_id, invitee_id)` with "Couldn't send the invitation. Try again." | `src/app/experiences/experience-detail.store.ts:150-159`, `:116-121`; `src/app/experiences/invitable-friends.ts` | fixed | 2026-08-07 |
| F-225 | I1 | INFO | auditor | Removing a member **strands their outstanding debt**. The data half is correct and measured so: the unsettled split survives, balances still sum to zero with the departed member in them (`A=2000¢ B=−2000¢`), `create_expense` refuses them as a new participant, and re-admission restores exactly the debt they left with. What is stranded is settlement — the removed debtor cannot see the expense (membership-gated SELECT), the payer cannot build a request link (`payment_handles_for` requires a *currently* shared experience, the F-064 rule correctly applied), `mark_split_paid` stays payer-only, and `balanceParticipants` keeps the departed member in the rendered list while `resolveAuthor` has no roster entry, so the row reads a grey **"?"** owing $20. INFO because removal has **no client UI** (`grep -rn "remove_experience_member" src/app` → `database.types.ts` only); **it becomes MEDIUM the day a Remove member button ships**, and that UI needs a decision about open balances | `supabase/schema.sql` (`remove_experience_member`, `payment_handles_for`, the expenses SELECT policies); `src/app/experiences/expense-math.ts:154-161`; `src/app/experiences/experience-context.ts:74-82` | open | 2026-08-07 |

### Money invariant table, round 22

The lane's mandatory artifact, in full in the report. Summary: **18 invariants, 17 hold, 1 broken.**
Fourteen were tested by execution against a live two-member experience; the remainder-distribution
one is read-and-reasoned (`remainder = total − base·N ∈ [0, N−1]`, so the one-cent loop can never
exhaust the participant list) plus the specs inside the 299 that pass, and the three client-side
ones (integer-cents discipline, `Number()` at the `numeric(10,2)` boundary, preview-equals-submit)
are grep-and-read across `src/app`. The broken one is **F-217**.

Newly measured this round, never previously executed: `mark_split_paid` refused for the **debtor**
(`No unsettled share to mark paid`, `is_paid` re-read `false`); `mark_split_paid` touching only
`is_paid`/`paid_at` (full row snapshot before and after); a settled share leaving **both** sides of
the ledger; balances summing to zero across two real users; and the entire removal → re-admission
money lifecycle.

Two guards confirmed at the wrong layer but not filed, because the outcome is a refusal either way
and neither is reachable from the UI: a negative share is stopped by
`expense_splits_share_amount_check`, and a duplicated participant by `23505` on
`unique (expense_id, user_id)` — both raw Postgres errors the client renders through
`describeWriteError` as a generic "Couldn't add that expense".

### Regression pass, round 22 (core lane)

Full run: every `fixed` row in this lane's dimensions re-verified against current source.
**Nothing regressed.** `last verified` refreshed to 2026-08-07 for the rows below.

| ID | Re-verified how | Result |
|---|---|---|
| F-001 | read the resolver — still `inject(ExperienceService).ready`, now over the reassignable getter | holds |
| F-003 / F-006 / F-007 | read `experience.ts:101-124,139-146,176-178`; `grep` for `toISOString`/`getTime()` across `src/app` → 5 hits, all legitimate. **Zero call sites bypass `toLocalIsoDate`/`todayLocalIsoDate`** | holds |
| F-008 | read `experience-chat.store.ts:43-53` — subscribe still precedes fetch, merge still by id | holds |
| F-015 | read all six store operations; failure signals present in expenses, timeline, ideas, itinerary, chat | holds (the new gaps are different sites — F-219, F-223) |
| F-018 / F-084 | read `modal.directive.ts` in full — dialog semantics, heading-derived label, Escape, Tab wrap both ends, `isConnected`-guarded restore, `[data-modal-initial-focus]` at 3 sites | holds as written; **F-221 is a caller defeating it** |
| F-019 / F-037 | static scan of all 21 templates for controls with no text and no accessible name → **1 site**, a link not a button (F-222) | holds for the sites they named |
| F-020 / F-034 | **17 `maxlength`↔constraint pairs cross-checked, 17 agree**, including the two new inputs (itinerary edit title 120, experience edit location 200). No new unbounded input | holds |
| F-030 | read `chat-tab.component.ts:56-71` | holds |
| F-033 | read `experience-load-state.component.html` — loading / failed+retry / content, three branches | holds |
| F-038 | read all three creation paths including the **new** F-145 edit form (`experience-detail.component.ts:219`) — all reject `end <= start` before the write | holds, including at the new site |
| F-039 / F-051 / F-063 | read `photo-detail.component.ts:101,143,145,209-212,225,253,285` — three separate signals, per-navigation reset, PGRST116 distinguished | holds |
| F-041 | read `member-filter.ts` — still stores *hidden* ids | holds |
| F-042 | read the invite modal — renders a real `inviteExpiresAt` | holds |
| F-050 | read `expenses.store.ts:254-263` — the `P0001` gate intact | holds |
| F-052 | read `friends.service.ts:127` — `throw error` | holds |
| F-053 | read `experience-chat.store.ts:55-62` — `removeChannel` | holds |
| F-055 | read `expenses.store.ts:185-190` **and executed** — a genuinely departed member stays in the rendered list and the projection still sums to zero | holds — now proven against a real removed member, impossible when filed |
| F-061 | read all four photo-detail write paths | holds |
| F-062 | read all four sites (`afterNextRender` + injector at `:85`) | holds; F-221 is the same class at five new sites in a different component |
| F-141 | executed — 5 reaction probes in the baseline, all six palette emoji round-tripping byte-identically | holds |
| F-142 / F-145 | executed — `audit:probe:edit` 14/14, `audit:probe:itinerary-edit` 14/14, `audit:e2e:edit-permissions` 15/15 | holds |
| F-143 / F-054 | executed — `audit:e2e:notifications` 15/15 including the cascade guard | holds at the database; **F-219 is the client half nobody had checked** |
| F-180 | executed — `audit:probe:client-reports` 10/10; read the purge trigger and the `least(greatest(coalesce(p_hours,24),1),168)` clamp | holds |
| F-190 | executed — `audit:e2e:member-removal` 17/17, plus this lane's own removal → re-admission cycle | holds |

Round-4 rows still `open` and re-verified as such: **F-065** (a whitespace-only comment body is
still accepted by the database; the non-empty rule remains client-side only), **F-066**, **F-067**.

Notes on round 22:

- **F-217 is the one to fix**, and it is a rewrite of three lines into one CTE: round each share
  once, up front, and use the *same* rounded set for both the comparison and the insert. It has been
  latent since `create_expense` was written and went unfound for nineteen rounds for a reason worth
  keeping: **the probe user has one experience with one member in it**, so no probe could ever
  construct a multi-share expense. The finding is not that the rounding is subtle; it is that the
  fixture made the whole class untestable.
- **The money core itself is untouched since round 4.** `expense-math.ts`, `expenses.store.ts`,
  `create_expense` and `mark_split_paid` are byte-comparable. Everything around them moved —
  in-app member invites, `remove_experience_member`, experience and itinerary editing, reactions,
  thumbnails, pagination, `notifications`, `client_reports` — and exactly one defect came out of
  that churn (F-221). The other five are older than the churn.
- **Membership's new semantics leave the money intact**, which is the round's main reassurance and
  was measured rather than assumed: removal does not touch splits, balances still sum to zero with a
  departed debtor in them, `create_expense` refuses a removed participant, and re-admission through
  a friend invite restores exactly the prior debt. F-225 records what removal *does* break, which is
  the settlement path, not the ledger.
- **Four of the six MEDIUMs are one sentence**: a failure is rendered as a fact. F-218 says
  "Everyone's settled up", F-219 says nothing at all past a `loadFailed` signal built for this
  purpose and read by no template, F-223 says nothing after a successful create, F-224 expresses the
  failure as a button that can never work. The convention exists (F-033, F-063, `experience-load-state`)
  and each of these is a site it did not reach.
- **Stated positively rather than filed:** integer-cents discipline is intact — the only `* 100`,
  `/ 100`, `.toFixed(2)` and `parseFloat` hits outside `expense-math.ts` are the two documented
  conversion boundaries and one CSS aspect-ratio parse; both `numeric(10,2)` reads go through
  `Number()`; the split preview and the submitted value are literally one `computed`; the remainder
  loops in `splitEvenly` and `sharesFromPercentages` are provably total-preserving; every date call
  site uses the local-calendar helpers; every icon-only *button* in the app has an accessible name;
  every fixed-overlay panel (8 of 8) carries `appModal`; the trigger-ordering workaround is applied
  at both sites that need it (`addExperience`, `createItineraryItem`); and the four
  both-or-neither write pairs added since round 4 (`accept_experience_invite`,
  `remove_experience_member`, invite + membership, item + attendees) are each a single transaction
  or report their partial failure.
- **Handoffs recorded in the report:** security (`mark_split_paid`/`expenses` DELETE key on
  `paid_by` with no membership check; and F-220's deliberate-abuse reading), collab
  (`sendMessage` renders nothing locally, so a channel in `CHANNEL_ERROR` shows a successful post as
  nothing with `chatError` null), docs (**`.claude/agents/trippy-code-auditor.md` has an
  uncommitted working-tree edit prefixing the opening `---` with two spaces, which breaks the YAML
  frontmatter delimiter** — not made by this lane), ux (F-218 is a different branch of F-100's
  unguarded card), feature (member removal is fully built at the database with 17 passing probes and
  has no UI at all).
- **Dev writes disclosed (operating rule 2).** One scratch experience `[audit-r22] money
  invariants`, deleted at the end of the run — cascading 2 expenses, 4 splits, 1 invite token, both
  membership rows and the `experience_member_removals` record, verified by re-reading. One
  friendship between `dev4` and `dev5`, created through the real two-step path and deleted. One
  `experience_member_invites` row, consumed by acceptance. Six refused `create_expense` calls wrote
  nothing. **Swept afterwards:** the experience delete fired
  `notify_members_of_experience_deletion`, writing one notification to `dev5` — removed, and all
  three dev accounts verified back to zero `[audit-r22]` notifications, zero friendships and zero
  member invites. Not cleanable: the baseline suite's usual one `deleted_comments` archive row.
  **No production traffic of any kind.**

### F-218 fixed (2026-08-07, on `main`)

The balance card now leads with a `loadFailed` guard: a failed fetch renders **"Balances
unavailable"** in place of the headline, and the per-member list is gated on the same signal — so a
refresh failure no longer shows a stale balance either, which was the finding's second half. Three
template edits, no store change, exactly the fix sketch.

Verified in both directions: `src/app/experiences/tabs/expenses-balance.spec.ts` (5 specs, suite now
**304**) stubs the store's signals and asserts the failed-first-load and failed-refresh renders,
plus recovery when a later refresh succeeds — and the two failure-mode specs were run against the
unfixed template and **failed**, which is this repo's standard for believing a new check checks
anything. Deliberately unchanged: the settle-up card and the expense list below, which were already
guarded (the list) or empty-on-first-failure (settle-up); the stale-refresh exposure of the pay
links is real but is F-189/F-116 territory, not this card's.

### F-217 fixed (2026-08-07, migration `20260807111624_create_expense_share_rounding`, dev)

Each share is now rounded to cents **before** summing, so the total `create_expense` compares
against `round(p_amount, 2)` is the total of the values it inserts — the report's fix sketch, minus
the CTE: `round()` is deterministic, so `sum(round(share))` in the check statement and
`round(share)` in the insert statement are the same set without materialising it. The error message
now reports the rounded total too, naming the values that would have been stored rather than the
raw ones the caller sent.

Verified by attempting the writes: the F-217 probes are promoted from the one-shot archive suite
into a permanent two-account suite, `audit/probes/suites/expense-shares-e2e.mjs`
(`npm run audit:e2e:expense-shares`, **10/10** against dev after the push). The two probes that
measured the defect now refuse — `[3.334, 6.664]` vs 10.00 answers "Shares total 9.99, but the
expense is 10.00" — with read-backs asserting each refusal left no expense row behind. Also probed:
the well-formed control still lands, a sub-cent set whose *rounded* values do sum (`[3.331, 6.669]`)
is accepted and stored as exactly `[3.33, 6.67]`, and the gross mismatch the baseline has always
covered still refuses. Two accounts because the defect needs two shares: with one share, rounding
the share and rounding the sum are the same operation, which is why nineteen rounds of the
single-user baseline never saw it. Baseline re-run after the migration: 38/41, the 3 data skips.
`db:gen-types` re-run and produced a zero diff, as a body-only replace should. **Dev only** —
production still runs the old function body; this is its only pending migration.

## Round 23 — ux lane — `2026-08-07-ux.md`

First run of `trippy-ux-auditor` since round 6 (`abb39a2`, 2026-08-03) — ~135 commits later, so
most of the audited surface postdates this lane's last screenshot. **Full**, at `04ae3fd`.
Report: `audit/reports/ux/2026-08-07-ux.md`.

Instrument: the Claude-in-Chrome extension was unusable this run (two browsers connected; the MCP
layer demands a selection via tools this agent does not have — stated as a bound after three
attempts), so the run drove a **headless Chrome 151 over the DevTools Protocol** — real viewport
emulation at 390×844 (mobile+touch) and 1280×900/720, real key events, real screenshots, in-page
measurement for every number. Two accounts live (`dev4`/`dev5@trippy.local`), so the invitation
card, the notifications section, two-author chat, reactions-from-another-user and the non-owner
photo view were all observed rather than inferred. Dev writes (two scratch experiences with full
content, one friendship, one in-app invite) created and cleaned up through the app's own paths;
the only possible residual is two storage objects if experience-delete does not remove them.

Headline results: **zero horizontal overflow** on every route at 390 in both schemes; **focus
visibility passes** at all 22 real Tab stops sampled (including the new reaction buttons); the
**trippy theme honors its contract** (no `filter` anywhere sampled, balance dot emerald, photos
untouched, `getAnimations()` 5→0 under emulated `prefers-reduced-motion: reduce`); the four
round-6 fixes **hold under re-measurement**; and F-218's "Balances unavailable" state was observed
rendered for the first time. All 24 round-6 rows still open were re-verified as still present —
`last verified` refreshed to 2026-08-07 on the canonical rows. F-221 (core lane's row) was
observed live: focus → `BODY` after a focused click on "Edit event", the dialog survives Escape,
and five consecutive Tab stops land on page chrome behind the overlay.

| ID | Ref | Sev | Auditor | Finding | Where | Status | Last verified |
|---|---|---|---|---|---|---|---|
| F-226 | M1 | MEDIUM | ux | The dashboard **invitation card truncates the experience name to ~13 characters at 390 px** — "[audit-ux] Lis..." rendered for a 30-char name, measured with a real invite. The name `<p>` is `truncate` inside `flex-1 min-w-0` sharing a row with the `shrink-0` Accept/Decline group, so the name shrinks to a stub before the buttons ever wrap. The card is the entire in-app invite experience and the name is the one fact it exists to convey, at the moment the user must choose Accept or Decline | `src/app/dashboard/dashboard.component.html:91-95` | fixed | 2026-08-07 |
| F-227 | M2 | MEDIUM | ux | Every surface shipped after the F-085 tap-target fix reintroduced sub-44 px targets, measured at 390: reaction buttons **40×30** (all six), per-friend "Invite" in the invite modal **37.2×20**, notification dismiss X **24×24** beside "Mark read" 75×**24**, "Mark all read" 76×**16**, comment Edit/Delete 21/35×**32.5**. The F-085 sites themselves all still measure ≥44 — the fix held as a batch of sites and failed as a convention (the F-221-vs-F-062 shape). Filed new rather than as an F-085 regression for that reason | `photo-detail.component.html` (reactions), invite-modal friend picker, `dashboard.component.html:133-138,172-188` | fixed | 2026-08-07 |
| F-228 | M3 | MEDIUM | ux | **No surface inside an experience ever shows a member's name.** `ExperienceMember` is `{id, initials, color}` — the SELECT fetches `display_name` and the very next `.map` discards it — so the balance list renders `.initials` in its *name* slot ("DE −$30.00"), expense meta reads "paid by DE", attendees read "DE (you) · host", and chat/comments show an unlabelled circle. Observed with two live accounts that both render **"DE"**: identical members, distinguishable only by circle color — the one signal F-087's 7-of-8 palette contrast failures degrade. Fix is one field carried through the map plus four existing text slots | `src/app/dashboard/experience.ts:1-5`, `experience.service.ts:87`, `expenses-tab.component.html:35` | fixed | 2026-08-07 |
| F-229 | L1 | LOW | ux | While expenses **load**, the balance card claims "Everyone's settled up" with a per-member "settled" list — observed under a blocked fetch: the card sits above the `@if (expenses.loading())` guard and derives from members (present) + expenses (`[]`). F-218's fix added the `loadFailed` branch to the card but not a `loading` one, so the sentence it was filed to suppress still shows during every fetch — a flash on fast connections, a standing claim on slow ones | `src/app/experiences/tabs/expenses-tab.component.html:10-60` vs `:115` | fixed | 2026-08-07 |
| F-230 | L2 | LOW | ux | Three signed-out screens, three brand treatments: welcome renders the bare pin + lowercase indigo "trippy" wordmark; login renders a **dark rounded-square image** with "Trippy" capitalized and a baked-in tagline (pixels — cannot theme, and sits as a navy card on the white light-mode page); signup/reset use a small left-aligned pin with no wordmark. Two logos and two capitalizations between "Get Started" and the form it leads to | `welcome.component.html:3-8`, `login.component.html` (logo block), `signup.component.html` | fixed | 2026-08-07 |
| F-231 | L3 | LOW | ux | Itinerary event blocks are the smallest type in the app on its densest surface: titles **10 px/600** white on indigo-500 (4.47:1 — a ratio that only passes for large text, which 10 px is not) and times **9 px** at `rgba(255,255,255,0.8)`, compositing to **≈3.2:1**. Measured on rendered blocks at 390 | `itinerary-tab.component.html` (event block title/time) | fixed | 2026-08-07 |
| F-232 | L4 | LOW | ux | An experience created without a location renders an orphaned leading separator in the hero subtitle — **"· Sep 11 – 12"** — because the `location · dateRange` join is not conditional on location, which the form treats as optional. Observed on a scratch experience | `experience-detail.component.html` (hero subtitle) | fixed | 2026-08-07 |

Material re-shapes recorded on existing rows (status unchanged, canonical rows untouched):

- **F-094 is half fixed.** `bc37038` removed the documents bullet from the welcome screen, but the
  **delete-experience dialog still says "…expenses, and documents"** (observed live), the emoji
  bullets remain, and the two CTAs still both navigate to `/login` — now worse than when filed,
  because `/signup` exists and "Get Started" lands a new user on "Welcome back — enter your
  details."
- **F-106 is half fixed.** `/join/<garbage>` is now a designed screen (headline, explanation,
  back link — observed). Divergence remains: the dashboard failure state has icon + **Try again**;
  the expenses failure state observed this run has neither and asks the user to "reload the page"
  while keeping an active **Add expense** button under "Balances unavailable".
- **F-087 is partially improved.** Expense meta moved to the fixed muted token (**4.83/6.99**,
  passing), but chat timestamps still **2.43** light / **4.16** dark, the expense Delete link
  **2.54** light, the balance headline still `emerald-600` at **3.77**, and the avatar palette is
  untouched — **7 of 8 entries still fail** (amber 2.15 … violet 4.23; only indigo passes).
- **F-101's pattern spread**: the new Friends page's **"Remove"** un-friends on a single tap with
  no confirmation (executed during cleanup), alongside the unchanged 89.9×16 "Revoke this link"
  (revocation executed — no confirm step appeared).
- **F-108 gained desktop evidence**: at 1280 the photo detail is the stretched phone layout — a
  1,162 px Download button and ~190-character comment lines.

### Regression pass, round 23 (ux lane)

| ID | Re-verified how | Result |
|---|---|---|
| F-083 | fresh loads at three viewports: cover/`<main>` **230.4/367.6** (1280×720), **288/490** (1280×900), **219.4/490.6** (390×844) — the fix's exact recorded numbers | holds |
| F-084 | `document.activeElement` after opening the delete-experience dialog → **Cancel**; Escape closes it; the conflict dialog (second `data-modal-initial-focus` site) also opens on Cancel | holds |
| F-085 | sub-44 census at 390: tab pills, back chevrons, itinerary "+", member-filter chips all ≥44 (absent from the census); comment Edit/Delete grew 16→32.5 | holds at its sites; the class recurring on post-fix surfaces is **F-227**, filed new |
| F-090 | trippy active pill `filter: none` / `animationName: trippy-drift`; balance dot `rgb(16,185,129)` + `aria-label` intact; emulated reduce-motion drops `getAnimations()` 5→0 | holds — and the animation was observed running in an active tab this time, closing round 6's "not observed: the motion itself" caveat |

---

## The failed-fetch batch — F-219, F-223, F-224, F-229 fixed (2026-08-07, on `main`)

Not an audit round. Four rows from rounds 22 and 23 closed together because they are one defect —
**a pending or failed fetch rendered as a fact** — which both rounds arrived at independently: the
core report's own summary is *"four of the six MEDIUMs are one sentence"*, and the ux lane then
found F-229, the **loading** half of the very card F-218 had guarded for **failure** that morning.
Fixing them one at a time would have re-learned the same lesson four times.

The class already had a convention (F-033, F-063, `ExperienceLoadStateComponent`). What these four
show is that a convention with no enforcement reaches only the surfaces someone remembers — the
same shape as F-227, where the F-085 tap-target fix held at every site it touched and propagated to
none of the surfaces built afterwards.

| ID | What now happens instead |
|---|---|
| F-219 | Both dashboard sections render when their fetch failed, each with a reason and a **Try again**. `MemberInvitesService` gained the `_loadFailed` signal `NotificationsService` had already modelled; `DashboardComponent` exposes both. This also un-hides `notificationError`, which was rendered *inside* the section a failed load removed |
| F-223 | A created itinerary item whose read-back fails sets `itineraryError` instead of returning silently — the event was written and already announced in chat, so saying nothing left it in Chat and off the calendar, and the user created it twice |
| F-224 | The swallowed `catch` in `loadPendingFriendInvites` sets `pendingInvitesLoadFailed`, rendered above the friend picker. The comment claiming the list was "auxiliary" was wrong and is replaced by what it actually feeds — one of `invitableFriends()`'s two exclusion sets |
| F-229 | The balance card guards `loading` before `loadFailed`, so "Everyone's settled up" is claimed only by a load that succeeded. The per-member list is gated on both |

Also closed here, from round 23's INFO folded into F-106: the expenses failure state now offers
**Try again** rather than telling the user to reload the browser. F-106 itself stays open — its
other half (the `/join` dead end, the divergent iconography) is untouched.

**Verified in both directions.** `npm run test:ci` is **315** (up from 304): 11 new specs, 6
extending `expenses-balance.spec.ts` and 5 in the new `dashboard-load-failures.spec.ts`, which
asserts the distinction the signals exist for — empty renders nothing, failed renders a reason and
a retry, and a successful retry clears it. The four fix files were then **reverted and the suite
re-run**: 8 of the 11 failed, naming each surface. The other 3 assert states that already held
(genuinely-empty, post-load, post-recovery) and are there to stop the fix over-firing. `lint`,
`typecheck` and a production build are green.

**Not fixed, and worth naming:** F-223 and F-224 are still verified by reading rather than by an
induced failure — both need request interception, which is a browser lane's instrument, not a
spec's. The *rendering* of every branch above is spec-covered; the *trigger* for those two is not.

---

## The tap-target batch — F-226, F-227, F-232 fixed, F-233 filed (2026-08-07, on `main`)

Not an audit round. Round 23's three remaining mobile rows, closed together — and the round's own
diagnosis of F-227 acted on rather than just recorded: *"F-085 was fixed as a batch of sites, not
adopted as a convention, so every surface built since regressed the class."* Fixing seven more
sites without changing that would have queued up round 24 to find the eighth.

| ID | What now happens instead |
|---|---|
| F-226 | The invitation card's text block is `basis-full sm:basis-auto`, so below `sm` the name takes its own line and the buttons drop beneath it, and the name is `line-clamp-2` rather than `truncate`. Sharing a row, the text could shrink to zero before the button group ever wrapped — which is why a 30-character name rendered as 13 |
| F-227 | The seven measured sites now carry explicit `min-h-11`/`min-w-11` (44 px): reaction pills, per-friend Invite, notification "Mark read" / "Mark all read" / dismiss, comment Edit/Delete/Cancel, and "Revoke this link" |
| F-232 | The location separator is conditional. Fixed at **four** sites, not the one filed — the hero was the one observed, but `grep` found the same unguarded `{{ location }} · {{ dateRange }}` on the dashboard card, the calendar and the map |

**The enforcement, which is the point of the batch.** `src/app/dashboard/dashboard-tap-targets.spec.ts`
renders the real component and **measures** every button with `getBoundingClientRect()`. This works
because karma loads `src/styles.css`, so Tailwind classes genuinely apply in the test — verified
directly by a spec that fails if the boxes measure zero, since a silently unstyled fixture would
make every assertion pass vacuously. It is scoped to the dashboard because that is the surface a
spec harness can currently build; photo-detail and the invite modal need their own, and the
`measuredControls()` shape is what they should reuse.

**The measurement agrees with the browser.** Run against the pre-fix markup, the spec reports
`"Mark all read" 76.2×16.0, "Mark read" 75.4×24.0, "Dismiss notification…" 24.0×24.0` — the round-23
census's numbers to the decimal, produced by a different instrument (karma + CDP-less Chrome vs. the
lane's headless CDP session). That is worth more than the fix: it means this class can now be
regression-tested in CI, where the ux lane's browser cannot go.

| ID | Ref | Sev | Auditor | Finding | Where | Status | Last verified |
|---|---|---|---|---|---|---|---|
| F-233 | — | LOW | ux | The app's **shared primary button** (`rounded-lg px-4 py-2`, used at **36 template sites**) measures **36 px tall** — under the 44 px floor this lane measures against, though clear of WCAG 2.2 AA's 24 px (2.5.8). Found by the F-227 enforcement spec on its first run, on controls round 23's census did not list: `+ New Experience` 153.1×36.0, `Accept` 79.6×36.0, `Decline` 84.3×38.0. Deliberately **not** swept into the F-227 fix: raising it is an app-wide density change affecting every screen, which is a design decision rather than a defect repair, and doing it silently inside a bug-fix commit is how a visual identity drifts. Exempted **by name with this row attached** in `dashboard-tap-targets.spec.ts`, and a further spec fails if an exemption stops matching anything, so the list cannot rot into a lowered bar | `src/app/dashboard/dashboard-tap-targets.spec.ts` (`PRIMARY_BUTTON_EXEMPTIONS`); the `rounded-lg px-4 py-2` pattern across 36 templates | fixed | 2026-08-07 |

Notes:

- **F-232 is the F-227 lesson in miniature, and it happened inside this very batch.** The finding
  named one site; the same defect was live on three more that no audit had reached. Fixing only
  what was filed would have left three-quarters of it in place — a reminder that a finding is one
  *observation* of a defect, not its extent.
- **What is still not enforced anywhere:** the floor holds on the dashboard by measurement, and on
  every other surface only by the care taken in this commit. That is a better position than
  yesterday and not a solved problem; the honest summary is that F-227's class is now *testable*,
  and tested on one screen of eight.

---

## F-228 fixed — people have names again (2026-08-07, on `main`)

`ExperienceMember` was `{ id, initials, color }`. The members SELECT fetched `display_name` and
dropped it in the very next `.map`, so every surface inside an experience rendered humans as
two-letter codes — including the balance card, where "DE −$30.00" is a claim about money owed by a
person whose name the client had in hand and threw away. Two members called "Dev 4" and "Dev 5"
were both "DE", separable only by avatar color, which is the signal F-087's contrast failures
degrade.

The type now carries `displayName`, and it is rendered wherever a name slot already existed: the
balance list and its "paid by" line, expense split rows, the expense-form participant list, the
itinerary attendee list ("Who's going"), the member filter chips, "Suggested by" on ideas,
"only visible to" on private items, and the "deleted by" line in chat. Avatar circles keep their
initials as the visual and gained a `title`, so the name is reachable without changing any layout.
Three construction sites got the field: the service's real mapping, and the two `'?'` fallbacks in
`ExperienceContext`/`photo-detail` (which now say `You` and `Unknown user`).

**The part that needed a decision, not just a field.** `handle_new_user` defaults `display_name` to
the **raw email** (F-124, still open, measured at 2 of 5 profiles on dev). Rendering names where
only initials had appeared would have converted that latent defect into members reading each
other's email addresses — so `presentableName()` reduces a display name that is *entirely* an
address to its local part (`ada@example.com` → `ada`), and initials are derived from that same
presentable form. A name that merely contains an `@` ("Ada @ Work") is left alone: the goal is not
printing an address, not reformatting names.

That **narrows F-124 and does not close it** — its row stays open. The fix for F-124 is collecting
a real name at signup, and the local part of an address is still not a name anyone chose to show.
What this does mean is that the surface area of F-124 stopped growing at the moment F-228 would
otherwise have multiplied it.

**Verified.** `npm run test:ci` is **327** (up from 320): 7 new — 6 in
`src/app/dashboard/presentable-name.spec.ts` pinning the helper's narrow rule (bare address,
plus-addressing, subdomains, the `@`-containing name, empty input, and the initials composition),
and 1 asserting the balance list renders the name. The rendering spec was run against the unfixed
template and **failed**. `lint`, `typecheck` (app *and* spec projects — the type change surfaced one
stale fixture in `chat-composer.spec.ts`) and a production build are green.

**Not done, deliberately:** chat and comment *messages* still show a colored circle with no name
beside the bubble. The report called that "a separate design decision" and it is — a name label per
bubble changes the conversation layout, unlike every slot above, which already had a place for text.

---

## F-231 fixed — and the finding understated itself (2026-08-07, on `main`)

The itinerary's event blocks rendered 10 px titles and 9 px times at 80 % white, on the app's
densest surface. Fixed as sketched — 12 px title, 11 px time, full white, and the time line hidden
below 40 px of block height instead of the type shrinking to fit a 24 px minimum block.

**But the contrast half of the finding was worse than measured, and that is the part worth
recording.** The report measured white on `indigo-500` at 4.47:1 and called it marginal. The block
background is not indigo — it is *the owner's* color, drawn from the same eight-hue palette the
avatars use, and computing all eight against white gives:

```
indigo 4.47   violet 4.23   rose 3.67   orange 2.80
sky    2.77   emerald 2.54  teal 2.49   amber  2.15
```

**Every one fails AA**, and indigo — the case that got measured — is the *best* of them. A block
owned by the wrong member was carrying white text at 2.15:1. Raising the type size alone would have
left that untouched and let the row close looking handled.

So text-bearing surfaces now use a parallel `-700` palette (`blockColorForId`), same hue per member,
where all eight pass: amber is the new worst at 5.02. Avatars are unchanged and still use `-500` —
they carry two initials, not prose, and their contrast is **F-087**, which stays open and is not
narrowed by this.

**Kept as a literal parallel array, deliberately.** `color.replace('-500', '-700')` would produce
class names that appear nowhere in the source, and Tailwind's JIT only emits what it can find — the
styles would have silently not applied. Verified the other way too: all eight `bg-*-700` classes are
present in the built `styles-*.css`.

**Verified.** `npm run test:ci` is **332** (up from 327). `src/app/dashboard/member-colors.spec.ts`
computes the ratios from Tailwind's hex values rather than restating the numbers above, so a
re-tuned hue redoes the arithmetic instead of inheriting a stale comment. It also pins the two
palettes to the same length and hue order, since nothing else keeps literal arrays in step, and
asserts the *avatar* shades still all fail — if one ever passes, this fix's rationale needs
re-reading. Regression-checked by swapping one block entry back to `-500`: four specs failed,
naming `bg-amber-500 2.15:1`. Lint, typecheck and a production build are green.

---

## F-230 fixed — one brand, at three sizes (2026-08-07, on `main`)

Five signed-out screens carried three brands: welcome a 128 px pin above a 5xl lowercase wordmark;
login a 176 px composite **image** with "Trippy" capitalised and a tagline baked into the pixels;
signup, forgot-password and reset-password a bare 56 px pin with no wordmark at all. The in-app
header was a fourth scale. Walking from "Get Started" into the form it leads to changed the logo,
the capitalisation and the type treatment on consecutive screens.

`src/app/shared/brand-mark.component.ts` is now the only place any of that is decided — the pin
plus the lowercase indigo wordmark as **live text**, at `sm` (in-app header) / `md` (auth forms) /
`lg` (welcome hero), inline or stacked. All six call sites use it. Shared rather than repeated for
the reason `ExperienceLoadStateComponent` is: this defect *is* repetition, and the seventh screen
should get the brand right by default instead of by remembering.

Two things follow from the wordmark being text rather than pixels, both of which the composite got
wrong: it themes (that image rendered as a dark navy card on a white page in light mode, and
dark-on-dark in dark mode — it had no correct scheme), and it scales without a second asset.

**`trippy_logo_full.png` is deleted**, not merely unreferenced. It was 1.3 MB and its only consumer
was the login screen; the assets glob is `src/assets/**`, so an unreferenced file keeps shipping —
confirmed by checking `dist/` before and after. That is a first-impression screen shedding 1.3 MB.
The remaining `trippy_logo_icon.png` is **1.45 MB** for a mark rendered at 40–128 px, which is worth
a finding of its own and belongs to the scale lane; not filed here because this lane's rows are
about appearance, and handing it over is the convention.

**Verified.** `npm run test:ci` is **338** (up from 332). `brand-mark.spec.ts` pins the properties
that made the drift visible rather than class strings that would just restate the template: the
wordmark is live text and lowercase at every size, the source is the pin and never `logo_full`, the
`alt` is empty (the wordmark beside it is already the name, so a filled alt announces the brand
twice), mark and wordmark scale together, and stacked/inline resolve to the right flex direction.
One implementation note worth keeping: specs that render more than once must
`TestBed.resetTestingModule()` first — three failed on that before the reset was added, which is
the same trap `dashboard-invitations.spec.ts` documents from the other direction. Lint, typecheck
and a production build are green.

---

## F-233 fixed — the floor has no exemptions now (2026-08-07, on `main`)

Filed hours earlier in the tap-target batch, when the new measuring spec caught the app's shared
primary button at 36 px on its first run. It was exempted **by name with this row attached** rather
than swept, because raising it changes the density of every screen and that is a design decision
rather than a defect repair. The user's call, made the same day: raise it.

All **36 sites** move from `rounded-lg px-4 py-2` (36 px) or `py-2.5` (40 px) to `py-3` — exactly
44 px, since `text-sm` is a 20 px line box and `py-3` adds 24. Uniform `py-3` rather than
`min-h-11`, which was the batch's idiom for icon controls, because five of the 36 are **anchors**
styled as buttons (`block w-full text-center …`): a `<button>` centres its content inside a
min-height, an `<a>` does not, and those five would have grown a block of dead space under the
label instead of a taller target.

**The exemption list is gone, not trimmed** — along with the spec that existed to fail when an
exemption stopped matching anything, which now has no subject. `MIN_TAP_TARGET_PX` applies to every
button the dashboard renders with nothing carved out, which is the state that makes the constant
mean something. That was the point of writing the exemption with a finding attached rather than a
comment: it was designed to be deleted.

**Verified.** `npm run test:ci` is **337** — 338 minus the exemption-hygiene spec. The floor spec
passes with no exclusions, having failed on `"+ New Experience" 153.1×36.0, "Accept" 79.6×36.0,
"Decline" 84.3×38.0` when it was first written. Lint, typecheck and a production build are green;
initial bundle 557.72 kB / 139.63 kB transfer.

**Scope, stated plainly:** this closes the `rounded-lg px-4 py-2` family. Other button shapes in
the app (pill controls, icon buttons outside the dashboard) are unmeasured — the floor is enforced
by spec on one screen and by care everywhere else, unchanged from F-227's note. What is different
is that the app no longer has a *documented* sub-44 control.

---

## F-094 fixed — the welcome screen's two calls to action lead to two places (2026-08-07, on `main`)

Filed in round 6 as two defects sharing a row. The documents half was fixed in `bc37038` when the
phantom feature was cut from the welcome copy; round 23 found the other half **worse than when
filed**: `getStarted()` and `signIn()` were methods with identical bodies that both navigated to
`/login`, and once `/signup` shipped that meant the primary call to action dropped every new
visitor onto *"Welcome back — enter your details."*

Raised by the user from the app rather than from the ledger — "the main get started button takes
you to the same place that 'I already have an account' does" — which is the same defect arrived at
by using the product.

**Get Started → Create account → `/signup`.** The second CTA keeps `/login`. Both are now
`routerLink`s rather than buttons with click handlers: navigation is the whole behaviour, so
middle-click and open-in-new-tab work, and there is no handler left to drift out of agreement.
`WelcomeComponent` is empty as a result — its `Router` injection is gone, and the destinations sit
side by side in the template where a reviewer sees them together, which is the property whose
absence let two identical methods survive since round 6.

**Verified in the running app**, not only by spec: `Create account` lands on `/signup`
("Create your account", name/email/password), and `I already have an account` lands on `/login`
("Sign in"). The copy chain reads consistently — the CTA, the page title and its submit button all
say some form of *create account* — and the round-23 brand-mark fix (F-230) was visible on both
destinations while checking.

**Verified by spec**, `src/app/welcome/welcome.spec.ts` (6, suite now **343**): the two CTAs point
at `/signup` and `/login` respectively; **the two destinations differ**, asserted on its own so a
future edit that makes them agree again fails by name rather than by a label check; the primary
action's label mentions an account; the legal links stay reachable from the signed-out screen
(F-172's surface); and the component still holds no navigation logic. Lint, typecheck and a
production build are green.

---

## F-105 fixed — the welcome screen, polished (2026-08-07, on `main`)

Follow-on to F-094, at the user's request to polish the screen rather than only correct its links.
F-105's three clauses, and what each became:

- **`max-w-sm` at every width.** The shell is now `max-w-sm sm:max-w-2xl`, and the three feature
  items are a `sm:grid-cols-3` row — icon beside text on a phone, icon above centred text above the
  breakpoint. At 1280 the screen was a 384 px ribbon with the page empty around it; measured after,
  the content fills a 672 px column with the features spread across it. The **buttons deliberately
  keep phone width** inside the wider shell: a 672 px-wide "Create account" is not a better button.
- **No `hover:`/`transition` on the primary button.** Both calls to action now have hover states and
  transitions, as do the legal links. The secondary was a bare text button with no affordance at
  all; it now has a tinted hover.
- **A different radius.** Kept at `rounded-xl`, **deliberately, and this is the one clause not
  followed.** That control is 60 px tall; `rounded-lg`'s 8 px corners read as a mistake at that
  scale rather than as consistency with the 44 px button family. Recorded here rather than left for
  the next round to re-report.

**The emoji went too**, which round 23 listed under F-094's evidence rather than as its own row.
📸 💸 🗓️ were three different art styles at three different weights, each chosen by the OS, none
themeable. They are now the app's own 24×24 stroke icons in tinted discs, reusing the **dashboard's
shortcut treatment** (indigo/emerald/amber) so the signed-out screen and the signed-in one share a
visual language. The list is component data rather than three hand-written blocks, so the three
cannot drift apart structurally.

One editorial change made from looking at the rendered result: "Plan itineraries and ideas
**together**" lost its last word. It was the only label that wrapped to two lines in the 3-up row,
and it repeated the tagline's own "— together." directly above it.

**Verified in the browser, both schemes and both widths**, after the user signed out — the screen
sits behind `guestGuard`, and a warm session had been redirecting `/` to `/dashboard`. Two notes
for the next person driving this: the earlier welcome screenshots in this session were captured in
the window *before* the session resolved, not from a signed-out state; and `matchMedia('(min-width:
640px)')` answered `true` from the extension's context while the page rendered at a 375 px viewport,
so it is not a trustworthy width probe — `window.innerWidth` and a computed `grid-template-columns`
agreed with each other and with the pixels.

**9 specs** in `src/app/welcome/welcome.spec.ts` (suite **345**), including one that fails if any
`\p{Extended_Pictographic}` character returns to the screen. Lint, typecheck and a production build
are green; initial bundle 558.02 kB / 139.64 kB.

## Round 24 — security lane — `2026-08-07-security.md`

**Full**, at `438a3a6`. Report: `audit/reports/security/2026-08-07-security.md`. The second run of
`trippy-security-auditor`, and the first with instruments: round 16 ran with `.env.audit` believed
absent, no browser and no `db:check-live`, so **every authenticated database claim it made was
PLAUSIBLE**. This round executed them.

**268 assertions run against dev**, all of them: `audit:probe` 38/41 (3 seed-data skips, not filed),
`audit:probe:security` 15/15, `audit:probe:client-reports` 10/10, `audit:probe:edit` 14/14,
`audit:probe:itinerary-edit` 14/14, `member-invites.mjs` 10/10, `invite-flow-e2e` 22/22,
`audit:e2e:edit-permissions` 15/15, `audit:e2e:notifications` 15/15, `audit:e2e:member-removal`
17/17, `audit:e2e:expense-shares` 10/10, plus three new archive probes:
`2026-08-07-removed-member-deletes.mjs` (12/12 — F-193 executed), `2026-08-07-new-surface-attacks.mjs`
(85/85 with 19 measurements — three accounts plus anon, across cross-tenant reach, escalation, the
three new definer RPCs, invite tokens, storage and chat impersonation) and
`2026-08-07-f192-avatar-listing.mjs`. `lint`, `typecheck`, `db:check-sync`, `audit:check-ledger`,
`npm audit --omit=dev` (0) and `npm audit` (4 moderate, all dev-only) green.

**The headline is that the attacks failed.** Every one of the 85 authenticated attack assertions was
refused, and F-193's central claim — five authorship-only DELETE policies with no exploit path — is
now measured rather than argued, by removing a member and watching all five of their deletes fail.
What did not hold is the surface that opened the day before: `client_reports` gave the schema its
first `anon` INSERT policy and it is unbounded and irreversible (**F-234**).

**Bounds, stated rather than worked around.** `db:check-live` and `db:backup` could not run — no
`SUPABASE_DB_PASSWORD_*` and no service-role key on this machine — so **no live schema was compared
to `schema.sql`** on either project; what partially covers it is that 268 assertions ran against the
running dev database. No authenticated browser session: browser tools worked (localStorage read,
dev-origin header check) but this agent may not type a password into a login form, so everything
that would have needed one was done through the Supabase client with the publishable key instead —
the more faithful attacker model. Production touched **read-only and unauthenticated only**: header
reads, a full bundle fetch and one `storage/v1/object/list`. **Cleanup: complete except 26
`[sec20 probe]` rows in dev `client_reports`**, which no client role can delete — that being the
finding — and which survive until the 30-day purge or a dev SQL-editor delete.

| ID | Ref | Sev | Auditor | Finding | Where | Status | Last verified |
|---|---|---|---|---|---|---|---|
| F-234 | H1 | HIGH | security | `client_reports` is an **unauthenticated, unbounded, undeletable** write into the shared Postgres instance — the schema's only `anon` INSERT policy, shipped 2026-08-07 and live on both projects. An attacker who has never signed in takes the publishable key out of `chunk-MCIKPKI5.js` (done this round, one `curl`) and POSTs to `/rest/v1/client_reports` omitting `user_id`, which satisfies `with check (user_id is null or user_id = auth.uid())`. PostgREST accepts an array body, so each request carries as many ~5.1 KB rows as wanted; nothing rate-limits PostgREST, and **no client role holds DELETE**, so the only relief is the purge trigger's 30-day horizon. Measured on dev: a max-size row accepted in 115 ms, **25 rows (~107 KB) in one 351 ms request ≈ 304 KB/s of durable rows from one connection**, trivially parallelised against a 500 MB volume. Not the F-173 class the schema comment assimilates it to — F-173 needs a membership and costs a storage quota; this needs nothing and costs the database every other table lives in. The justification given (per-row length checks, a 30-day window) bounds the size and age of *a* row and never the number of them. Fix: a BEFORE INSERT row trigger refusing above a global hourly ceiling — the `created_at` index already exists | `supabase/schema.sql:1767-1771`; migration `20260807093536_client_error_reports.sql`; `src/app/core/error-reporter.ts:17,71`; `audit/probes/archive/security/2026-08-07-new-surface-attacks.mjs` | open | 2026-08-07 |
| F-235 | M1 | MEDIUM | security | The **whole user directory, email addresses included, is readable by any signed-in account**, and today's `presentableName()` masks it only in the UI, on one render path of four. `profiles` is `using (true)` with a column grant on `display_name`, and `handle_new_user` defaults that column to the raw email (F-124) — so `.from('profiles').select('id, display_name, created_at')` hands any account the headcount, the signup times and, measured this round, **5 of 12 dev rows as whole email addresses** (domains `trippy.local`, `itrippy.net`). `presentableName` (`experience.ts:105`) is correct at what it does but runs in the browser, after the address has crossed the wire; and it is applied at exactly **one** call site — `friends.component.html:58,97,128,156`, `member-invites.service.ts:128` and `list_my_experience_invites`'s `invited_by_name` (a *definer* RPC, so it crosses a membership boundary to deliver it) all render `display_name` raw. **Raised against `ACCEPTED.md`'s `profiles` entry under the changed-premise rule**: that entry's premise is "the columns are display-facing by nature", which F-124 measured false in 2026-08-03, and its revisit condition anticipated a *new* non-display column rather than an existing one ceasing to be one. Production opened signups 2026-08-04 and F-228 started rendering the column 2026-08-07. Fix is F-124's (`split_part(new.email,'@',1)` in `handle_new_user` plus a one-off backfill); routing the three raw sites through `presentableName` is separate and independent | `supabase/schema.sql:724-746`; `src/app/dashboard/experience.ts:105-116`; `src/app/friends/friends.service.ts:36`; `src/app/experiences/member-invites.service.ts:128`; `supabase/schema.sql:1153`; `audit/ACCEPTED.md` (`profiles` entry) | open | 2026-08-07 |
| F-236 | M2 | MEDIUM | security | **Membership is a one-way door outward as well as inward: a member cannot leave an experience by any path.** `experience_members` has no DELETE policy, and `remove_experience_member()` checks `is_experience_admin()` before it looks at whether the caller is removing *themselves* — measured, a plain member removing their own row gets `Only admins can remove members`. So A invites B, B accepts, and B can never withdraw: A can keep calling `create_expense` naming B, while B cannot delete the expense (`paid_by`), cannot settle it (`mark_split_paid` is payer-only) and cannot remove their own row. That is verbatim the harm the `experience_members` comment gives as F-187's reason for existing — "attach a debt they could not escape" — reached through a legitimate join instead of a forced insert. Compounded by there being no UI on either side: `grep -rn "remove_experience_member\|from('experience_members')" src/app` returns `database.types.ts` only, so nobody can be removed and nobody can leave. The security half is consent — a user cannot stop content, debts and their own `display_name`/avatar rendering to people they no longer wish to share with, and F-172's privacy page routes that through emailing a human. Fix is one clause: `if p_user_id <> auth.uid() and not is_experience_admin(...)`, keeping `role <> 'owner'` so an owner cannot abandon their own experience | `supabase/schema.sql:902-971`; `audit/probes/archive/security/2026-08-07-new-surface-attacks.mjs`; cross-ref F-187, F-190, F-225 | open | 2026-08-07 |
| F-237 | L1 | LOW | security | `itinerary_item_attendees` is the **only updatable table in the schema with no column-level UPDATE grant**, and an invitee can rewrite `invited_by` to any third party while accepting: the `WITH CHECK` requires only `invited_by <> auth.uid()`, which anyone but the caller satisfies. Measured — `update({ status: 'accepted', invited_by: <someone who did nothing> })` succeeded with no error; `joined_at` and `id` are equally unpinned. The pins that *are* there hold (the row cannot be moved to another item, cannot be reassigned to another user, and a self-join to a private item is refused). LOW because nothing reads the column — the itinerary store selects `id, user_id, status` — so no screen renders a forgeable claim; filed for the shape, since four tables (`media`, `comments`, `itinerary_items`, `notifications`) pin UPDATE columns with the `revoke update … ; grant update (cols)` idiom that `schema.sql`'s own comments call the thing that makes a row-level policy safe, and this is the fifth updatable table and the one that skipped it — after F-002 was filed against this same table for this same reason. It ships forgeable the day an "invited by X" line ships. Fix is the two-line pair, `grant update (status)` | `supabase/schema.sql:1573-1584`; `src/app/experiences/itinerary.store.ts:52,56`; `audit/probes/archive/security/2026-08-07-new-surface-attacks.mjs`; cross-ref F-002 | open | 2026-08-07 |
| F-238 | L2 | LOW | security | `experiences.cover_photo_url` is an **unpinned, member-written URL rendered straight into `[src]`** on three screens, and the production CSP is the only thing stopping it. The INSERT policy pins `created_by` and nothing else, so a creator can send `cover_photo_url: 'https://attacker.example/px.gif'`; nothing in the client ever writes the column (it is always null and the store substitutes a picsum placeholder) but it is read back and bound to `[src]`, so every member opening the dashboard, calendar or experience hands the attacker their IP, User-Agent and a timestamp, passively and repeatedly. On production this is refused — `img-src` is an allow-list of `'self' data:` plus the two Supabase origins, the OSM tiles and picsum, verified byte-identical on the live origin this round — which is the point: the CSP is load-bearing here rather than defence in depth, **`ng serve` sends no CSP header at all** (measured), and a Capacitor WebView gets no Netlify response header either. Angular's URL sanitizer stops `javascript:`, so this is a privacy leak, not execution. Fix: add `and cover_photo_url is null` to the insert policy — free today, widen to a storage-path check when covers become a feature (F-086) | `supabase/schema.sql:788-789`; `src/app/dashboard/experience.service.ts:113`; `src/app/dashboard/dashboard.component.html:257`; `src/app/calendar/calendar.component.html:34`; `src/app/experiences/experience-detail.component.html:21`; `public/_headers:36` | open | 2026-08-07 |

### Mandatory artifacts, round 24

Both in full in the report, re-derived from `schema.sql` at `438a3a6` rather than carried forward.
**Per-table policy matrix: 20 tables** (18 at round 16 — `experience_member_removals` and
`client_reports` are new), plus the eight `storage.objects` policies. Two tables carry zero policies
by design (`deleted_comments`, `experience_member_removals`) and both were probed read *and* write
as anon, non-member and member — six refusals. **`SECURITY DEFINER` inventory: 27 functions, 24 of
them definer, all 24 setting `search_path`**; every client-callable one probed three ways
(unauthenticated / authenticated non-member / authenticated member outside their rights), and every
refusal came from the function **body** rather than only the privilege system. Also in the report: a
five-adversary threat-model summary and the **2026-08-07 future-vulnerability register**, which
supersedes the 2026-08-04 one under F-196.

### Regression pass, round 24 (security lane)

Full run over every `fixed` security row, including those `trippy-auditor` filed in rounds 1–14.
**Nothing regressed.** Highlights, all by execution: F-064 (authorship must not outlive membership)
re-verified by the new removed-member probe; F-057's revoke pair by calling 13 RPCs anonymously
(13/13 `permission denied for function`); F-185/186/187 by `security-fixes.mjs` 15/15; F-190 by the
e2e 17/17; F-214 twice, by two different suites; F-188 by source, the only remaining `innerHTML`
references in `src/` being the comments that explain the fix. The **CSP inline-script hash** was
recomputed from `src/index.html` *and* from the deployed HTML and both equal the header's
`sha256-L5ZnCHqv9WMUQQ9LMBnNvXy99c20lWnOTCxloV0ezyE=`. The **shipped bundle** (`index.html`,
`polyfills`, `main` and all 20 chunks, fetched from `itrippy.net`) was scanned for `sb_secret_`,
JWTs, `service_role`, `sk-` and `AKIA`: one match, the production publishable key, nothing else.

Round-16 rows converted from PLAUSIBLE to CONFIRMED: **F-189** (a signed media URL fetched with no
session and no apikey answered 200 — it is a transferable bearer capability for 12 h, broader than
the row described), **F-192** (settled with a real object and a discriminating control: `object/list`
answers `200 []` for the *private* media bucket too, so round 16's "200 not 403" proved nothing;
with an avatar present, anon listing returns one folder per user and each folder name is that user's
`auth.users` UUID), **F-193** (the "no exploit path today" claim executed and true), **F-195** (all
three anon-executable functions actually called; the set is now four with the documented
`recent_client_report_count`), **F-191** (re-read at HEAD, plus `npm audit` *with* dev dependencies
for the first time — 4 moderate advisories that `npm audit --omit=dev`, the repo's only
supply-chain signal, cannot see), **F-194** (re-measured live; the `.well-known` responses carry the
same etag as `GET /`, which is the proof the body is the SPA shell).

**Round 16's standing instruction is discharged.** F-193 is probed. It is deliberately **not**
promoted into `audit/probes/suites/`: a suite is a commitment to keep something passing, and what
this probe asserts is the absence of a bug whose absence depends on PostgREST emitting `RETURNING`
— and **dev runs PostgREST 14.15 while production runs 14.5**. Promote it the day the five policies
gain `is_experience_member()`; until then it is archive evidence for a hazard, not a guarantee.

---

## F-234 and F-192 — fixes written and dev-verified, **staged for production** (2026-08-07)

Both rows stay **`open` on purpose.** The migrations are applied to dev and measured there;
production still runs the vulnerable definitions, and F-234 is a live HIGH. A ledger that reads
`fixed` while the exposed system is untouched is the failure `CLAUDE.md` warns about in its own
words — green never meant the system is sound. These close when the production push lands, which
the user deferred to the Sunday pass (2026-08-09) so it can follow a pre-flight backup rather than
repeat F-190's skipped one.

**Migrations, applied to dev only:**

- `20260807150323_client_reports_insert_ceiling` — a global ceiling of 60 inserts per rolling hour,
  plus `grant delete on client_reports to service_role` so the table can be emptied at all.
- `20260807150325_avatars_listing_authenticated_only` — the avatars SELECT policy narrowed from its
  PUBLIC default to `to authenticated`.

### The design decision, which a probe caught rather than a review

The obvious shape is a **BEFORE ROW** trigger, and it does not work: a query inside one cannot see
rows inserted earlier in the same command, so every row of a 10,000-row array reads the same
pre-statement count and passes. It would have looked exactly like a rate limit while leaving
**the measured vector** — one request, one array — completely open.

The trigger is therefore `AFTER INSERT ... FOR EACH STATEMENT`: it counts once the command has
landed, so the count includes the rows just written, and raising there rolls the whole statement
back. It is also cheaper than the per-row form, one index-only scan per request instead of per row,
and the scan is `LIMIT`-capped so its cost is bounded by the ceiling rather than by how much an
attacker has already written.

Why 60/hour: the uptime workflow alerts at 25 reports / 24 h, so this is ~58x the volume the
feature is expected to produce, and the client already caps itself at 10 per session. It cuts
attacker throughput from the measured ~304 KB/s to ~300 KB/hour (~3,600x) and bounds steady state
to 43,200 rows against the 30-day purge — bounded, which is the property that was missing.

### Verified by attempting the attack, in both directions

`audit/probes/suites/client-reports-ceiling.mjs` (`npm run audit:probe:ceiling`, 8 probes) was
written **before** the migration and run against the unfixed database first: it failed exactly on
`f234-oversized-array-refused-whole` and `f234-refused-array-left-nothing-behind` — a 61-row array
**accepted**, reproducing the finding. After the migration both refuse, and the read-back reports
`count unchanged at 131 across a refused 61-row insert`, which is the assertion separating "denied"
from "denied, but applied anyway".

F-192 re-verified with the round-24 probe: with a real avatar uploaded, the anonymous listing now
returns `[]` where it had returned one folder per user named with that user's `auth.users` UUID —
and the public object URL still answers **HTTP 200**, confirming the "costs nothing" claim, since
that route serves images without consulting RLS.

Everything else green on dev: `db:check-sync`, `db:gen-types` (**zero diff** — no table changed),
baseline 38/41 (the 3 seed skips), `security-fixes` 15/15, `e2e:member-removal` 17/17,
`e2e:expense-shares` 10/10, `lint`, `typecheck`, `test:ci` 345, `test:scripts` 29.

### Two consequences on dev, disclosed

- **Reproducing F-234 wrote 129 rows** into dev `client_reports` (61 + 61 accepted by the unfixed
  table, plus 7 legitimate), on top of round 24's 26. No client role can delete them — that being
  the finding. They age out of the *purge* in 30 days.
- **The one-hour window held 131 rows, over the new ceiling**, so `client_reports` inserts were
  refused on dev until it rolled. That was the ceiling working, and it is why
  `audit:probe:ceiling` reported **5/8** and `audit:probe:client-reports` **8/10** at commit time:
  the three `allow` probes in the new suite and the two insert probes in the old one were blocked by
  a genuinely saturated window, not by a defect.

  **Settled 2026-08-07, by re-running rather than by reasoning.** Once the window drained, both
  suites are green — `audit:probe:ceiling` **8/8** and `audit:probe:client-reports` **10/10** — with
  the refusal still measured against a live window (`count unchanged at 7 across a refused 61-row
  insert`, the 24-hour count answering 142). The prediction and the measurement agree, which is the
  only reason this line may now be read as closed. The 129 undeletable rows remain until the 30-day
  purge or the queued dev SQL-editor cleanup (`delete from client_reports where message like
  '[ceiling probe]%'` alongside the `[sec20 probe]` sweep); nothing depends on it.

---

## F-239 — user-reported, fixed the same day (2026-08-07, on `main`)

Not an audit round and not a lane's find: the **user hit this in the running app** and reported it.
Filed here because the ledger is the memory, and a finding that arrives by that route counts the
same as one an auditor filed — it is also the first row in this file that no probe, spec or review
would have produced, since three audit lanes had walked past the line that caused it.

| ID | Ref | Sev | Auditor | Finding | Where | Status | Last verified |
|---|---|---|---|---|---|---|---|
| F-239 | — | MEDIUM | ux | The itinerary **add-event form submitted with `addItem(); itemForm.resetForm()`**, so the reset ran on the rejection paths too. An entry with no title was refused by an early `return` that set **no message at all** — and the reset then emptied the title, both times and the private checkbox, leaving an open modal, a blank form and no statement of what was wrong; the user's read was that the app had silently eaten the event. The one message that did exist ("End time must be after the start time") survived the reset while the two time inputs it describes did **not**, so the app's only validation copy pointed at fields it had just blanked. Third instance of a pattern this repo has already been bitten by, and the second to reach a user: `chat-composer.spec.ts` documents the identical `sendMessage(); messageForm.resetForm()`, and the ideas→itinerary form carried it under a comment reading "See ItineraryTabComponent.addItem". Fixed by deleting the reset (closing the modal is what clears the form), reporting each missing field where it sits, and validating title and times together so one submit names everything wrong | `src/app/experiences/tabs/itinerary-tab.component.html:169` and `.ts` (`addItem`); `src/app/experiences/tabs/ideas-tab.component.html:84,157` and `.ts` (`confirmAddIdeaToItinerary`); `src/app/experiences/tabs/itinerary-add-form.spec.ts` | fixed | 2026-08-07 |

### Why three lanes missed it

Worth recording, because the miss is more instructive than the bug. The failure lives in the
**interaction** between a template expression and an early `return` in a method — neither is wrong
alone. Reading `addItem()` shows a guard clause doing exactly what a guard clause should; reading
the template shows a submit handler that resets a form after submitting it, which is the ordinary
idiom. Round 23 walked the UX of every screen and filed twenty-eight findings without opening this
modal in a state that would fail. A probe cannot see it at all: nothing reaches the database.

What would have caught it is the spec that now exists — and the reason it did not exist is that
`chat-composer.spec.ts`, written for this exact pattern, was scoped to the composer rather than to
the pattern.

### The fix, and one judgement inside it

Three `resetForm()` call sites remained in the app; all three are now gone.

- **Itinerary add-event** — the reported one. New `titleError` signal renders *"Give the event a
  title."* under the input, wired with `aria-invalid`/`aria-describedby` and `role="alert"`, styled
  like `new-experience`'s existing validation copy. Title and times are both evaluated before either
  returns, so a submit reports everything wrong at once instead of revealing it a field at a time.
- **Ideas → itinerary** — the same defect under a comment pointing at the same method. Same fix; a
  missing day now says *"Pick a day for this idea."* rather than bailing silently.
- **Add-idea composer** — the reset was redundant (`addIdea()` clears its own field) and contributed
  only the `null` the disabled binding has to guard against. Removed; no behaviour change.

**The judgement:** a cleared *start* time used to become `08:00` silently, and now reports *"Set a
start time."* That is a deliberate extension past the report, on the reasoning already written into
the adjacent end-time check — the store's fallback is right for an **absent** value and wrong for a
**mis-set** one, and guessing where an event goes on the day is the same trade in the other
direction. Flagged to the user as reversible if the default is wanted back.

### Verified

`npm run lint`, `npm run typecheck`, `npm run test:ci` (**354 specs**, up from 344) and the
production build. The ten new specs are in `itinerary-add-form.spec.ts` and are **rendering** tests
for two reasons: a class-only test of `addItem()` passes against the broken code, because nothing
about the class was wrong; and what the user loses here is the typed values, which only the DOM
holds. They assert the times survive a rejected submit, that both messages appear together, that the
title input points at its own message, and that a complete entry still creates the event and closes
the modal.

One incidental discovery, recorded because it will bite the next spec: **ngModel writes a field's
initial value on a microtask**, so a seeded `08:00` is not in the DOM at the end of the click's own
change detection. The reopen assertion has to `await fixture.whenStable()`; it failed on exactly
that and on nothing else.

### What was changed so the next one is caught, not reported (2026-08-07)

At the user's instruction — *"I would rather you be more proactive than assuming and reactive."*
The fix above closes three sites; this closes the class.

**`scripts/form-contract.test.mjs`** (new, in CI via `npm run test:scripts`, 6 tests). Scans every
template in `src/app` and fails on: a self-clearing submit handler anywhere; a `<form>` missing from
its `FORMS` registry; a registry entry matching no form; and a rise in `UNCOVERED_BUDGET`, the count
of forms whose *rejection* path no spec exercises (**15 of 17** today — the number may only go
down). Verified the way a guard has to be: the F-239 markup was reinstated and the test failed,
naming `itinerary-tab.component.html:172`, then passed again on restore. The registry is now the
canonical inventory of input surfaces, and the UX lane's new artifact walks it.

**`audit/AUDITOR-CONVENTIONS.md`** — two new shared sections. *"The rejection path is a surface"*:
every lane's method covered the app working and the app failing, and neither is the case where the
**user** is wrong and the app is right to refuse; it names the three obligations of a refusal
(preserve, name, be perceivable) and the bare-`return` signature to grep for. *"Scope a fix to the
pattern, not the instance"*: the deeper lesson, since three artifacts each described this bug and
all three were scoped to the one place it had been seen. Rejected input is also added to the
lane-border list — a refusal that says **nothing** is a defect (`trippy-auditor`), one that speaks
badly is quality (`trippy-ux-auditor`) — because F-239 belonged to nobody.

**`.claude/agents/trippy-ux-auditor.md`** — Pass 3 gains a sixth state, **Rejected**, with the
four checks and an explicit note that it is the only state you cannot reach by looking. New
mandatory artifact: the **form inventory**, which unlike the screen inventory cannot be satisfied by
loading a page.

**`.claude/agents/trippy-auditor.md`** — names the blind spot its own method creates: probes prove
things about writes that *arrive*, so a defect upstream of PostgREST is invisible to every probe the
lane owns, and "41/41 baseline" has never covered it. Adds *refusal that says nothing* as the
client-side twin of the error-swallowing bug it already hunts.

**`.claude/agents/trippy-code-auditor.md`** — its `resetForm()` note already existed and described
only the symptom the chat composer produced, which is itself the instance-scoping failure; rewritten
as the class, with the shape to look for now that the build blocks this spelling. Dimension D gains
the question that would have caught the spread: **does this regression spec cover the instance or
the class?**

**`audit/README.md`** — a new *"guards that are not probes"* table, because "the probes are green"
has been read as coverage for defects that never reach the database. Also corrected two stale claims
found while editing it: `security-fixes.mjs` "has never been run" (it has, since 2026-08-05) and
`reports/security/` "starts empty" (two reports).

---

## The form-rejection pass — F-239's budget taken to zero (2026-08-07)

Written at the user's instruction to work down the `UNCOVERED_BUDGET` in
`scripts/form-contract.test.mjs` — the count of forms with **no spec exercising their rejection
path**. It went **15 → 0** the day after it was set. The ratchet is now strict: a new form arrives
uncovered and the only way to land it is to write the spec.

**Seven new spec files, 60 specs, covering the 15 remaining forms of the 17 in the registry:**

| spec | forms |
|---|---|
| `src/app/auth/auth-form-rejection.spec.ts` | sign in, sign up, forgot password, set new password |
| `src/app/experiences/tabs/expenses-add-form.spec.ts` | add an expense |
| `src/app/experiences/tabs/ideas-form-rejection.spec.ts` | schedule an idea, suggest an idea |
| `src/app/experiences/photo-detail-form-rejection.spec.ts` | edit caption, edit comment, add comment |
| `src/app/experiences/new-experience-rejection.spec.ts` | create an experience |
| `src/app/experiences/experience-edit-form-rejection.spec.ts` | edit an experience |
| `src/app/profile/profile-form-rejection.spec.ts` | save profile, change password |
| `src/app/friends/friends-search-rejection.spec.ts` | search for a friend |

Each answers the three obligations from `AUDITOR-CONVENTIONS.md`: the input survives, the message
names the problem, the message is reachable. `test:ci` **414 specs**, up from 354.

### The headline is that no second F-239 was found

Every other form already refuses correctly, and the reasons are worth recording because they are
the patterns to copy rather than luck:

- **All six reactive forms call `markAllAsTouched()` before returning.** Without it every message in
  those templates is gated behind `.touched` and a user who presses the button on arrival sees
  nothing — F-239's experience from a different cause. It is present in all six.
- **The add-expense form holds its fields in signals, not `[(ngModel)]` on plain properties**, so
  there is no bound model for a reset to null, and each of its five rejection paths sets a specific
  message. It is the counter-example to F-239 in the same repo, on the form where losing the entry
  would cost the most.
- **The photo page's three forms answer an empty field differently on purpose** — an empty caption
  *is* a valid save (it clears the caption), while an empty comment or comment-edit is refused.
  That reads as inconsistency until you see it stated; it is now stated in the spec.
- **Friend search refuses by disabling the button and explaining, rather than after the fact**,
  which is right for a query whose validity is knowable as you type — and it must never render
  "No users found." for input it declined to send, which would answer a question the user never
  got to ask. Both halves are pinned.

### Two things learned, both about the harness rather than the app

- **`NgModel` wires its value accessor on a microtask.** Inputs rendered by a fresh `@if`/`@for`
  branch are not connected at the end of the same change detection, so `input` events dispatched
  against them are silently dropped and every bound value reads as empty. It cost a debugging
  detour on the expense split shares, where it looked exactly like a broken sum check. `await
  fixture.whenStable()` after the branch renders. Same root cause as the `08:00` seeding note in
  `itinerary-add-form.spec.ts`.
- **A hand-written `Router` stub breaks any template with a `routerLink`** — `createUrlTree` is not
  on it, and change detection throws before the first assertion. Use `provideRouter([])` and
  `spyOn(TestBed.inject(Router), 'navigateByUrl')`.

| ID | Ref | Sev | Auditor | Finding | Where | Status | Last verified |
|---|---|---|---|---|---|---|---|
| F-240 | — | LOW | ux | Validation messages are **rendered but not announced**: of the app's ~15 error paragraphs only the two added by F-239's fix carry `role="alert"`, so a screen-reader user submits an invalid form, focus stays on the button, and nothing is spoken — the message is on screen and unreachable. Third of the three obligations in `AUDITOR-CONVENTIONS.md` ("the rejection path is a surface"), and the only one the F-239 fix left unmet elsewhere. Found by writing the rejection specs rather than by an audit lane. **Not a blanket sweep**: `role="alert"` is right for a message that appears *on submit*, and wrong for one that tracks typing — the friends search hint ("Enter a valid, complete email address.") re-renders per keystroke and would interrupt continuously, so it needs `aria-live="polite"` or nothing. Fix per site, not by grep | `login/signup/forgot-password/reset-password.component.html`, `new-experience.component.html:26,52`, `expenses-tab.component.html:364,370,373`, `profile.component.html:69,117,170,184,193`, `experience-detail.component.html:632`, `friends.component.html:41` (the exception) | fixed | 2026-08-07 |

The specs record this rather than assert it away: `expenses-add-form.spec.ts` reads rose-coloured
paragraphs and says in its header that the selector should tighten to `[role="alert"]` when F-240
closes. That is deliberate — a spec that asserted the current behaviour as correct would have to be
edited to fix the bug, which is how a guard becomes an obstacle.

---

## F-240 fixed — a refusal you can hear (2026-08-07, on `main`)

**42 messages annotated**, bringing the app to 45 announced refusals from the 3 the F-239 fix left.
The row above is now `fixed`; **F-241 below** is the neighbouring class this pass deliberately did
not touch.

The work was classification, not annotation. `role="alert"` is an *assertive* live region: it
interrupts whatever the screen reader is saying. That is exactly right for a message answering a
button press, and wrong for one that tracks typing — so each of the 54 message paragraphs in the app
was sorted by **what makes it appear**, and three different answers came out.

### `role="alert"` — 42 sites, all answering a discrete action

Submit, save, delete, upload, search. Includes every per-control message in the six reactive forms
(they surface on blur or on the `markAllAsTouched()` a submit triggers, so they are action-driven
even though they read like static validation), both cross-field date-range messages, and every
write-failure message on the photo page, the invite modal and the itinerary item modal.

### `aria-live="polite"` — 2 sites, because they track input

- **The expense split-sum hint.** Its text is recomputed on every keystroke in a share box; an
  assertive region would read a running total aloud while the user is still typing it.
- **The "N items fall outside these dates" warning** in the edit-experience modal. The count changes
  as the dates move, and it is guidance about a legitimate edit rather than a refusal.

### Neither — 1 site, and it is the interesting one

The friend-search hint ("Enter a valid, complete email address.") appears after the *first character*
typed. Nothing has been rejected — the search button is disabled until the address is complete — so
there is no refusal to announce, and interrupting someone still on their first word to tell them
their address is incomplete is worse than silence. It is wired with `aria-describedby` on the input
instead, so it is read on focus. **F-240's own row predicted this exception before the fix was
written**, which is the only reason it did not get swept up in a `grep -l | xargs sed`.

### Two duplicate announcements the fix exposed

Making messages audible is what makes double-rendering audible, and two sites were saying the same
sentence twice on screen without anyone noticing:

- `submit()` copies `preview().error` into `formError`, and the template rendered **both**. The
  polite copy now stands down when `formError` holds the same text, so it is announced once, as a
  refusal, at the moment of the press.
- `expenses.error()` renders at tab level **and** inside the add-expense modal. The tab-level copy is
  now suppressed while the modal is open.

Neither was visible as a bug when the messages were silent — they read as one message, because two
identical lines of 12px rose text look like one. Both are the kind of thing an accessibility fix
finds and a visual audit does not.

### Verified

The eight rejection specs now read `[role="alert"]` rather than a colour class, so they assert the
third obligation — *reachable*, not merely drawn — and would fail if any of the 42 annotations had
landed on the wrong paragraph. `test:ci` **414**, unchanged in count and now stronger per spec;
`lint`, `typecheck`, the production build and `audit:check-ledger` green. The expense spec gained an
assertion that the shortfall is *polite* before the press and *announced* after it, with the polite
copy gone — the duplicate, pinned.

| ID | Ref | Sev | Auditor | Finding | Where | Status | Last verified |
|---|---|---|---|---|---|---|---|
| F-241 | — | LOW | ux | **Load-failure banners are unannounced**, the neighbouring class F-240 deliberately left alone. Roughly nine paragraphs — "Couldn't load the itinerary", "Couldn't load your experiences", the timeline, ideas, chat and friends equivalents — appear when a fetch fails *after* the screen has rendered, and carry no live region, so a screen-reader user is looking at a page that quietly failed. Distinguished from F-240 by trigger, and it changes the right answer: these answer **no user action**, so `role="alert"` is too aggressive and `role="status"` (polite) is the correct treatment. Split out rather than swept in, because a sweep would have applied the wrong role to all nine and F-240's whole lesson is that the trigger decides the role | `experience-load-state.component.html`, `dashboard.component.html:138,236`, `itinerary-tab.component.html:20`, `timeline-tab.component.html:2`, `ideas-tab.component.html:3,6`, `chat-tab.component.html:59`, `friends.component.html:15`; `src/app/shared/load-state-announcement.spec.ts` | fixed | 2026-08-07 |

---

## F-241 fixed — and its own premise was wrong (2026-08-07, on `main`)

Nine sites annotated: **eight `role="alert"`, one `role="status"`.** The row above predicted nine
`role="status"`. That prediction was written from the *paragraph text* — "Couldn't load the
itinerary", "Couldn't load ideas" — and it does not survive reading the stores that set those
signals.

### What the signals actually carry

The banners are bound to a store's single error signal, and those signals are set overwhelmingly by
**writes**, not loads:

| signal | load-failure messages | action-failure messages |
|---|---|---|
| `itineraryError` | 1 | **7** — join, update, delete, save, accept invite, create, partial-invite |
| `photoError` | 0 | 4 — "load more" (a button the user pressed) and two upload paths |
| `ideasError` | 1 | 2 — vote, add |
| `chatError` | 1 | 1 — send |
| `deleteIdeaError`, `inviteError`, `notificationError`, `actionError` | 0 | all |

So eight of the nine answer a user action almost all of the time, and `role="alert"` is right for
them by F-240's own rule. Being assertive about the one load-failure message that shares each signal
is a small over-reach; splitting one signal into two per store to fix it would be a real refactor for
a marginal gain, and it is not worth it. Recorded rather than silently accepted.

**One site is a genuine pure load failure** — `experience-load-state.component.html`, the shared
wrapper behind the dashboard, calendar and map. Nothing the user did caused it, so there is no task
to interrupt: `role="status"`, on the whole block rather than the headline, so "Try again" is heard
along with the failure.

### One site in the row was not an error at all

`expenses-tab.component.html:25` renders **"You owe $40.00"** — rose-coloured because you owe money,
not because anything failed. It was swept into the F-240/F-241 candidate list by a `text-rose-600`
grep. Annotating it would have announced the user's balance every time it changed. It is untouched,
and this is the second time in two days a colour-based search has produced a false candidate; the
first was the `errorText()` helper in `expenses-add-form.spec.ts`, now reading `[role="alert"]`.

### Guarded

`src/app/shared/load-state-announcement.spec.ts` (4 specs). The `role="status"` is now the **only**
one in the codebase, which makes it exactly the odd-one-out a later tidy-up "corrects" to match its
neighbours — so the spec says in its header what question to ask if it ever fails: did the *trigger*
change? A user-initiated failure path here would genuinely make `alert` right, and then the spec
should be rewritten rather than deleted.

Also deliberately left: the **"Loading…"** lines. A polite region around one announces a load that
may already have succeeded by the time the announcement lands; doing it properly needs a
busy/complete pair rather than a second live region. The spec pins the current behaviour so the
choice is visible rather than forgotten.

### Verified

`test:ci` **418** (up from 414), `lint`, `typecheck`, the production build and `audit:check-ledger`
green. Every message paragraph in the app now carries a role, is deliberately excluded with the
reason written next to it, or is not a message.

---

## The docs pass — all 16 open docs findings closed (2026-08-07, on `main`)

Round 17's whole backlog, plus F-082. Open docs findings: **16 → 0**. Every number written below was
measured on this pass rather than carried over, which is the entire point of the lane.

### What was actually wrong, and the shape it kept taking

Twelve of the sixteen are the same defect: **a sentence that was true when written, falsified by a
later fix, left standing in the direction that discourages using the fix.**

- **F-198** — "does not compare either file against the live database; only the probes do that",
  asserted twelve lines above the documentation for `db:check-live`, which does exactly that. The
  claim outlived its truth in `db-migrations/SKILL.md` and in a `schema.sql` comment. Both now say
  what each check compares and name the other.
- **F-202** — `CLAUDE.md` listed F-151 ("zero indexes") and F-127 among *open* mobile blockers; both
  fixed, and `grep -c '^create index' supabase/schema.sql` returns **19**. Half a four-item list was
  closed, which made the two real items (F-147, F-140) read as part of a stale backlog.
- **F-203** — "preview builds … their filenames are **unhashed**". Measured: `main.js`,
  `polyfills.js` and `styles.css` are unhashed, **`chunk-*.js` is hashed**, because the development
  configuration overrides `optimization` and `sourceMap` but not `outputHashing`. `/chunk-*` is the
  rule all 19 lazy routes depend on, so the paragraph was telling you to skip the one launch-day
  defect class a branch preview *can* check.
- **F-209** — the F-171/F-180 citation. Rewritten to say F-180 is closed and **F-171 is still
  open**, with the reason: its workflow would have stayed green through the outage it was written to
  catch. Cite the ledger's status, not the existence of a file.
- **F-204 / F-205** — stale evidence inside two **HIGH** rows, which is the worst place for it
  because the evidence is what makes a HIGH read as urgent. F-181's cited 200s now measure **404**
  (`/main-DEADBEEF.js`, `/chunk-DEADBEEF.js`, re-measured today); F-170's "22 migrations, production
  could not be measured" is void. Both corrected **in place with the status left alone** — re-grading
  belongs to `trippy-production-auditor`, and this pass does not take that call.
- **F-199** — the `Verified working` section, 30 commits stale. Rewritten at `973dece` with today's
  measurements: **418 specs**, 35 script tests, **558.30 kB / 139.66 kB**, **37 migrations**, **19
  indexes**, **241 findings**. It now leads with *what was not run and why* — no probes, no
  `db:check-live`, no backup, because this machine's `.env.audit` holds only the `SUPABASE_AUDIT_*`
  pair — and states plainly that **migration parity is unverified and production is behind dev by
  design** pending Sunday.
- **F-212 / F-206 / F-207 / F-208** — inventory drift. Three commands added to `Common commands`
  (`test:scripts`, `check:deploy`, `verify:deploy`; two are CI steps). Nine agent files pointed at
  the pre-foldering report path and now point into `reports/<lane>/` — and two of the nine were
  *still* wrong after the mechanical fix, because `features/` and `audit/` are not directories:
  `feature/` and `core/` are. Five "nine lanes" corrected to ten. `baseline.mjs` is **41** probes,
  not 36.
- **F-213** — settled rather than fixed. The live origin still serves `main-PNUMAR2U.js` /
  `styles-UCDLSUMH.css`, the same hashes measured two days ago, which **disproves the deploy-lag
  hypothesis the finding was filed under**: it is the freeze. Production is pinned at `main@304ecf4`;
  everything since, including all of 2026-08-07, is on `main` and not in front of users. Now said in
  `CLAUDE.md` rather than nowhere.

### `ACCEPTED.md` — the three entries that mattered most

This is the file `AUDITOR-CONVENTIONS.md` rule 5 makes all ten lanes read *before* reporting, so a
stale entry here suppresses a real finding instead of merely misinforming.

- **F-200** — the `profiles` entry read as an unqualified acceptance of "readable by every
  authenticated user". Both of its revisit conditions had fired, the result was reported at HIGH as
  **F-186**, and the tradeoff was **reversed** on both projects by a column grant. The entry now says
  so, and says the thing a reader needs: what must not be restored is a table-wide `grant select on
  profiles`, and because the protection is a *grant*, it is invisible to anyone who reads only the
  policy and concludes the table is open anyway.
- **F-201** — the access-token entry declined a shorter expiry partly because "the app currently has
  zero production users to protect", false since 2026-08-04. The false clause is **kept, not
  deleted**, and marked: it is the stated reason for a live decision, and striking it silently would
  leave a decision with no visible basis. The acceptance still stands on its two surviving reasons.
- **F-211** — the file addressed itself to one auditor where rule 5 binds ten; fixed, with a standing
  instruction that a fired `Revisit when` must be answered *in the entry, on the day*. Both fired
  triggers are now recorded — and **writing them up caught an error of my own**: the draft said the
  CSP "declares no `form-action`". It declares `form-action 'self'`. It happens not to matter, since
  `form-action` governs form submissions and every payment link is an `<a href>` navigation, but the
  note now says that instead of the guess. The one directive that would have caught them,
  `navigate-to`, was dropped from the spec and never shipped.

**F-082** needed no doc change: its entry was already amended on 2026-08-03 with the fired trigger
and a stated reason for the exclusion. Closed as a *docs* row. The substantive question — whether
`is_experience_member`/`is_experience_admin` should get the `revoke`/`grant` pair — is unchanged and
stays a live acceptance.

### Verified

`npm run audit:check-ledger` (241 findings), `npm run db:check-sync`, `npm run lint`,
`npm run typecheck`, `npm run test:scripts`, `npm run test:ci` (418) and the production build. The
`schema.sql` edit is a comment only; `db:check-sync` confirms it did not move an object.

---

## The UX pass — 15 of 22 closed, 7 left with reasons (2026-08-07, on `main`)

Open ux findings: **22 → 7**. The seven are listed at the bottom with what each actually needs,
because none of them is a fix I can make without a decision that is not mine.

### F-087 corrected the F-231 fix rather than extending it

The largest one, and the interesting one. F-231 introduced a *second*, darker palette for "surfaces
that put text on the color rather than a two-letter initial" — and that distinction does not survive
contact with WCAG. **A two-letter initial is text**, and at 9–11px it is the smallest text in the
app. Computed from Tailwind 3.4's values, white on the `-500` avatar shades failed AA on all eight
hues: indigo 4.47, violet 4.23, rose 3.67, orange 2.80, sky 2.77, emerald 2.54, teal 2.49, amber
**2.15**. `-600` does not rescue it — amber reaches only 3.19. So the two palettes are now one at
`-700`, worst case amber 5.02, and `blockColorForId` is an alias.

`member-colors.spec.ts` used to **assert that avatars fail AA** and treat that as the justification
for the second palette. It now measures the single palette against 4.5:1 and keeps the rejected
shades in the table with their arithmetic, because "-700 is heavy, try -600" is the obvious next
thought and it is wrong.

The other two halves of F-087 were arithmetic too. The muted token needed only its two shades
**swapped**: `text-gray-400 dark:text-gray-500` measures 2.54 light / 4.16 dark, and
`text-gray-500 dark:text-gray-400` measures 4.83 / 7.93 — 55 occurrences. The balance headline went
emerald-600 (3.77) to emerald-700 (5.48); rose-600 at 4.70 already passed and is untouched.

### The rest, in one line each

- **F-088** — a new account's first screen was one dashed rectangle. Now an empty state that says
  what an experience *is*. Only for a genuinely empty account; a search matching nothing keeps the
  grid, because those trips exist.
- **F-089** — `html`/`body` carried no background, so a dark cold load painted white until the bundle
  bootstrapped. Also sets `color-scheme`, which is what makes *native* chrome dark: the itinerary's
  two `type="time"` inputs opened blinding white panels in a dark app.
- **F-091** — a 500-character caption rendered only as a `truncate`d header line of ~44. It now
  renders in full under the photo, which is where a caption belongs.
- **F-092** — the hero scrim holds `black/40` through the middle instead of `black/10`, and the name
  is clamped to two lines so it cannot outrun any scrim.
- **F-095** — three dashed "Coming soon" circles explained only by a `title` tooltip, which does not
  exist on touch. Removed.
- **F-096** — `-space-x-2` put the next avatar on top of the second initial, so every two-letter
  avatar read as one letter. Now `-space-x-1`, plus the `+N` chip the dashboard and calendar lacked.
- **F-098** — four `...` against ~20 `…`; Title Case headings against sentence-case actions;
  "Required." beside "Give your experience a name." on the same form.
- **F-099 / F-103** — two hover-or-desktop-only affordances made available on the primary device.
- **F-100** — "Everyone's settled up" sat above "No expenses yet", each denying the other.
- **F-101** — revoking an invite link was a single unconfirmed tap, while deleting an *idea* has a
  confirm step.
- **F-102** — see the dedicated section above; day separators and author grouping, with the boundary
  arithmetic in a tested pure function.
- **F-104** — a one-line loading state against a ~1700px loaded dashboard, so arrival shoved the page
  down by a screen and a half (measured 844 → 1714). Now a skeleton grid that reserves the space.
- **F-109** — the scroll-jack is JavaScript, so no media query in the stylesheet can reach it. Under
  `prefers-reduced-motion` the header still collapses (the space is functional — F-083 was `<main>`
  left 64px tall) but in one step, with the scroll no longer intercepted.

### Not fixed, and why — these need a decision, not a patch

Four are **product scope**, not defects. Fixing them means deciding what the feature is:

- **F-086** — every experience shows an unrelated `picsum.photos` stock photo because
  `cover_photo_url` is never written by anything. The fix is either *build cover photos* (a feature:
  upload, crop, storage policy) or *stop pretending* (a generated gradient from the name). Note
  **F-238** is open against the same column — an unpinned member-written URL bound straight into
  `[src]` — so whichever way this goes, it closes that too.
- **F-107** — "Calendar" renders a grouped list, not a calendar, and "Map" silently shows only
  completed trips. Both are either a rename or a rewrite; neither is a bug fix.
- **F-108** — photo detail gives the photo 31% of a phone viewport, shows no uploader or date, and
  makes **Download** the primary action beside Delete. A layout redesign of the app's most
  photo-centric screen.
- **F-110** — the Timeline is a flat grid with no day grouping, dates or captions, despite MVP item 2
  calling it a "chronological timeline". The nearest thing to a real feature gap in this list.

Three are **design-system work**, larger than a fix and worth doing as one deliberate pass:

- **F-093** — the Chat header's collapse behaviour (3,244px of scrolling on the seed fixture before
  the member row returns). Entangled with the F-109 scroll-jack that was just touched; changing both
  in one session would make neither reviewable.
- **F-097** — `<h1>` at five sizes, two competing section-heading systems, photo detail's title
  smaller than its body text. This is defining a type scale and applying it to every page, not
  editing a class.
- **F-106** — four dead-end states with four treatments. The right fix is one shared component, the
  way `experience-load-state` already does loading/failure — and picking its shape is the same
  decision as F-097's.

---

## F-110 fixed — the timeline is chronological now, not just sorted (2026-08-07, on `main`)

MVP item 2 promises a "shared chronological timeline". What shipped was a flat 3-across grid with no
date anywhere on it — chronological only in the sense that the rows happened to be in order. A
trip's photos are the one thing in this app whose *when* is the point, and the grid was the surface
that said least about it.

Photos are now grouped by day, newest day first, under a **sticky** heading — sticky because the
whole reason to group is that the date stays legible while scrolling a long trip. Labels reuse
`dayLabel`, which moved out of `chat-grouping.ts` into `experience.ts` with the other date helpers
now that two features need it; the chat spec still imports it from its old home via a re-export, so
the move cost nothing.

### Two decisions worth recording

**Captions are deliberately not drawn on the tiles**, even though F-110 names them. At three across
on a 390px phone a tile is ~110px, which fits about a dozen characters — a caption rendered there is
decoration, not information. They got a real home under the photo itself in F-091 earlier today,
which is the fix that actually makes a 500-character caption readable. What they do here is carry
the tile's **accessible name**.

**Grouping never re-sorts.** "Load more photos" pages on `created_at` descending, and a group that
sorted independently could hold a photo the cursor had already passed — the next page would then
duplicate or skip it. The function walks the list in the order the store hands it over and starts a
new group when the day changes; a spec pins that an out-of-order list produces two same-day groups
rather than being silently merged.

### F-222 closed with it, exactly as its own row predicted

That row noted "`media.caption` is already selected by the store and carried on `TimelinePhoto`
(F-067), so the name is sitting unused in the component". It is now used: `photoLinkLabel` names each
tile with its caption, or `Photo from <day>` when there is none. Up to fifty consecutive
`<a><img alt=""></a>` links that a screen reader read as "link, link, link…" now each say what they
lead to — and the date fallback is a real name on a timeline, not a placeholder.

**F-067 closes too**, for the same reason: the caption column is no longer selected-and-unused. It is
the accessible name here and the rendered text on the photo page.

### Verified

`test:ci` **436** (up from 428), including 8 new specs on the parts that break silently: the
local-versus-UTC day boundary (a 23:30 photo must group under the day the user was living in, which
`toISOString()` gets wrong in every zone but one), the no-re-sorting guarantee, and the
whitespace-only caption falling back to the date. `lint`, `typecheck`, the production build and
`audit:check-ledger` green.

---

## F-242 — user-reported regression from the same day's fix (2026-08-07, on `main`)

| ID | Ref | Sev | Auditor | Finding | Where | Status | Last verified |
|---|---|---|---|---|---|---|---|
| F-242 | — | MEDIUM | ux | **The dashboard's profile avatar was cut off on the right below `sm`** — measured at a right edge of **416px inside a 390px header**. A regression introduced hours earlier by F-103's own fix: the search input had been `hidden sm:block`, and revealing it on phones (correctly — that is the device that needs it) put four items in a row that had held three, with nothing saying which gives way. **Two independent causes**, and fixing either alone leaves it broken: a flex item will not shrink below its `min-content` width, and an `<input>`'s is its default ~20-character size (~170px) regardless of `w-full`, so the search box hoarded space it was not using (`min-w-0`); and the right-hand group is `shrink-0` and held a full-width text button, so brand + "+ New experience" + avatar exceeded 390px between them even with a fully collapsible search (icon-only below `sm`, `h-11 w-11` to stay on F-233's 44px floor). Reported by the user, like F-239 — the second finding to arrive that way, and the second whose cause is an interaction between two changes that are each correct alone | `src/app/dashboard/dashboard.component.html` (header row); `src/app/dashboard/dashboard-header-fit.spec.ts` | fixed | 2026-08-07 |

### Reproduced before it was fixed, and guarded after

`dashboard-header-fit.spec.ts` constrains the fixture host to 390px and measures — the same
technique as `dashboard-tap-targets.spec.ts`, and for the same reason: Karma loads `src/styles.css`,
so Tailwind applies and `getBoundingClientRect` means something. Run against the unfixed markup it
failed on exactly the reported symptom, `avatar right edge 416.265625px vs header right edge 390px`,
plus the row overflow underneath it. Four specs: the host constraint is actually applying (so
nothing below passes vacuously on a 1200px header), the row does not overflow, the whole avatar is
inside the header, and **the search box is still visible** — because the lazy fix here is to hide it
again, which un-fixes F-103.

### The other six sites, checked rather than assumed

Per "scope a fix to the pattern, not the instance": a scan for `flex-1` containers holding an
`<input>` without `min-w-0` returns six more — the paired `type="time"` inputs in the itinerary item
editor and the add-event form, and the amount/date pair in the add-expense modal. All six sit inside
`w-full sm:max-w-sm` **modals**, not a full-width header row, and each is a pair of equal `flex-1`
siblings rather than one greedy item beside three fixed ones — a different shape with far more slack.
**They are not measured**, and this note says so rather than implying they were: the modals are
`fixed inset-0`, so constraining a fixture host does not constrain them and the header's technique
does not transfer. Left alone deliberately — adding `min-w-0` defensively would let a date input
shrink to an unusable width in exchange for a failure nobody has seen.

---

## F-220 fixed — deleting a settled expense says what it costs (2026-08-07, on `main`)

The finding `ACCEPTED.md`'s own Scope line predicted: delete-and-re-add is the accepted edit path,
but a confirm reading "Confirm delete" while cascading away someone's `is_paid` — the only record
anywhere that a debt was repaid — was the *silent* version that Scope line explicitly refuses.

**The fix is informed consent, not a block.** The store is untouched; the defect lived entirely in
the template. When the expense being deleted has splits settled by someone other than the payer, the
confirm now carries a warning naming who and how much — "Dana already settled $20.00 of this
expense. Deleting it erases the record of that payment — nothing will show it was paid." — and the
button re-labels to **"Delete anyway"**. The warning is `role="alert"` (it answers the Delete press,
and a screen-reader user confirming without hearing it is exactly the silent path, per F-240's
trigger rule) and the confirm button is `aria-describedby`-wired to it, so the pair travel together.
The amber treatment reuses the itinerary's items-outside-range token set rather than inventing a
fifth warning style (F-098's lesson).

Two boundary decisions inside the copy:

- **The payer's own settled share does not trigger the warning.** It is not someone else's proof of
  payment, and warning about it would teach users the warning is noise. Excluded via `isMe`.
- **Multiple settled splits sum and name everyone** — "Dana and Sam already settled $35.00" — since
  the cost is the total erased record, not the first row found.

### Verified

`expenses-delete-warning.spec.ts` (7 rendering specs — the defect was markup, so a class test passes
against it) run **against the unfixed template first** via `git stash`: it failed on exactly the four
assertions that describe the fix (warning present, named amounts, "Delete anyway", informed delete
still firing) and passed the three that describe pre-existing behaviour (vacuity guard,
quiet-when-clean, cancel). `lint`, `typecheck`, `test:ci` **447**, the production build.

### What this does not fix, said plainly

The debtor is still told nothing: the warning informs the **payer** — the one person with the power
to erase the record and the least at stake in keeping it. The asymmetry half of F-220's text
therefore survives the row closing. It is recorded in `ACCEPTED.md`'s delete-and-re-add entry as the
next tripwire: if expenses start outliving settlement in practice, the honest fix is a notification
trigger in the F-143 family (a migration, so it queues behind the Sunday production pass rather than
shipping as UI).

---

## F-221 fixed — the item modal's self-removing controls no longer drop focus (2026-08-07, on `main`)

Five controls in the itinerary item dialog swap themselves out of the DOM when clicked — the
edit/delete row becomes a confirm or an edit form, "+ Invite more people" becomes the picker — and a
removed element drops focus to `<body>`. Because `ModalDirective` binds Escape and the Tab trap to
the *host*, focus outside it meant **Escape stopped closing the dialog and Tab walked the page behind
the overlay**: the trap defeated by an `@if` in a caller, not by the directive. The itinerary edit
shipped 2026-08-05, after F-062/F-063 established the focus convention, and didn't inherit it.

Fixed in two layers, on purpose:

**The caller does it right.** All five sites now route through component methods that place focus
with `afterNextRender`, exactly as `photo-detail.component.ts` does — and follow its safe-target
rule: entering the edit focuses the title field, entering the delete confirm focuses **Cancel** (not
"Confirm delete", so reflex-Enter can't delete by momentum — F-084), and backing out of either
returns focus to the control you came from.

**The directive can't be defeated again.** A `MutationObserver` on the dialog is the backstop for the
whole *class*: if any future control removes itself and nobody handles the focus, it pulls focus back
to the **dialog host** (never the first control, which after a swap can be a destructive confirm) —
but only when focus has genuinely fallen to `<body>`, so it never steals focus a caller placed. This
is the piece that means the next modal built without the convention still can't leak its trap.

### Verified, both layers, against the unfixed code first

- `modal-focus-rescue.spec.ts` (5 specs) drives a minimal host with a self-removing button: focus
  lands on the dialog not `<body>`, Escape still fires after the swap, the rescue never lands on the
  swapped-in destructive confirm, and it leaves a caller's deliberate focus alone.
- `item-modal-focus.spec.ts` (6 specs) drives the real `ExperienceDetailComponent`: Delete focuses
  Cancel, Edit focuses the title field, cancelling either returns focus to its origin, and opening
  the invite picker moves focus inside it.

Both suites were run with the fix stashed and failed on exactly the focus assertions (5 of 6, and 2
of 5) — the timing quirk worth recording: a `MutationObserver` callback runs **outside Angular's
zone**, so `fixture.whenStable()` does not await it; the rescue spec needs a real `setTimeout` tick.
`lint`, `typecheck`, `test:ci` **458**, the production build all green.

---

## F-115 fixed — the ghost pages notice they are dead (2026-08-07, on `main`)

Round 7 measured it end to end: 22 seconds after another member deleted the trip, A's tab still
rendered the title, the date range, both member avatars, the Invite button, all five tabs, the chat
history, and an expenses tab reading **"You owe $4.00"** with live settle-up affordances — for an
experience returning `[]` from every query. Every action failed, each with copy that said the
problem was transient. The server behaved correctly throughout; the client turned a permanent
condition into an infinite retry loop.

Both terminal states **already existed** and were already correct — the shell's "Experience not
found", the photo page's "Photo not found". Nothing ever re-asked. That is the whole gap.

### One seam, because per-site handling was already measured not to hold

The fix is built where `SupabaseService` already intercepts session loss, and for the reason its own
comment gives about F-122: *"teaching each call site to recognise a dead session was measured at 35
'Try again' strings of which only 7 route through a shared helper, so per-site handling was never
going to hold."* F-115 is the same shape — 20-odd stores set their own literal failure strings — so
it gets the same treatment rather than 20 edits that the next store will forget.

`rowGoneAt` is a counter bumped when a response comes back **403** (RLS refusal — after a delete the
`experience_members` rows go with it, so every policy on the page refuses at once) or **409** (a
constraint conflict, of which `23503` is a foreign key pointing at a deleted parent).

**It is a hint, and deliberately not a conclusion.** The fetch wrapper cannot read the SQLSTATE out
of the body without consuming it, and 409 also covers unique violations that mean nothing of the
sort — so nothing is believed until the list has been re-read. A false positive costs one GET and
changes nothing on screen. That asymmetry is what makes keying on status alone safe, and it is the
first thing the specs assert.

`ExperienceContext` watches it, re-reads, and only then flips `deleted` — and **not if the re-read
itself failed**, because a dropped connection empties the list too and calling that a deletion is
F-063's confident lie in a new place. `experience` is a live getter over the list (F-142 made it
one), so the shell's existing branch takes over with no further wiring. `PhotoDetailComponent` does
the same through `loadPhoto`, whose PGRST116-vs-fetch-failure split already existed.

### Two defects the specs caught in the fix itself

- **The effect fired at construction.** `effect()` runs once on creation and `rowGoneAt` is a
  running total since app startup, so every experience page would have opened by asking the server
  whether it still exists, on the strength of a failure from an earlier screen. Both consumers now
  hold a baseline.
- **The photo page's effect would have looped.** It read `photo()` reactively while its own reload
  *writes* `photo()`, so every successful re-read scheduled another. Fixed with `untracked`.

Neither was in the finding; both came out of writing the specs.

### The copy, and a spec whose intent was wrong

`describeWriteError` now overrides the caller's fallback for `23503`/`42501`, the same way it
already does for a dead session, because every one of those fallbacks ends in "Try again" and
retrying is the one thing that cannot work.

This **contradicted an existing spec** — `falls back for other Postgres error codes` asserted that a
42501 keeps the caller's message, with a comment noting RLS denials are "real in this app". That
assertion was wrong rather than merely outdated, and it is rewritten with the reasoning rather than
deleted. The wording covers both readings of a 42501 ("it may have been deleted, or you no longer
have access") because from the client the two are indistinguishable until the re-read settles it.

Where the client *can* be definite it now is: a confirmed deletion says **"This trip was deleted"** /
**"This photo was deleted"** rather than the hedged "it may have been removed", which reads as a
second malfunction to someone who was looking at the thing a moment ago.

### Verified

10 new specs in `experience-gone.spec.ts` — verification-not-inference, the failed-re-read case, the
burst collapse, and stopping once settled — plus the rewritten `supabase-error` cases. Run against
the unfixed code the suite does not compile (`isMissingRowError` absent, `deleted` absent), which is
a blunter failure than usual but an unambiguous one. `lint`, `typecheck`, `test:ci` **469**,
`test:scripts` 35, the production build. One pre-existing harness needed the new signal added to its
`SupabaseService` stub.

**Not covered, and worth knowing:** an UPDATE or DELETE that RLS filters to zero rows returns **204
with no error at all** — PostgREST reports success. Nothing here can see that, and it is the same
trap `CLAUDE.md` documents for probes ("a probe asserting 'this is denied' must re-read the row").
Surfaces that need certainty already use `.select().single()` for exactly this reason.

---

## Auth lane, batch 1 — F-123, F-126, F-137, F-138 (2026-08-07, on `main`)

Four of the ten open auth rows. All client-side except F-138's enforcement half, which is a migration
that **has not been applied anywhere** — see the note at the end.

### F-123 — signing out of one device signed out all of them

`auth-js` defaults `signOut()` to `{ scope: 'global' }`, revoking every refresh token the user
holds. Signing out of a borrowed laptop therefore signed them out of the phone in their pocket,
mid-trip, and every device then had to get back in through a rate-limited shared sender. The button
says "Sign out", about the device it is on; nothing in the UI has ever offered "sign out
everywhere", so the blast radius was a default nobody chose. Now `{ scope: 'local' }`.

**What this deliberately does not remove:** the remedy for a *stolen* session. GoTrue still revokes
other sessions on a password change — which is what the profile screen's "Changing your password
signs you out on your other devices" refers to — and that path is untouched by this scope.

### F-126 — the profile re-read on every auth event, and could lose a save

Measured at **3 `profiles` selects on a cold load and 2 per `TOKEN_REFRESHED`, per tab**, every one
returning the row already in memory. `onAuthStateChange` fires far more often than the profile
changes and nothing filtered it. Reads are now keyed on **identity**: a new token is not a new user,
so `TOKEN_REFRESHED` no longer refetches, while a different user signing in still does.

The half that reached users was not the cost. `updateProfile` publishes the saved row; a
`loadProfile` started by a token refresh that landed mid-save resolved *afterwards* and put the
pre-save values back — **the user watched their own edit revert, with no error anywhere.** Every
read now carries a sequence number and drops its result if it has been superseded, and all three
local writers (`updateProfile`, `uploadAvatar`, `updateThemePreference`) publish through one place
that invalidates whatever is in flight.

Two smaller decisions inside it: the claimed user id is taken **before** the await, so two events in
one tick cannot both start a request; and a read that comes back empty **releases** the claim, so a
transient failure retries on the next auth event instead of pinning a null profile forever.

This also clears the stated blocker on `ACCEPTED.md`'s access-token-window entry, whose "Revisit
when" begins "F-126 is fixed, which removes the main objection to a shorter expiry".

### F-137 — the invite survived the straight path and no detour

`/join/:token` → login → signup → back to the join was executed and works. Every *sideways* step
dropped it: signup's "Sign in" was a bare `/login`, login's "Forgot password?" led into a reset flow
carrying nothing. An invitee who mistyped a password finished at the dashboard with no idea what
they had been invited to — and the invite was in an email they had already left.

All four detours now carry it, including the hard one: the reset link puts the `returnUrl` in a
query parameter **on the fixed `/reset-password` path**, so what the email opens is still
unmovable, and `ResetPasswordComponent` lands there instead of the dashboard once the password is
set. The value is re-sanitised at **every** hop rather than trusted because an earlier one checked
it — it ends up in `emailRedirectTo`, which is where an auth token is delivered. `returnUrlParams`
returns `{}` when there is nothing to carry, so ordinary links do not all grow a
`?returnUrl=/dashboard` that means nothing.

### F-138 — a display name of spaces

`Validators.required` passes `'   '`, the component trimmed it to `''`, and `profiles` only bounded
the *upper* length. Client-side there is now a `nonBlankValidator` on both fields that report
`{ required: true }` rather than a new key, so the existing message renders unchanged.

**The migration is the part that is actually enforced**, and writing it surfaced the trap the schema
already documents: a check constraint on `display_name` fires *inside* `handle_new_user`, aborting
the `auth.users` insert and answering **500 on account creation** — F-161, measured then. So the
migration hardens the trigger first (`nullif(btrim(...), '')` per candidate, falling through metadata
→ email → a literal that is unreachable in practice), repairs any existing blank row, and only then
adds `profiles_display_name_not_blank`. `db:check-sync` green.

### Verified

`test:ci` **487** (up from 469), `lint`, `typecheck`, `db:check-sync`, `test:scripts` 35, the
production build. 18 new specs across two files; the detour specs were run with the components
stashed and failed 4 of 12, and the F-126 lost-update spec holds a read open across a save to
reproduce the exact window.

**Not applied anywhere:** `20260807202809_display_name_not_blank.sql` is written and sync-checked but
has been pushed to **neither** project. It joins the Sunday queue behind F-234's ceiling, F-192 and
F-217. Until it lands, F-138's enforcement is client-side only — which is precisely the condition
`AUDITOR-CONVENTIONS.md` says is not enforcement.

---

## F-135 fixed — "check your inbox" stops being a dead end (2026-08-07, on `main`)

Production's **only** terminal signup state, and the reason it went unexamined is structural: dev
has email confirmations **off** and signs straight in, so nobody developing the app ever lands here.

Both of its failure modes are invisible from inside it, and they look identical:

- a **typo'd address** — no mail will arrive, ever;
- an address GoTrue **obfuscates** because the account already exists — also no mail, deliberately,
  since telling the user would be an enumeration oracle.

The screen was one sentence. No resend, no way to correct the address, not even a link to sign in —
and F-168 had the mails that *did* send landing in spam, so the most likely reading of an empty
inbox was the one the screen could do least about.

### Three ways out, because there are three diagnoses

- **Send it again** — it was slow or filtered. Behind a 45-second cooldown with a live countdown:
  GoTrue rate-limits the endpoint and answers 429, and a disabled button beats an error for pressing
  a button the app offered. `emailRedirectTo` goes through the same origin-pinned construction as
  the original signup, so a resend cannot be turned into a redirect elsewhere.
- **Use a different address** — you typed it wrong. Returns to the form with the name and password
  **still filled in** and only the address cleared, so correcting one character is not starting
  over. A spec covers the follow-on submit, because the `submitting` flag had to be released or the
  corrected address could never be sent.
- **Sign in** — you already had an account, which is the case no amount of resending fixes. Carries
  the `returnUrl` (F-137), so an invitee who signed up by mistake still lands on the invite.

The screen also now says the mail *may be in spam* — the cheap half of F-168, and the thing that
stops the resend button being pressed against a delivery that already worked.

### What is still open in F-135's original text

The **collision disclosure** half. Whether signup reveals `user_already_exists` is dev's
`mailer_autoconfirm` setting talking rather than a decision — dev discloses, production obfuscates —
and that is a dashboard difference this repo cannot assert from code. It is the thing **F-179** is
for: `/auth/v1/settings` returns `mailer_autoconfirm` and `disable_signup` publicly, to anyone with
the publishable key that already ships in the bundle. Closing F-179 is what turns that difference
from unnoticed into asserted; this fix makes the *user-facing* consequence survivable either way,
which is why the row closes now rather than waiting.

### Verified

8 rendering specs — a class-only test passes against the old markup, since the dead end *was* the
markup. `test:ci` **495** (up from 487), `lint`, `typecheck`, the production build. The cooldown
spec runs under `fakeAsync` and destroys the fixture to prove the interval is torn down.

---

## F-179 fixed — the dashboard-only auth config is asserted now (2026-08-07, on `main`)

The settings that decide whether signups are open, whether an address is verified, which providers
exist, where an auth token is delivered and which origins may receive it live in the Supabase
dashboard and **in no file in this repository**. Nothing checked any of them. The Site URL *alone*
has already been the entire vulnerability once — F-118, production still holding Supabase's default
`http://localhost:3000` and delivering auth tokens to whatever a user ran on their own port 3000 —
and a fully green toolchain coexisted with that for weeks.

`scripts/check-auth-config.mjs` (`npm run check:auth`) measures all of it against both live
projects and fails naming the mismatch. **No credentials**: the publishable key it reads out of
`src/environments/` already ships in the client bundle, and every endpoint is public. That property
is the entire reason this can run anywhere, and it is what F-179 was pointing at.

Run today against both projects, everything matches `CLAUDE.md` exactly — including GoTrue
**v2.195.0**, which the auth section records and which is what makes its source-level reading of
F-134 still valid.

### What it asserts, and one thing it deliberately does not

`/auth/v1/settings` gives `disable_signup`, `mailer_autoconfirm` and the provider list — the last
because **Google is planned but skipped**: `handle_new_user` has no `full_name` handling, so a
provider enabled in the dashboard alone would land profiles named from whatever metadata arrived.
The bogus-token `verify` technique gives the Site URL (any rejected candidate falls back to it,
naming it on the way past) and then the boundary itself: 3 origins that must be accepted, 10 that
must be rejected across both projects.

**GoTrue's version is reported, never asserted.** Supabase upgrades it on its own schedule and a
routine bump must not fail anything — but it is *why* the F-134 source analysis holds, so a change
belongs in the log where someone re-reads that analysis against it.

**Loopback is asserted as accepted**, which looks backwards until you read F-134: that behaviour is
on `ACCEPTED.md`, and the acceptance covers platform behaviour this repo cannot change. Asserting it
means that if Supabase ever removes it, the check says so. A silent improvement is still drift.

### Two defects found by running it rather than writing it

- **A throttled probe was reported as a configuration change.** A burst of runs drew a 429, the
  Location header came back empty, and the check said *"Site URL measured as null"* — the single
  most alarming sentence it can produce, for a rate limit. Unmeasurable is now a **separate category
  from wrong**, with its own exit path and a message that says so in as many words.
- **One throttled probe abandoned the rest of the project**, which could hide a real change behind a
  rate limit. Probes are now individually resilient, and a project with any unmeasurable probe is
  re-measured once after 60s before anything is reported — because this check emails a human, and an
  alarm that fires for a rate limit is an alarm that gets muted.

Each assertion was also perturbed and confirmed to fail: a wrong Site URL, a wrong
`mailer_autoconfirm`, and an origin claimed to be rejected that is actually accepted.

### Placement, decided against the obvious

F-179 observed the gap in the **uptime** workflow ("probes this host every 15 minutes and checks
none of it"), and that is *not* where this went. That workflow is a handful of curls with no
checkout; this needs the repo and Node, and adding both to a 15-minute cron would multiply its cost
for a subject that has drifted **exactly once, ever** (dev, round 8 → 9). It runs **daily** in
`.github/workflows/auth-config.yml`, plus on any push touching the script or `src/environments/` —
which catches the likelier mistake, someone editing the expected table. It is deliberately **not** in
the PR CI: every assertion is a live third-party call, and a Supabase blip must not fail a pull
request.

F-179's other half — `CLAUDE.md` calling the boundary "not stable — three measurements, three
shapes", the belief that made a CI assertion look pointless — was already corrected during the docs
pass earlier today. The section now records one drift event ever and says to treat a change as an
event worth filing, which is what this check now does automatically.

### Verified

`npm run check:auth` green against both projects, `lint`, `test:scripts` 35, `test:ci` 495. This is
also the mechanism F-135's remaining half was waiting on: whether signup discloses
`user_already_exists` follows from `mailer_autoconfirm`, which is now asserted per project rather
than being a dashboard difference nobody was watching.

---

## F-243 — filed from an ACCEPTED.md review, not an audit round (2026-08-07)

Found by reading `audit/ACCEPTED.md` critically against the stated end goal of native apps, at the
user's request. Not a lane's find: it falls between three of them — the retention model is security's,
the missing flow is feature's, and the store requirement is production's — which is a fair part of
why nobody had it.

| ID | Ref | Sev | Auditor | Finding | Where | Status | Last verified |
|---|---|---|---|---|---|---|---|
| F-243 | — | MEDIUM | feature | **There is no account-deletion path, and native apps cannot ship without one.** Apple's App Store guideline 5.1.1(v) and Google Play's data-deletion policy both require an app that supports account creation to offer account deletion *from inside the app*; trippy offers none, and `privacy.component.html` answers the obligation with a manual route — email `privacy@itrippy.net` and "we'll do it within 30 days". That is workable for a website and is a **release prerequisite** the moment the store route in `docs/mobile-evaluation.md` is taken. Three things already depend on the flow that does not exist: `ACCEPTED.md`'s `deleted_comments` retention model is "kept until the author's account is deleted", which currently evaluates to *indefinitely*; the cascade built for it (`20260803185117_deleted_comments_cascade_on_account_deletion.sql`) has **never been exercised**; and F-162's ~18 undeclared profile FK on-delete choices become money-integrity decisions the day it runs, because an expense's `paid_by` cannot simply vanish. Distinct from F-129 (INFO), which observes the dead end among several, and from F-162 (INFO), which owns the FK posture: this is the **store-blocking** framing neither carries, and `docs/mobile-evaluation.md`'s own blocking list does not mention it at all | `src/app/legal/privacy.component.html` (retention + deletion section); `src/app/profile/profile.component.html` (no affordance); `audit/ACCEPTED.md` (`deleted_comments`); `docs/mobile-evaluation.md` (blocking list); cross-ref F-129, F-162, F-060 | open | 2026-08-07 |

### Why it is filed rather than fixed

Building it is not a small change and at least three of its decisions are not the repository's to
make: whether deletion is immediate or a 30-day soft window (the privacy policy currently promises
the latter), what happens to expenses recorded against other members (the policy already says
"anonymized form so their balances still add up", which is a real design), and whether a deleted
member's chat and itinerary contributions disappear or are attributed to a tombstone. F-162's FK
posture has to be settled in the same change, because it decides all three at the database level.

The cheap part that could go first, and does not need those answers: **exercise the cascade.** It has
been designed-for since 2026-08-03 and never run, so nobody knows whether deleting an `auth.users`
row succeeds or fails on a restrict-by-omission FK. That is one dev-project experiment against a
throwaway account, and it converts F-162 from an inventory into a measurement.

---

## The account-deletion cascade, measured statically (2026-08-07)

F-243's cheap first step, taken: convert F-162 from an inventory into an answer. **The live delete
could not be run from this machine** — it is an admin operation and `.env.audit` here holds only the
`SUPABASE_AUDIT_*` pair and the three `DEV_USER_*` accounts, no service-role key. So this is the
schema read exhaustively, plus a probe written to settle it the moment a key exists.

### The number was wrong, and the shape is worse than "undeclared"

F-162 says "~18 profile FKs" are undeclared. Parsed from `schema.sql`: **28 foreign keys reference a
user identity, and 22 of them declare no `ON DELETE` clause.** In Postgres that is `NO ACTION`, which
*refuses* the delete while a referencing row exists — so this is not an ambiguity to be resolved
later, it is a decision already made by omission, and the decision is "no account may ever be
deleted".

`profiles.id references auth.users (id) on delete cascade`, so deleting the auth row deletes the
profile row, and **the profile row is what the 22 refuse.**

### The six that cascade are exactly the ones somebody thought about

| table.column | added |
|---|---|
| `deleted_comments.author_id`, `.deleted_by` | 2026-08-03, F-060 — *for this purpose* |
| `experience_member_removals.user_id`, `.removed_by` | 2026-08-06, F-190 |
| `client_reports.user_id` | 2026-08-07, F-180 |
| `profiles.id` | baseline |

Every deliberate cascade post-dates F-060, and every blocker is from the baseline schema. **The
lesson was learned once and applied only to tables written afterwards — never backfilled.** So
`ACCEPTED.md`'s claim that the comment archive "no longer blocks a future account-deletion path" is
true, and was 2 of 28.

### What blocks, and the four decisions hiding in it

The 22 are not one problem. They are four, and only the third is mechanical:

1. **Authorship of content other people still need** — `chat_messages.author_id`,
   `comments.author_id`, `media.uploaded_by`, `ideas.suggested_by`, `itinerary_items.created_by`.
   Cascading destroys the trip's history for everyone else who was on it. These want a tombstone —
   `set null` with a "deleted user" rendering, which several of these columns are `not null` today
   and would need altering.
2. **Money** — `expenses.paid_by`, `expense_splits.user_id`. Cascading here silently rewrites other
   members' balances, which is the one thing this app must never do. The privacy policy already
   commits to the answer — *"expenses recorded with other members may be kept in anonymized form so
   their balances still add up"* — so the design is settled and the schema does not implement it.
3. **Rows that are purely about the person** — `experience_members`, `friendships` (×3),
   `idea_votes`, `reactions`, `itinerary_item_attendees` (×2), `notifications.recipient_id`,
   `experience_invites.created_by`, `experience_member_invites` (×2). Cascade is simply right.
4. **`experiences.created_by`** — the awkward one. The creator leaving must not delete a trip other
   people are still using, and there is no concept of transferring ownership. Needs one, or a
   sentinel.

### The prediction, and the probe that can falsify it

`audit/probes/archive/feature/2026-08-07-account-deletion-cascade.mjs` — written now, runnable when
a service-role key is present, dev-only and hard-coded so it cannot be pointed at production. It
asserts two things:

- a brand-new user with no activity **deletes cleanly** (only `profiles`, which cascades);
- a user who has joined **one** experience is **refused**, naming `experience_members_user_id_fkey`.

That second one is the whole finding in miniature: joining an experience is the least a real account
can have done, and it is already enough to make deletion impossible. If the probe contradicts it,
the static reading is wrong and F-243's scope changes — which is why it is written as a falsifiable
claim rather than a conclusion.

It creates its own throwaway accounts, deletes the fixtures it made, and reports loudly if cleanup
fails.

### What this changes about F-243

Nothing about its severity, and quite a lot about its cost. The work is not "add a delete button" —
it is 22 FK decisions in four groups, at least one of which (money) needs an anonymisation design
that the privacy policy has already promised users. That is a migration touching most of the schema,
so it belongs **behind** the Sunday production pass rather than in front of it, and it wants the
`db-migrations` skill read first.

---

## F-244 — the tripwire for F-131's server-side half has never given a verdict (2026-08-07)

| ID | Ref | Sev | Auditor | Finding | Where | Status | Last verified |
|---|---|---|---|---|---|---|---|
| F-244 | — | MEDIUM | auth | **`password-change-requires-reauthentication` cannot distinguish the two answers it exists to distinguish, and on its first real run it returned the alarming one.** The probe signs in and immediately calls `updateUser({ password })`; `reauthentication_needed` means "Secure password change" is ON, and `same_password` is read as OFF. But a sign-in *seconds earlier* is itself recent authentication, which the probe's own comment concedes ("some configurations let it through") — so `same_password` does not separate "the setting is off" from "the setting is on and the session was fresh enough". It had been **skipping since it was written** (2026-08-03, audit password below dev's 8-char minimum), so it has never returned a meaningful verdict at all; the claim in its header that the setting "was turned on for both projects on 2026-08-03" has therefore never been machine-confirmed. Run 2026-08-07 it now reports `reached the change logic without reauthentication — "Secure password change" appears OFF` on **dev**. Production is unmeasured and cannot be measured here, because probes must never sign in to production. This matters because **F-131 is `fixed` partly on the strength of this setting**: `auth.service.ts` says the in-app current-password field "exists so the user meets a labelled input rather than a refusal after the fact" and that the dashboard setting "is the actual boundary". If it is genuinely off, the boundary is a client-side check that an attacker holding a session simply does not call — F-131's original shape, restored. **Becomes HIGH if a dashboard check confirms it is off on production** | `audit/probes/suites/password-change.mjs` (the probe and its own caveat); `src/app/core/auth.service.ts` (`changePassword`); F-131's canonical row; Supabase dashboard → Authentication, both projects | fixed | 2026-08-07 |

### Why this is filed as a probe defect rather than "the setting is off"

Because the honest reading of the evidence is that **the instrument is inconclusive**, and reporting the alarming branch as fact would be exactly the mistake the security lane keeps catching elsewhere — asserting a configuration from a measurement that cannot see it. Two things are true and separable:

- **Certain:** the probe cannot do the job its header claims, and has never once produced a
  non-skip verdict. That alone makes F-131's "fixed" status rest on an unverified assumption.
- **Unconfirmed and serious:** the setting may be off on dev, and production is unknown.

### Resolving it needs one dashboard look and one probe change

The dashboard check is seconds and is the user's to make: **Authentication → Providers/Settings → "Secure password change", both projects.** That answers the urgent half immediately.

The probe change is the durable half, and it is not free: distinguishing the two cases requires a session **old enough to fall outside GoTrue's recent-authentication window**, which a probe that signs in and asserts within the same second cannot produce. Options, none obviously best: hold a refresh token across runs, use `auth.reauthenticate()` and assert on *its* behaviour instead, or accept that this specific setting is only assertable by hand and say so in the header rather than implying a tripwire that does not trip. Until one is chosen the header's confidence should be reduced — a probe that claims to be a lock and is a label is the same defect F-131 was about, one level up.

### The neighbouring measurement that did work

The same run established the JWT expiry baseline that `ACCEPTED.md`'s deferral needs: **dev is 3600s (~60 min)**, asserted now by `jwt-expiry-matches-the-documented-window` rather than merely printed. `check:auth` cannot cover this — `/auth/v1/settings` does not expose JWT expiry — so holding a real token is the only way to know it, and that is dev-only by the same rule that leaves production unmeasured above.

---

## F-244 resolved — the setting is ON, which is what makes the probe a defect (2026-08-07)

The owner checked the dashboard: **"Secure password change" is ON for dev.** That is the good
outcome for the app and the bad one for the probe, and it converts F-244 from *ambiguous* to
*confirmed*.

A tripwire that reports the alarm state while the alarm condition is absent has not merely failed —
it has produced **the same output in both worlds**, so it could never have meant anything. Had the
setting genuinely been turned off, the run would have looked identical. Four days of a green-looking
suite were resting on a probe that had been skipping since the day it was written, and its first real
verdict was wrong.

### Why it cannot work, stated so nobody rebuilds it

GoTrue requires *recent* authentication, and the probe signed in **immediately** beforehand — the
freshest session obtainable. So `updateUser({password})` is permitted whether the setting is on or
off. Detecting it needs either a session older than the recency window, which a probe that signs in
and asserts within one second cannot produce, or a `reauthenticate()` call, which sends mail to the
audit user and burns a rate limit. Neither is worth it for a boolean.

### What replaced it, and why the replacement is not a consolation prize

`fresh-session-may-change-its-own-password` asserts something narrower and actually true: a
freshly-authenticated session may change its own password. That is not a security property — it is
**the property `AuthService.changePassword` depends on**. It proves the current password on an
*isolated* client and then calls `updateUser` on the main one, never refreshing the main session's
recency. If GoTrue ever demanded reauthentication for fresh sessions too, that flow would break for
everyone, and the probe now fails loudly instead of passing quietly.

Checked while investigating, and reassuring: `reauthentication_needed` **is** mapped in
`auth-error.ts` — *"For your security, sign in again before changing your password."* — with a spec
covering it. So a user on a long-lived session whose change is refused gets an instruction rather
than a shrug. That was the live bug this could have been and it is not one.

### Where the setting now lives

`CLAUDE.md`'s auth configuration table, alongside the other dashboard-only facts, with two new
columns and an honest confidence marker on each: **secure password change** (dev on, confirmed by
dashboard 2026-08-07; production on since 2026-08-03 and **not re-verified**) and **JWT expiry** (dev
3600s, probed; production assumed). Neither is reachable by `check:auth` — `/auth/v1/settings`
exposes neither — so both stay dashboard looks, which is exactly the class of fact that table exists
to hold.

**Production's row is the one still carrying unverified claims**, and it is the row that matters.
Two dashboard glances close it.

---

## F-114 and F-117 fixed — the collab lane is now empty (2026-08-07, on `main`)

The last two rows from round 7, both about the same seam: chat is live and everything else is not.

### F-114 — an announcement the itinerary tab could not honour

The trigger posts "X added to the itinerary", realtime delivers it to an open chat, and the
itinerary list still holds whatever it fetched before the item existed. `selectedItem` is a lookup
into that list, so clicking set an id that resolved to nothing — **no modal, no message, no error**.

What made it a finding rather than a missing feature is the asymmetry round 7 spotted: the
*deletion* path was already handled well — the trigger tombstones the chat row, the UPDATE arrives
live, and clicking explains when and by whom. Only the create path failed, and only silently.

`selectItineraryItem` now fetches on a miss and merges the result into `itinerary()`, so the grid
shows the item too — which is what "added to the itinerary" led the user to expect. Three states
instead of one: the modal, a brief "Opening event…" while the fetch is out, and **"Event not
found"** when it genuinely is not there.

Two decisions inside it:

- **A targeted fetch, not `refresh()`**, which the round-7 sketch also offered. `refresh()` is gated
  to one run per 2s by `RefreshGate` and returns `void`, so it can neither be awaited nor relied on
  to have run. This needs a definitive answer about one id.
- **A superseded fetch may not write its verdict.** Click one announcement, then another before the
  first lands, and without the guard the older fetch's "not found" would apply to whatever is open
  now. Pinned by a spec.

### F-117 — live order and reloaded order disagreed

The realtime INSERT handler appended without sorting, on the stated reasoning that *"realtime only
ever delivers newer messages, so a plain append is correct."* Delivery order is not commit order:
two messages committing **5 ms apart** arrive in whichever order the channel hands them over, while
the fetch sorts by `created_at`. So the thread you were watching and the same thread after a reload
disagreed — and the one that looked wrong was the live one.

Both paths now share one comparator, and it **breaks ties on `id`**. That part is not incidental:
`createdAt` is a JS `Date` at millisecond precision while Postgres stores microseconds, so a
collision is reachable — and without a tiebreak those two messages would be free to swap between
renders. Messages visibly reordering while someone reads them is a worse bug than the one being
fixed. The residual disagreement with the server is sub-millisecond, i.e. invisible to anyone
reading two messages posted in the same millisecond.

### Verified

13 new specs. Both suites were run against the stashed stores first: F-117's failed on exactly the
symptom round 7 measured (`Expected 'later' to equal 'earlier'`), and F-114's failed to compile,
since the states it asserts did not exist.

**Two existing harnesses needed updating, and that is worth noting rather than hiding**: adding two
signals the shell template reads broke `item-modal-focus.spec.ts` and
`experience-edit-form-rejection.spec.ts`, both of which stub `ItineraryStore` by hand. A hand-written
stub of a growing interface is a maintenance edge these full-component harnesses will keep paying —
the third occurrence is the point at which a shared factory is worth more than the duplication.

`lint`, `typecheck`, `test:ci` **508** (up from 495), the production build.

---

## F-154 fixed — Friends joins the two conventions everything else follows (2026-08-07, on `main`)

`FriendsService` was the outlier to both of the app's state conventions, and **each half had already
been filed as a bug somewhere else** — which is what made it a code-lane finding rather than two
separate defects.

**A failed load rendered as "no friends."** `load()` returned silently on error, leaving all three
lists empty, and the page told someone with a dropped connection *"No friends yet — search above to
send your first friend request."* That is F-033's class, which `experience-load-state.component.ts`
exists to prevent — and F-052 was the identical shape one method over in `searchUsers`, fixed there
by throwing and left here. There are now `loading` and `loadFailed` signals and a three-branch
render, ordered loading → failed → empty, because the list is empty in all three states and checking
`length === 0` first is the bug.

One decision inside it: a failed **refresh** keeps the previous list rather than clearing it.
Emptying a page that was correct a moment ago is a worse answer than showing it with a warning, and
the flag is what tells the page not to trust it.

**Nothing ever re-read it.** `load()` ran once at construction and the service is
`providedIn: 'root'`, so a friend request accepted on another device — or by this user in another
tab — never appeared until a full page reload. That is F-113's class, which every experience-scoped
store already solves with `RefreshGate`; Friends was simply never given one. It has one now, called
on page entry, plus an ungated retry behind the failure state since a user who presses "Try again"
has asked.

### The stub-drift trigger fired, and this is the record of it

The F-114 section written earlier today said: *"A hand-written stub of a growing interface is a
maintenance edge these full-component harnesses will keep paying — the third occurrence is the point
at which a shared factory is worth more than the duplication."*

That was hours ago and it is now **three occurrences in one day**:

| spec | broke because | added |
|---|---|---|
| `item-modal-focus.spec.ts` | `ItineraryStore` gained two signals the shell reads | F-114 |
| `experience-edit-form-rejection.spec.ts` | same two signals | F-114 |
| `friends-search-rejection.spec.ts` | `FriendsService` gained `refresh`, `load`, `loading`, `loadFailed` | F-154 |

Each was a one-line fix and none was a real defect, which is exactly why it will keep happening: the
cost is invisible until a store grows, and then it lands on whoever is doing something unrelated.
**Not done in this change** — a spec-harness refactor does not belong inside a fix, and mixing them
would make both harder to review. Recorded here so the next person meets the evidence rather than
re-deriving it, and so the trigger cannot quietly go unhonoured the way the ones in `ACCEPTED.md`
did before today's sweep.

**Discharged the same day** — see *"The stub-drift trigger, honoured"* at the end of this file.
`src/testing/store-stubs.ts` now owns the drift for all three of the stores above, plus two more.

### Verified

8 new specs covering both halves, including the signed-out case (no user is the *empty* state, not a
failure) and the failed-refresh-keeps-the-list behaviour. The gate's timing is deliberately **not**
re-tested here — `refresh-gate.spec.ts` covers it exhaustively with an injected clock, and it could
not use that technique anyway, since `RefreshGate` captures `Date.now` as a direct reference at
construction and jasmine's clock cannot reach it afterwards. What this pins is the wiring.

`lint`, `typecheck`, `test:ci` **516** (up from 508), the production build.

## The stub-drift trigger, honoured (2026-08-07, on `main`)

Not a finding — the discharge of the one recorded in F-154 above. It carries no `F-nnn` because
nothing was wrong with the app; what was wrong was the *cost of changing it*.

### What the harnesses cost before this

Thirteen specs rendered a whole component and hand-wrote a `useValue` object for each store it
injects. Those objects were untyped, so the compiler accepted them however incomplete they were —
and the moment a store gained a member the template reads, the spec failed **at runtime**, with
`x is not a function`, in a spec about something else entirely. Three of those in one day is what
tripped the trigger.

### The fix is an inversion, not a deduplication

`src/testing/store-stubs.ts` exports one factory per wide injectable, and the point is the **return
type**: `PublicSurface<T>`, not `Partial<T>` and not `any`. So the compiler demands every member be
present *in that one file*, and adding a member to a store now fails the factory rather than N
specs — at compile time, at the moment the store changes, with the error naming the thing that
changed. A factory typed loosely enough to be convenient would have moved the maintenance instead
of removing it.

`PublicSurface<T> = { [K in keyof T]: T[K] }` exists because a class type cannot be satisfied by an
object literal when the class has private fields — TypeScript brands those to the declaration.
Mapping over `keyof T` drops them, since `keyof` on a class yields only public keys, which is
exactly the surface a template can read.

Five injectables earned a factory, by width: `ItineraryStore` (47 members), `ExperienceDetailStore`
(31), `ExpensesStore` (18), `FriendsService` (13), `MemberInvitesService` (8). Narrow services stay
stubbed inline at their one call site, where a reader can see the whole thing.

### Measured, not asserted

The inversion was checked the way the probes check policies — by attempting the thing:

```
# add `readonly driftProbe = signal(false)` to ExpensesStore and MemberInvitesService
npx tsc -p tsconfig.spec.json --noEmit
```

The only file blamed is `src/testing/store-stubs.ts`. All thirteen converted harnesses stay silent.
Re-run it if a change to that file ever looks like it might have loosened the types.

### Two defects it surfaced on the way

Both had been hidden by the untyped literals, which is the argument for the change restated as
evidence:

- `expenses-balance.spec.ts` declared `balances` as `signal<unknown[]>` and passed it to a store
  whose `balances` is `Signal<MemberBalance[]>`. Nothing had ever type-checked that boundary.
- The same spec passed `loading.asReadonly()` and `loadFailed.asReadonly()` where `ExpensesStore`
  exposes plain `WritableSignal`s — a mismatch the object literal absorbed silently.

### Scope

`tsconfig.app.json` excludes `src/testing/**`, so nothing here can be imported by app code and none
of it reaches a bundle. Every default is inert — empty, `false`, or a spy that fails loudly if
called — deliberately, so no spec can come to depend on a convenience default buried in a shared
file.

### Verified

`lint`, `typecheck`, `test:ci` **516/516** (unchanged — this is a refactor; the same assertions run
against the same components), `test:scripts` 35/35, the production build (559.73 kB raw /
139.98 kB transfer initial).
