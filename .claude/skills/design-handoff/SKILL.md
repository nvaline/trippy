---
name: design-handoff
description: Building a screen from a Claude-web design handoff in design/ — the workflow that has shipped ten of trippy's screens. Covers checking the handoff's premises against the code before building (every handoff so far has carried at least one stale one), which forks to put to the owner, the house patterns a mock will not know about, the live walk, and what must be recorded as unverified. Use when a design/ handoff or mock is the input, when redesigning a screen or tab, or when a mock and the existing code disagree.
---

# Building from a design handoff

Ten screens have shipped this way. The handoffs live in `design/<area>/` (a README plus mocks) and
are written by Claude on the web, which **cannot see this repo**. That single fact generates most of
the rules below.

Precedents worth reading before starting: the dashboard (6a), experience shell (1d), photo viewer
(1i), itinerary (agenda + calendar), expenses (1f then 3a), shopping (5a/5b/4g), chat (11a/11b),
add-expense (1g). All in `docs/build-log/2026-08.md`, with the current state of each surface in
`docs/areas/`.

## Read the code before trusting a premise

**Every handoff so far has carried at least one stale premise.** Not occasionally — every one. Check
each factual claim before building on it:

- The expenses handoff said the aggregation was "the same math that powers today's settle-up card".
  It was not: settle-up was deliberately share-by-share, so the aggregation was **new derived
  state**.
- The profile handoff said first/last name needed a schema change. They already existed, already
  flowed through `own_profile_names()`, and were already two fields on the old form — the whole task
  was UI. It also claimed a profanity/URL validator existed. None does.
- The shopping handoff referenced "existing swipe/long-press item actions" and expense linking.
  Neither exists anywhere in this codebase.
- The itinerary handoff described a FAB position that both mocks faked with a `position:relative`
  wrapper around a bottom nav that is genuinely in-flow in the real shell.

A premise that turns out to be **true and useful** is worth knowing too: the chat "share an event"
feature needed **zero schema change**, because `chat_messages.itinerary_item_id` already existed
with no FK and no policy constraint, and the sync triggers were already written expecting it.

**Record the stale ones in the build-log entry.** Routing around a premise silently means the next
handoff for that area inherits it.

## Put the real forks to the owner

Use `AskUserQuestion` for decisions the mock cannot settle, and record the answer. Real examples:
aggregate per counterparty vs per share; keep or drop a History view the mock does not show; widen
Shop mode to exactly what the server permits; whether suggestion chips fill the field or add
immediately.

**A mock's silence is not an instruction to delete.** The 3a expenses mock showed no History pill;
History was a day-old owner-picked feature, so it stayed.

## House patterns a mock will not know about

- **Duplicate shell chrome.** Mocks draw their own tab header; the real shell already has one. Skip
  it — precedent set by chat and followed by expenses and shopping.
- **`appModal` contracts.** Sheets follow `modal-dismiss.test.mjs`'s backdrop/relative/dismiss
  pairing. But a permanently visible peek sheet must **not** be one: `ModalDirective` hard-sets
  `role="dialog" aria-modal="true"`, which would tell a screen reader the rest of the page is inert.
- **Dismissal routes through one method.** ✕, backdrop and Escape all call the same close handler —
  a discard guard reachable around is not a guard.
- **Nested `<button>`s are invalid HTML.** A card needing two independent tap targets makes the
  wrapper cover only the text, with the action row as a sibling.
- **44px tap targets** (`h-11 w-11 -m-1` around an `h-9 w-9` disc satisfies both a 36px circle and
  the floor).
- **Explain, never disable silently.** A dead control tells nobody why — withdraw it, or caption it.
  A full car, a counterparty with no payment handle, and an unfillable form all say so in words.
- **Repainted literal classes, not new theme-layer entries** — all four themes then work unchanged.
- **Guards hardcode file paths.** `promised-capabilities` pins where the `accept=` input lives;
  `form-contract` pins exact `<form>` counts per file; `signed-url-ttl` pins an `(error)` binding.
  Check before splitting or moving a component — this is why the photo viewer and itinerary tab were
  rewritten in place rather than split.
- **Every `<img>` site needs its own `(error)` repair binding.** The static guard is satisfied by one
  match per template.

## Keep the store surface still

Prefer component-local state (`moreOpen`, `expandedDays`, `editingHandle`). A new member on a
shared store breaks every suite that hand-stubs it — see the `angular-specs` skill. If the store
must change, add the `store-stubs.ts` factory in the same commit.

Adding a root service to a store is the other trap: `GeocodingService` reaches `SupabaseService`,
and a real Supabase client's timers made a distant suite fail 9/9 with anonymous 5s timeouts.

## Then the live walk

Specs and a mutation run are not the finish line. Walk it on dev in a real browser, and **expect the
walk to find something no spec could**:

- The hero rendered the trip name twice, because the gradient fallback has its own centred label.
- A tombstoned event card kept rendering a live Join button forever, making the delete confirm's
  promise a lie.
- A one-day trip printed "Aug 1 – 1" from a duplicate date helper.

**Record what you could NOT verify**, and why. Standing limits on this surface: a real OS file
dialog is modal and hangs the automation (patch `HTMLInputElement.prototype.click` to record which
input was reached); a synthetic touch cannot drive native scroll-snap; anything **rAF-driven** —
smooth scrolling, animation callbacks — never advances, because the tab renders occluded; and
`visualViewport` keyboard behaviour needs a real on-screen keyboard.

**Leave dev as you found it.** Delete probe trips and reset any handles you changed, and verify the
cleanup by re-read.

## Finish by writing it down

Four steps, in this order — CLAUDE.md's "Where the history lives" is the canonical copy:

1. append the entry to `docs/build-log/YYYY-MM.md`, then `npm run build-log:index`;
2. rewrite the affected `docs/areas/<area>.md` **in place**;
3. `npm run state`, regenerating `docs/STATE.md`;
4. touch CLAUDE.md **only** for a genuinely new cross-cutting invariant.

Steps 1 and 3 are the ones most often skipped, and only step 1 is guarded.
