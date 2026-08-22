# Handoff: Flight sharing — new feature (options 12a/12b/12c)

## Overview
A **new feature** for trippy experiences: members can share their travel plans (flights, or driving) with the group. Three connected pieces:

1. **"Getting there" board (12a)** — a screen showing everyone's arrivals and departures for the trip: the user's own flight pinned with live status, a landing-order list of everyone else, ride/seat matching for drivers, and a nudge for members who haven't shared.
2. **Add-flight sheet (12b)** — a bottom sheet: flight number + date in, auto-filled flight details to confirm, a share-with-group toggle, one summarizing commit button.
3. **Surfacing (12c)** — a shared flight appears as a rich card in chat (with "I'm on this flight too" / "Add mine" actions) and as an event on the itinerary's travel day.

**Data-model note (new feature):** this introduces a `travelPlan` entity per member per experience: `{kind: flight | driving, flightNumber?, airline?, originAirport?, destAirport?, departLocal?, arriveLocal?, date, status?, seatsOffered?, shared: bool}`. Flight lookup/status needs a flight-data source — if no API is available at build time, ship manual entry only (the lookup card degrades to editable fields) and treat status chips as optional; the design works without live status.

**The bottom navigation bar is part of these screens.** Per the experience-shell redesign (see the 1d handoff), every experience tab renders the shared bottom tab bar — Chat / Timeline / Itinerary / Expenses / More. "Getting there" lives under **More** (More renders active on 12a). The add sheet (12b) overlays whichever screen launched it, nav bar beneath the scrim. Mount the shared bar if it exists; otherwise build it per the 1d spec at the experience-shell level.

## About the Design Files
Three static mocks are included — `flights-12a-board-reference.html`, `flights-12b-add-sheet-reference.html`, `flights-12c-surfacing-reference.html`. They are **design references created in HTML**, not production code. Recreate this design in the trippy codebase's existing environment (Angular + Tailwind), reusing its patterns, data flows, and theme system.

## Fidelity
**High-fidelity.** The mocks render the app's "trippy" theme. Match layout, sizing, spacing, and hierarchy as described. Critical rule: wherever this document says "primary accent," use the app's standard primary accent (today's indigo) — **never hardcode the gradient colors visible in the mocks**; the trippy theme repaints accents at the stylesheet level and the other three themes must keep working. Status colors are **semantic and never themed**: on-time green (the app's success emerald), delay amber, cancellation rose. Member identity colors come from the existing per-user assignment.

---

## Part 1 — "Getting there" board (12a)

### Header + day tabs
- Slim header: back chevron (muted) · "Getting there" (~15px bold) · the experience name (~12px muted).
- Under it, a row of pill chips switching direction+day: "Arriving · Fri 14" / "Leaving · Mon 17" (one chip per trip boundary day; multi-leg trips get one chip per travel day). Selected chip: solid primary accent, white text; others neutral-bordered muted. Horizontally scrollable if they overflow.

### Your flight (pinned card)
Shown when the current user has a shared plan for the selected day; otherwise a dashed "Add your flight" placeholder card pointing at the FAB.
- A card with an accent border and a soft accent glow (the "yours" treatment): a header row — your 28px avatar, "Your flight" (~13px semibold), and a right-aligned **status chip** (~11px bold on a tinted pill): "On time" in success-green tint / "Delayed 20m" amber / "Cancelled" rose. Omit the chip when no live status exists.
- The route row: origin airport code (~20px extra-bold) over its local time (~11px muted) — a thin rule, a small plane glyph, a thin rule — destination code over arrival time.
- A centered caption (~11px muted): "«Airline flight number» · «Airline» · lands in «N» days" (countdown phrasing reuses the calendar's countdown logic).
- Tapping the card opens an edit/detail view (same fields as the add sheet, plus Remove/Unshare).

### Landing order list
- Section label: "LANDING ORDER · «day»" in the small-caps style. Rows sorted by arrival time, one per member with a shared plan:
  - Their 32px identity-color avatar; "«Name» · «arrival time»" (~13px semibold) over "«flight» from «origin» · «status»" (~11px muted, status in its semantic color).
  - Right-aligned, a **relative-to-you** note in accent text: "34 min before you" / "lands with you" / "2h after you" — the board's point is coordination. (Omit when the user has no flight.)
- **Driving members:** same row at ~75% opacity — "«Name» · driving up" over "Arrives ~«time» · «N» seats free from «place»" — with a **Grab a seat** accent pill when they've offered seats. Tapping it claims a seat (a simple counter mutation) and notifies the driver; claimed → the button becomes a quiet "You're riding with «Name» ✓". Seat offering itself is a `kind: driving` plan with `seatsOffered`, created through the add sheet's manual path (a "Driving instead?" link — implementer may keep this minimal: kind toggle at the top of the sheet).
- **Not shared yet:** one dashed-border row listing members without plans — "«Names» haven't shared travel plans yet" (~12px muted) with a **Nudge** accent text action that sends them the existing notification-style prompt (reuse the notification system; one nudge per member per day, then the action disables).
- "Leaving" tab mirrors all of this with departures sorted by takeoff time ("takeoff order").

### FAB + bottom bar
- FAB: 56px, ~18px radius, accent fill, white plus, bottom-right above the bar. Label "Add your flight"; opens the add sheet. Hidden if the user already shared a plan for every travel day (edit via their pinned card instead).
- Bottom bar: shared five-item bar, **More active** (accent icon/label + underline); Expenses keeps its semantic-red dot rule. Entry points to this screen: the More menu, plus contextual links (12c's chat card, the itinerary flight event).

---

## Part 2 — Add-flight sheet (12b)

A bottom sheet (rounded 24px top, drag handle, dim scrim; keyboard up, flight-number field focused):
- Title "Add your flight" (accent-styled) + close ✕.
- **Inputs row:** Flight number (focused, accent ring; accepts "UA 1482" loosely — uppercase, optional space) beside Date (opens the date picker, defaulting to the trip's first day; clamp to trip-adjacent dates).
- **Lookup card:** once number+date resolve, an inset card auto-fills: origin code (~18px extra-bold) over city (~10px muted) over local time (~12px semibold) — rule/plane/rule — destination likewise; caption "«Airline» · «duration» nonstop · found automatically — check it's yours". While resolving: a quiet "Looking up UA 1482…" state; on failure or no API: the card becomes editable fields (origin, destination, times) under a "Enter details manually" heading.
- Under the card, an accent text link: "Not this one? Enter details manually" — swaps to the editable card.
- **Share toggle:** an inset row — "Share with the group" (~13px semibold) over "Everyone on this trip sees your flight and landing time" (~11px muted) — with a standard switch, **on by default** (accent fill when on). Off = the plan is saved privately (visible only to the user on their itinerary) and no chat card posts.
- **Commit button:** full-width accent pill summarizing — "Add flight · UA 1482"; disabled until a valid flight (looked-up or manual) exists. Quiet "Cancel" beneath.
- On commit: save the plan; if shared, post the chat card (Part 3) and add the itinerary event; close the sheet and land on the board with the new pinned card.

---

## Part 3 — Surfacing (12c)

### Chat card
Posted automatically when a member shares a flight (and shareable manually later from the flight detail):
- A centered card (~88% width, surface fill, accent-tinted border, ~14px radius): a header row — the sharer's 24px avatar, "«Name» shared a flight" (~12px, name semibold), a small plane glyph right — then the compact route row (codes ~17px extra-bold, times beneath, "«flight» · «day»" between the rules).
- Two equal action pills: **I'm on this flight too** (solid accent — one tap copies the flight as the tapper's own plan, share on) and **Add mine** (neutral border — opens the add sheet). Members who already shared see a single quiet "See who's landing when" text action opening the board instead.
- Tapping the card elsewhere opens the Getting-there board.

### System line + itinerary event
- A system pill in chat records the itinerary hookup: "«Name»'s flight was added to the itinerary · «day»".
- On the itinerary's travel day, the flight renders as an agenda event at its arrival time: owner-colored rail, title "«Name» lands · «airport»" with a small plane glyph, meta "«flight» from «origin» · «status»" (status in its semantic color). Departure days get "«Name» takes off · «airport»" at the departure time. These are read-only events (no RSVP row); tapping opens the board. They appear in the calendar-grid view as normal owner-colored blocks.

---

## Motion & feel
- Buttons and rows: quick color transitions on press. Status chips update in place without animation. Sheet: standard bottom-sheet slide. Nothing loops; respect the app's reduced-motion gating.

## Data & state summary
- **New:** the `travelPlan` entity (above), seat claims, nudge tracking, the flight-lookup integration (optional — manual entry is the floor), chat-card and itinerary-event generation on share.
- Derived: landing/takeoff order per day, relative-to-you deltas, unshared-member set.
- Reused: notifications (nudges), chat system messages, itinerary event rendering, countdown wording, member roster and identity colors.

## Assets
- No new assets. The plane glyph is a standard icon (Lucide `plane` at the app's stroke weight); avatars and colors are existing resources.

## Files
- `flights-12a-board-reference.html` — the Getting-there board (Arriving tab, bottom bar with More active).
- `flights-12b-add-sheet-reference.html` — the add-flight sheet (lookup success state).
- `flights-12c-surfacing-reference.html` — the chat card, system line, and itinerary event.
- All bake in the trippy theme's rendered appearance for preview only.
