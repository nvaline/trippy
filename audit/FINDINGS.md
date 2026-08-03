# trippy findings ledger

Every finding any audit round has reported, with a stable global ID and its current status. This is
the auditor's memory: reports are snapshots of one run, and without this file each round has to
re-derive what was already known and can silently let a closed finding come back.

**How to use it.** Every audit run updates this file — including a run that finds nothing new, which
still refreshes *last verified*. IDs (`F-001`…) never change or get reused; a finding that comes back
keeps its ID and moves to `regressed`. Report-local IDs (`C1`, `M4`) are only unique within a report,
which is why they're recorded as a reference rather than used as the key.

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

**Regression pass.** A full run re-verifies every `fixed` row against current code. A delta run
re-verifies the `fixed` rows whose files appear in the diff. Anything found present again is filed as
a new finding one severity step higher, cross-referenced to its original ID — a fix that didn't hold
is worse than the original, because it was believed closed.

---

## Round 1 — `2026-08-02-audit.md`

| ID | Ref | Sev | Finding | Where | Status | Last verified |
|---|---|---|---|---|---|---|
| F-001 | C1 | CRITICAL | Refresh or deep-link of any experience/photo page shows "Experience not found" | `src/app/experiences/experiences-loaded.resolver.ts` | fixed | 2026-08-03 |
| F-002 | H1 | HIGH | `itinerary_item_attendees` UPDATE policy pins only `status`, leaving the row rewritable | `supabase/schema.sql` (attendee update policy) | fixed | 2026-08-03 |
| F-003 | H2 | HIGH | `experienceDays()` mixes local parsing with UTC serialization — grid off by one day east of UTC | `src/app/dashboard/experience.ts:103` | fixed | 2026-08-03 |
| F-004 | H3 | HIGH | Invite links never expire and cannot be revoked | `supabase/schema.sql` (`experience_invites`) | fixed | 2026-08-03 |
| F-005 | M1 | MEDIUM | `friendships` UPDATE policy has the same column-pinning gap as F-002 | `supabase/schema.sql` (friendships policies) | fixed | 2026-08-03 |
| F-006 | M2 | MEDIUM | `isUpcoming`/`isCompleted` compare a local date against UTC "today" | `src/app/dashboard/experience.ts:141` | fixed | 2026-08-03 |
| F-007 | M3 | MEDIUM | Any event starting at 23:00 or later fails to save with a generic error | `src/app/dashboard/experience.ts:178` | fixed | 2026-08-03 |
| F-008 | M4 | MEDIUM | Chat subscribes to realtime after the initial fetch — a message in the gap is lost | `src/app/experiences/experience-chat.store.ts` | fixed | 2026-08-03 |
| F-009 | M5 | MEDIUM | Photo signed URLs expire after an hour and are never refreshed | `src/app/experiences/timeline-photo.store.ts:23` | fixed | 2026-08-03 |
| F-010 | M6 | MEDIUM | Leaflet JS and CSS ship in the initial bundle for one route | `angular.json`, `src/app/map/` | fixed | 2026-08-03 |
| F-011 | M7 | MEDIUM | Angular 20.2.4 carries published XSS and DoS advisories | `package.json` | fixed | 2026-08-03 |
| F-012 | M8 | MEDIUM | `expense_splits` has no INSERT policy, so MVP item 3 can't be built as designed | `supabase/schema.sql` | accepted | 2026-08-03 |
| F-013 | M9 | MEDIUM | `experiences` UPDATE policy has no `WITH CHECK` — `created_by` reassignable | `supabase/schema.sql` | fixed | 2026-08-03 |
| F-014 | M10 | MEDIUM | `ExperienceDetailStore` is 1,143 lines owning six concerns and all its data access | `src/app/experiences/` | fixed | 2026-08-03 |
| F-015 | M11 | MEDIUM | Failures in six store operations are swallowed, leaving stale UI with no error | `src/app/experiences/*.store.ts` | fixed | 2026-08-03 |
| F-016 | M12 | MEDIUM | Zero tests, no lint, no CI | `package.json`, `.github/workflows/` | fixed | 2026-08-03 |
| F-017 | M13 | MEDIUM | `schema.sql` is a single mutable file with no migration history or drift detection | `supabase/` | fixed | 2026-08-03 |
| F-018 | L1 | LOW | Modals have no dialog semantics, focus management, or Esc-to-close | `src/app/shared/modal.directive.ts` | fixed | 2026-08-03 |
| F-019 | L2 | LOW | Six text inputs are named only by their placeholder | various templates | fixed | 2026-08-03 |
| F-020 | L3 | LOW | No length limit on any user-entered text, client or database | `supabase/migrations/20260802213417_*` | fixed | 2026-08-03 |
| F-021 | L4 | LOW | `is_experience_member`/`is_experience_admin` are definer without `set search_path` | `supabase/schema.sql` | fixed | 2026-08-03 |
| F-022 | L5 | LOW | No wildcard route and no route titles | `src/app/app.routes.ts:112` | fixed | 2026-08-03 |
| F-023 | L6 | LOW | Timeline images have no lazy-loading, intrinsic dimensions, or `NgOptimizedImage` | `src/app/experiences/tabs/timeline-tab.component.html:12` | fixed | 2026-08-03 |
| F-024 | L7 | LOW | The dashboard search input does nothing | `src/app/dashboard/` | fixed | 2026-08-03 |
| F-025 | L8 | LOW | Two Angular-practice outliers against an otherwise consistent codebase | `src/app/` | fixed | 2026-08-03 |
| F-026 | L9 | LOW | Dev and production share one Supabase project; no host, no error monitoring | `src/environments/` | fixed | 2026-08-03 |
| F-027 | I1 | INFO | Designed in the schema, absent from the app | `supabase/schema.sql` | open | 2026-08-03 |
| F-028 | I2 | INFO | Operations with no policy, so the corresponding edit can never exist | `supabase/schema.sql` | open | 2026-08-03 |
| F-029 | I3 | INFO | Smaller gaps the code implies but nobody has asked for | — | open | 2026-08-03 |

`F-012` is on the ledger as `accepted` rather than `fixed` on purpose: `expense_splits` still has no
INSERT policy, and that is now the deliberate answer — `create_expense` owns the write so the
shares-sum-to-total invariant can be enforced where the whole set is visible. See **`expense_splits`
has no INSERT policy** in `ACCEPTED.md`.

`F-026` is split by outcome: the dev/production project split shipped, but the host and error
monitoring half carried forward and is tracked as `F-045`.

## Round 2 — `2026-08-02-audit-2.md`

| ID | Ref | Sev | Finding | Where | Status | Last verified |
|---|---|---|---|---|---|---|
| F-030 | H1 | HIGH | Chat opens on the oldest message and never scrolls to new ones | `src/app/experiences/tabs/chat-tab.component.ts` | fixed | 2026-08-03 |
| F-031 | M1 | MEDIUM | Deleting an experience orphans every photo file — unreadable and undeletable | `src/app/experiences/experience-detail.store.ts` | fixed | 2026-08-03 |
| F-032 | M2 | MEDIUM | Invite expiry enforced by a column default, not RLS — a member can mint a long-lived token | `supabase/migrations/20260802233405_*` | fixed | 2026-08-03 |
| F-033 | M3 | MEDIUM | Dashboard, Calendar and Map render "you have nothing" when the fetch failed | `src/app/shared/experience-load-state.component.ts` | fixed | 2026-08-03 |
| F-034 | M4 | MEDIUM | Four inputs bind to length-constrained columns with no `maxlength` | various templates | fixed | 2026-08-03 |
| F-035 | M5 | MEDIUM | `schema.sql` has already drifted from the migrations it claims to mirror | `scripts/check-schema-sync.mjs` | fixed | 2026-08-03 |
| F-036 | M6 | MEDIUM | The magic-link redirect target is built from an unvalidated query parameter | `src/app/auth/return-url.ts` | fixed | 2026-08-03 |
| F-037 | L1 | LOW | Two icon-only buttons still have no accessible name | various templates | fixed | 2026-08-03 |
| F-038 | L2 | LOW | An end time that isn't after the start is silently replaced instead of rejected | `src/app/experiences/tabs/` | fixed | 2026-08-03 |
| F-039 | L3 | LOW | The photo detail page swallows two load failures | `src/app/experiences/photo-detail.component.ts` | fixed | 2026-08-03 |
| F-040 | L4 | LOW | The timeline renders a blank page while photos load | `src/app/experiences/tabs/timeline-tab.component.html` | fixed | 2026-08-03 |
| F-041 | L5 | LOW | The itinerary member filter permanently hides anyone who joins later | `src/app/experiences/tabs/member-filter.ts` | fixed | 2026-08-03 |
| F-042 | L6 | LOW | The invite modal always claims seven days, including for a reused token | `src/app/experiences/experience-detail.component.html` | fixed | 2026-08-03 |
| F-043 | L7 | LOW | Zoneless is blocked by three plain fields | `src/app/app.config.ts:15` | open | 2026-08-03 |
| F-044 | L8 | LOW | No host, no SPA rewrite rule, no CSP; error monitoring is a `console.error` | `src/app/core/app-error-handler.ts` | open | 2026-08-03 |
| F-045 | I1 | INFO | What is still designed-but-unbuilt | `supabase/schema.sql` | open | 2026-08-03 |
| F-046 | I2 | INFO | Operations with no policy, so the corresponding edit still cannot exist | `supabase/schema.sql` | open | 2026-08-03 |
| F-047 | I3 | INFO | Smaller gaps the code implies | — | open | 2026-08-03 |

`F-043`'s blockers were removed (the three plain fields are signals now); what remains is the
decision to call `provideZonelessChangeDetection()`, not work. `F-044` is partly closed — an
`ErrorHandler` exists — and the rest waits on a host being chosen.

---

## Open items carried into round 3

| ID | Sev | Summary | Blocked on |
|---|---|---|---|
| F-043 | LOW | Zoneless flip not made | a decision, not work |
| F-044 | LOW | No host, SPA rewrite rule, CSP; console-only monitoring | choosing a host |
| F-027 / F-045 | INFO | `documents` (MVP 5), payment deep-links (MVP 4), `reactions`, `notifications` unbuilt | product sequencing |
| F-028 / F-046 | INFO | Tables with operations no policy permits | intentional until a feature needs them |
| F-029 / F-047 | INFO | Member removal, leave-experience, itinerary item editing | nobody has asked |

Also known and deliberately not re-litigated each round: the Supabase auth redirect allow-lists have
no `/**` path wildcard and no production origin (documented in `CLAUDE.md`), and CI has never run on
an actual runner despite the workflow passing locally for 30+ commits.
