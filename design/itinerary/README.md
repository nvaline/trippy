# Handoff: Itinerary tab redesign — agenda + calendar toggle (option 7a/7b)

## Overview
A redesign of trippy's **itinerary tab** inside the experience detail screen. The current member-filter-dots + hour-rail day grid becomes a two-view tab: a default **agenda list** (time rail, event cards with attendee stacks and inline RSVP) and a traditional **trip-week calendar grid**, switched by a small static toggle at the left of the date row. Adding events moves to a floating action button.

**The bottom navigation bar is part of this screen.** Per the experience-shell redesign (see the 1d handoff), every experience tab renders the shared bottom tab bar — Chat / Timeline / Itinerary / Expenses / More. On this screen the **Itinerary** item is active. If the shared bar already exists when this work starts, mount it; if not, build it per the spec in section 6 below (identical to the 1d spec) at the experience-shell level, not inside the itinerary tab.

## About the Design Files
Two static mocks are included — `itinerary-7a-agenda-reference.html` (agenda state) and `itinerary-7b-calendar-reference.html` (calendar state). They are **design references created in HTML**, not production code. The task is to recreate this design in the trippy codebase's existing environment (Angular + Tailwind), reusing its established patterns, data, and theme system. Everything the current tab already does — invitations/notifications, RSVP flows, private events, permissions, error states — must survive.

## Fidelity
**High-fidelity.** The mocks render the app's "trippy" theme. Match layout, sizing, spacing, and hierarchy exactly as described. Critical rule: wherever this document says "primary accent," use the app's standard primary accent (today's indigo) — **never hardcode the gradient colors visible in the mocks**; the trippy theme repaints accents at the stylesheet level and the other three themes must keep working. Member/owner identity colors come from the existing per-user color assignment and are never repainted by themes.

---

## The screen, top to bottom

### 1. Tab header
A slim bar at the top of the tab area (below the experience's compact cover banner if this tab shares the 1d shell; otherwise standalone):
- Left: back chevron (muted), returning to the previous screen.
- Middle: "Itinerary" — ~15px, bold, near-white, taking the remaining width.
- Right: the experience name — ~12px, muted.

### 2. Control row — the toggle and the date row
One horizontal row under the header, ~12px vertical padding, left-padded 20px. It has two zones:

**View toggle (static, pinned left).**
- A small segmented control in a pill container on the raised surface tone (~3px inner padding): two icon-only segments, each ~38px wide × ~34px tall, fully rounded.
  - Segment 1: a "list/agenda" icon (three horizontal lines).
  - Segment 2: a calendar icon.
- The active segment fills with the primary accent (white icon); the inactive segment is transparent with a muted icon.
- The toggle **never scrolls** — it is pinned at the left edge of the row while the date chips scroll past beside it.
- Tapping switches the view below instantly (agenda ↔ calendar). Persist the choice per user (remember the last-used view when returning to the tab).
- Accessible labels: "Agenda view" / "Calendar view", with proper selected state.

**Date row (to the right of the toggle) — differs per view:**

*Agenda state (7a):* a horizontally scrollable row of day chips, one per trip day:
- Each chip: "«Weekday» «day-of-month»" (e.g. "Fri 14"), ~13px semibold, pill-shaped, ~8px vertical / 16px horizontal padding.
- Selected day: solid primary accent fill, white text. Unselected: transparent, muted text, neutral border.
- **When the trip has more days than fit on screen, the row scrolls horizontally** — chips slide under/past while the toggle stays static. A partially clipped chip at the right edge signals scrollability. Native swipe momentum; no arrows. The selected chip auto-scrolls into view when the tab opens (default selection: today when the trip is in progress, otherwise the first trip day).
- Tapping a chip switches the agenda list below to that day.

*Calendar state (7b):* the chips are replaced by a week-range control:
- The visible range as text — "Aug 14 – 20" — ~13px semibold, near-white, next to the toggle.
- Right-aligned: previous/next chevrons (muted; the inactive direction dimmed) stepping the visible window when the trip spans more days than the grid shows.

### 3. Agenda view (default) — the day's events as a list
The scrollable body for the selected day. Each event renders as a row with three parts, ~14px gaps:

- **Time column** (fixed ~52px, right-aligned): start time — ~12px semibold muted, with AM/PM beneath at ~10px.
- **Owner rail**: a 3px-wide vertical rounded bar in the event owner's identity color, spanning the card's height.
- **Event card** (flexible width): card surface, subtle border, ~14px radius, ~12px padding:
  - Title — ~14px semibold, near-white. Private events prefix a small lock icon (see below).
  - Meta line — ~12px muted: "«start» – «end» · «owner» hosting".
  - Third row, depends on the user's relationship to the event:
    - **Attending:** left, an overlapping stack of attendee avatars (22px identity-color initials circles, max 3 + "+N"); right, "You're going" in small semibold success-green.
    - **Invited, not yet responded:** two equal pill buttons — **Accept invite** (solid primary accent, white text) and **Decline** (transparent, red-tinted border, red text). Same RSVP handlers as today, optimistic, disabled while in flight.
    - **Private event (only the user):** the card renders slightly dimmed (~75% opacity), no third row; meta reads "… · Private — only you".
- Events sort by start time. An empty day shows the existing empty-day message centered.
- Pending itinerary notifications (e.g. "Jake invited you to 'Sunrise hike'") keep rendering above the list exactly as today.
- Tapping a card (outside its buttons) opens the existing event detail modal (edit, attendees, delete — unchanged).

### 4. Calendar view — traditional trip-week grid
The scrollable body in calendar state — the familiar hour-rail grid, scoped to the trip:

- A bordered, rounded (~12px) container on the card surface holding:
  - A narrow left rail (~36px) of hour labels ("8A", "9A" … compact form), one per 56px row, aligned with faint horizontal rules.
  - **Three day columns visible at a time**, separated by hairline borders, each with a header cell: weekday abbreviation over the day number, centered.
  - **Horizontal swipe on the grid pages to further days** when the trip is longer; the week-range text and chevrons in the control row track the visible window.
- Events render as absolutely positioned blocks in their day column, sized to their duration: owner identity color fill, white text, ~6px radius, 2-3px column insets; title (~11px semibold, truncated) over a compact time range (~10px). Private events prefix the lock glyph. Overlapping events split the column width side by side (existing overlap logic).
- Tapping an event block opens the same event detail modal.
- A short muted hint line may render under the grid ("tap an event for details & RSVP") — optional, drop it if it feels noisy in production.
- The grid's vertical scroll covers the trip's active hours; auto-scroll so the earliest event of the visible days is in view on entry.

### 5. Floating action button — new event
- 56px, ~18px corner radius, primary accent fill, white plus icon, soft glow; pinned bottom-right, 20px from the edge, ~16px above the bottom nav bar. Present in **both** views.
- Labeled "Add event"; opens the existing create-event flow (pre-filled with the selected day in agenda view, or the first visible day in calendar view).
- Replaces whatever inline "add" affordances the current grid header carries (the per-day plus buttons); those are removed.
- Scroll areas need enough bottom padding (~96px) to clear FAB + nav bar.

### 6. Bottom navigation bar (shared experience chrome)
The shared five-item bar from the experience-shell redesign, fixed at the bottom, card surface, hairline top border, safe-area aware:

- **Chat · Timeline · Itinerary · Expenses · More** — equal widths, each a ~20px icon over a ~10px label, tap targets ≥44px.
- **Itinerary is active on this screen:** primary accent icon and bold label, with a short accent-colored underline bar (~16×3px, rounded) beneath — under the trippy theme this renders as a small gradient bar automatically.
- Inactive items muted. Expenses carries its small semantic-red attention dot when the user has an outstanding balance; Chat likewise for unread messages if that signal exists. These dots stay red in every theme.
- Build/mount this at the experience-shell level (one component shared by all tabs), not inside the itinerary tab. Tapping items switches tabs exactly as the old top pill strip did.
- The old top pill-tab strip and the old member-filter dot row are **removed** from this tab. (Member filtering, if it must survive, can move into an overflow filter later — out of scope here.)

---

## Motion & feel
- Toggle switch: instant view swap; a quick crossfade (~150ms) is acceptable, nothing more.
- Date chips and the calendar grid use native horizontal scroll/swipe with momentum; chips snap loosely, the grid pages day-by-day.
- Buttons and cards use quick color transitions on press. No new looping animations; respect the app's reduced-motion gating.

## Data & state summary
- All event data exists: events with title, start/end, owner, attendees, RSVP state, private flag; itinerary notifications; the trip's date range.
- New derived/UI state: active view (agenda/calendar — persisted per user), selected agenda day, visible calendar window (first visible day index).
- RSVP, create, edit, delete flows are unchanged — only their entry points and layout moved.

## Assets
- No new assets. Icons, avatars, and identity colors are existing app resources.

## Files
- `itinerary-7a-agenda-reference.html` — agenda state mock (toggle left, sliding date chips, event list).
- `itinerary-7b-calendar-reference.html` — calendar state mock (toggle flipped, week range, hour grid).
- Both bake in the trippy theme's rendered appearance for preview only.
