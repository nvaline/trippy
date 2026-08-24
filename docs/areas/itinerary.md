# Itinerary

The itinerary tab (agenda + calendar), item editing and RSVPs, and calendar export — both the
per-item links and the live subscription feed.

Full story: `docs/build-log/2026-08.md` — "The itinerary tab is agenda + calendar", "Itinerary events
export to calendars", "The write boundaries stopped leaning on PostgREST".

## Agenda and calendar live in one component

`itinerary-tab.component.{ts,html}` was rewritten in place rather than split into children, matching
the `photo-detail.component.ts` precedent: three guards elsewhere already hardcode exact tab file
paths, so splitting means updating them for no benefit.

The view choice persists per experience in versioned localStorage, the same way the member-filter
dots it replaced used to.

- **The calendar's initial positioning is the one place a naive `effect()` is wrong.** Scrolling to
  "today, or the trip's first day" and to the earliest event in view only makes sense **once**, on
  entry. A plain `effect()` reading `itineraryDays()` re-runs on every background refresh and snaps
  a user's scroll back after they have already paged. Fixed with `afterRenderEffect` (first use in
  this codebase), a `hasPositionedCalendar` flag as the actual guard, and `untracked()` around the
  reads that only compute the position.
- **A spec asserting this must await the post-render flush.** The first version of
  `itinerary-calendar-paging.spec.ts` asserted immediately after a background re-emit and passed
  even with the guard deleted entirely. `fixture.whenStable()` after the write is what made the
  mutation run catch it.
- **Nested `<button>`s aren't valid HTML**, and an agenda card needs two independent tap targets. The
  open-the-modal button wraps only the title and meta line; the RSVP row is a **sibling**.
- **A public event the user isn't part of is a real fourth state** the handoff didn't name. The
  agenda card renders no third row for it rather than inventing one — tap still opens the item modal
  where Join lives.
- **`formatDateRange` already existed** and does exactly what the week-range label needs, including
  same-month collapsing. A first draft's duplicate helper printed "Aug 1 – 1" for a one-day trip.
- **`ROW_HEIGHT` is 56 and belongs to the calendar only** — agenda flows as a plain list, so there is
  no shared-value conflict. The hour rail uses a compact `calendarHourLabel()` ("8A", "12P").
- **The FAB pre-fills the leading visible day in calendar view and the selected day in agenda view.**

## Write boundaries

`itinerary_item_attendees` was the one updatable table with no column-level UPDATE grant, and its
policy requires only `invited_by <> auth.uid()` — which anyone but the caller satisfies (F-237). It
now fails with **42501**, asserted specifically, because a *policy* denial would satisfy a naive test
while leaving the grant absent.

**A `revoke` breaking the feature is the likelier failure than the hole staying open**, so two
assertions cover it: accepting an invitation still works, and still leaves `invited_by` pointing at
the real inviter.

**A subquery inside a policy is subject to the referenced table's RLS**, so `idea_votes` and
`itinerary_item_attendees` get `security definer` helpers shaped after `is_list_experience_member`.

## Calendar export

Two surfaces over one pure module, `itinerary-ics.ts`.

- **Floating times are the honest encoding.** An item stores a date and two clock times — no timezone
  anywhere — so `DTSTART:20260815T190000` (no `Z`, no `TZID`) renders at that wall-clock time in every
  viewer's zone. Inventing a zone would MOVE events for anyone whose calendar sits elsewhere.
  `DTSTAMP` alone carries `Z`, because the RFC requires UTC there.
- **The module is copied, and a guard enforces the copy.** Deno cannot import into `src/`, so
  `supabase/functions/itinerary-feed/ics.ts` is byte-for-byte identical; `scripts/ics-copy-sync.test.mjs`
  fails on drift **and** pins the module dependency-free — an import would bundle fine for Angular and
  break only at function deploy.
- **Folding is at 75 OCTETS with UTF-8 boundary care.** A character count overflows on the first
  Japanese title.
- **No ATTENDEE lines, deliberately** — iCalendar attendees are `mailto:` addresses, and members'
  emails carry no select grant. The event travels; the roster doesn't.

## The subscription feed

`itinerary_feed_tokens` (128-bit, per user per trip, policyless and client-revoked) exchanged by an
Edge Function deployed `--no-verify-jwt`, because a calendar poller cannot sign in. **The URL is the
entire boundary.** Three rules, all probe-proven:

- **Membership is re-checked on every fetch** — leaving or removal kills the feed; deleting the trip
  cascades the token.
- **Every refusal is an identical 404**, so there is no membership oracle.
- **Attended-only scope**, which is also what keeps other members' private items out.

Rotation IS revocation, offered beside a warning that the link is a key. `delete_my_account` clears
the tokens. Widening the scope goes back through `audit/ACCEPTED.md`.

**The functions domain needs no CORS** — calendar pollers fetch server-side — so a browser page
deliberately cannot read the feed cross-origin. The e2e probe (Node `fetch`, no auth header, the
poller's exact posture) is where content is verified.

**Its fail-first was done for real**: the attended-only filter was deleted, deployed to dev, exactly
the two scope checks went red, then restored and redeployed. Function-boundary suites can mutate the
deployed artifact, and nothing less actually tests it.

## Derived travel rows

The agenda rail and calendar grid render travel plans as **read-only derived rows** that are never
`itinerary_items` rows — so the feed (server-side, reads `itinerary_items`) and the RSVP machinery
cannot see them by construction. The agenda's empty state counts them, so a day with travel and no
events must not read "Nothing planned yet". The calendar's hour rail widens to reach an off-hours
landing.

Known cosmetic limit: two plans at the same minute stack their full-width markers.
