# Travel plans ("Getting there")

The travel board under More: who arrives when, shared or private, plus seat claims and nudges.
Design 12a, shipped as three stacked PRs.

Full story: `docs/build-log/2026-08.md` — `"Getting there" exists`, "Getting there surfaces (PR B)",
"Getting there completes (PR C)".

## One migration for the whole feature

`20260821214559_travel_plans` shipped the entire schema at once — including the seat-claim and nudge
RPCs and `chat_messages.travel_plan_id` that PRs B and C only later consumed — **deliberately, so the
migration-before-client ordering cost is paid once** rather than three times.

## The privacy clause is the select policy

`is_experience_member(...) and (shared or user_id = auth.uid())`. That clause *is* the feature; a
client-side filter would be a courtesy.

**Its fail-first ran against the live artifact**, not a file: psql dropped and recreated the dev
policy without the clause, the probe failed exactly its "feature-defining clause" check, and the
policy was restored verbatim. A file-level mutation cannot prove a policy — only the database it
actually runs in can.

The share trigger honours the toggle in both halves: a private plan writes no system chat line and is
invisible to other members, and flipping share **on** later posts the line and reveals the plan. Test
the unshare→share branch, not just INSERT.

## Schema decisions worth not re-litigating

- **`direction` is an explicit column, never inferred from dates.** A same-day round trip and a
  multi-leg arrival both break any inference.
- **`unique (experience_id, user_id, direction, travel_date)`** — one plan per member per direction
  per day. A connection itinerary is entered as its final leg, which the sheet's copy says.
- **Times are airport-local wall clock**, matching the itinerary's floating-time philosophy. Arrival
  ordering is therefore sound (everyone lands where the group is); departure ordering is approximate
  across origin timezones. The module header says so and the board never claims otherwise.
- **No realtime binding, deliberately.** `travel_plans` is not in the publication, and adding a
  binding for an unpublished table would silence chat's entire channel. Freshness rides the shell's
  NavigationEnd refresh plus `onVisibilityChange` — proven live: another member's REST-inserted
  flight appeared on a tab switch with no reload.

## All three writes are RPCs

"Not the driver", "seats remaining" and the nudge dedupe are **cross-row rules, inexpressible as
policies** — and the RPC is also what writes the notification (the driver on a claim, the recipient
on a nudge).

- **The nudge dedupe is per RECIPIENT per TRAVEL DAY, by anyone.** A *different* actor's second nudge
  is refused too, because the point is that the recipient hears it once, not that everyone gets a
  turn. Mirrored client-side so the button settles to a visible "Nudged ✓" rather than collecting a
  refusal; a racing device still gets the server's own wording verbatim.
- **Claims ride the plans select as an embed** (`travel_seat_claims (id, user_id)` — one FK, so no
  constraint-name disambiguation needed). Nudges load beside them, and **a failed nudges read
  deliberately does not fail the board** — the button just cannot prove "already nudged" and stays
  offered, with the server's dedupe as the backstop.

## The board

- **`travel-board.ts` is pure and TestBed-free** — `LANDS_WITH_YOU_MINUTES = 10` and every
  ordering and wording rule live there. That is where to argue.
- **A full car is information, not a disabled button.** The row renders exactly one of three states:
  riding along (with Release seat), open (with "N left"), or the full-car text naming the riders.
  There is nothing a viewer can do about a full car, so a dead control would explain nothing.
- **The FAB withdraws only when every travel day already has the viewer's plan**, and returns the
  moment one is removed.
- **The sheet's direction is fixed at OPEN time**, not read from the chip at submit. A background
  refresh can reshape the chip list mid-edit, and a sheet opened from a chat card can target a chip
  that does not exist yet. A spec for this must preset a **mid-trip** day — on a boundary day the
  chip always resolves and the mutation is invisible.
- **A blocked member's plan stays visible on every surface**, pinned by spec. Who arrives when is
  coordination data the group depends on — the same reasoning that keeps a blocked member's expense
  splits visible.

## Probe hygiene

The suite stages a **throwaway trip, never the seeded one**: the share trigger posts author-less
system chat lines, and `delete_chat_message` refuses null authors by design, so probe artifacts on a
shared trip would be permanent. Everything dies with the trip's own cascade, verified by re-read.
