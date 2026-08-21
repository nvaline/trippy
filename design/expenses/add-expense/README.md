# Handoff: Add-expense flow redesign — split sheet (option 1g)

## Overview
A redesign of trippy's **add-expense flow** on the expenses tab. The current full-form modal becomes a bottom sheet built around the money: a receipt-scan shortcut at the top, a huge amount readout, a segmented split-method control (Evenly / By amount / By %), a member list with live per-person share previews and glowing selection states, an always-visible validation line, and one summarizing commit button ("Add expense · $312.00").

**Relationship to the bottom navigation bar:** the sheet opens from the expenses tab's floating "Add expense" button (see the 1f handoff) and **overlays the tab as a modal** — the shared bottom tab bar (Chat / Timeline / Itinerary / Expenses / More) sits beneath the dim scrim while the sheet is open and returns when it closes. The sheet itself owns the bottom edge (safe-area aware); no nav items are reachable mid-flow.

## About the Design Files
`add-expense-1g-reference.html` in this bundle is a **design reference created in HTML** — a static mock showing the intended look and behavior, not production code to copy. Recreate this design in the trippy codebase's existing environment (Angular + Tailwind), reusing its patterns, data flows, and theme system. Everything the current add-expense flow does — receipt scanning with AI prefill, split math and validation, member selection, date entry, optimistic creation, error states — must survive.

## Fidelity
**High-fidelity.** The mock renders the app's "trippy" theme. Match layout, sizing, spacing, and hierarchy as described. Critical rule: wherever this document says "primary accent," use the app's standard primary accent (today's indigo) — **never hardcode the gradient colors visible in the mock**; the trippy theme repaints accents at the stylesheet level and the other three themes must keep working. Success-green (valid splits) and the rose used for errors are semantic and never themed. Member identity colors come from the existing per-user assignment.

---

## The sheet, top to bottom

### 1. Sheet chrome
- A bottom sheet with a rounded top (~24px), on the card surface, with a soft upward shadow, over a dim scrim (~55% black) covering the expenses tab and its nav bar.
- A small centered drag handle; drag-down or the ✕ closes the sheet (with a discard confirmation if the form is dirty).
- Title row: "Add expense" (accent-styled, ~18px bold) left, close ✕ right.
- The sheet is tall (up to ~94% of the screen) and its content scrolls internally when the member list is long; the commit button stays at the bottom of the sheet content.

### 2. Receipt scan shortcut
- Directly under the title: a full-width dashed-border row (~12px radius, ~10px padding), centered contents — a small camera icon and "Scan a receipt" in accent-styled semibold text.
- Tapping opens the existing receipt-scan flow; a successful scan **prefills** the amount, title, and date below (the existing AI-prefill states — scanning spinner, success fill, failure fallback — keep their current behavior, rendered inline in this row: e.g. the row shows "Reading receipt…" while processing and restores on failure with the existing error message).

### 3. The amount — the headline
- A centered block: the amount at ~44px extra-bold ("$312" with the cents rendered muted — "$312.00" reading as one number with de-emphasized decimals). Tapping it focuses amount entry (numeric keyboard); while empty it shows a muted "$0.00" placeholder.
- Beneath, one muted ~13px line combining the two smaller inputs: "«Title» · «Date»" (e.g. "Dinner at the lodge · Sat, Aug 15"). Tapping the title part edits the description (text field inline or a focused row); tapping the date part opens the existing date picker, defaulting to today (clamped to sensible trip-adjacent dates as today's form does). While unset, the line reads "Add a description · Today" in placeholder styling.

### 4. Split method — segmented control
- A three-segment pill control on the raised surface tone (~4px inner padding): **Evenly / By amount / By %**.
- Active segment: solid primary accent fill, white ~13px semibold text; inactive: transparent, muted.
- Switching methods re-derives the member rows below: Evenly recomputes equal shares; By amount keeps entered values and shows remainders; By % works in percentages with the same validation. (Same three modes the current form supports; keep its rounding rules — remainder pennies to the payer or first member, whatever exists today.)

### 5. Split between — the member list
- Section label: "SPLIT BETWEEN · «X» of «Y»" in the small-caps style (small, bold, letter-spaced, muted), where X is included members of Y total.
- One row per trip member (~4px apart, ~12px radius, ~9×12px padding):
  - **Included member:** a highlighted row — accent-tinted fill with an accent border and a soft accent glow; contents: their 28px identity-color initials avatar, their name (~14px, medium, near-white; "You" for the current user), and the **live share preview** right-aligned (~14px bold) — "$78.00" — recomputing on every amount/method/membership change. In By-amount and By-% modes the share value is editable in place (tapping it focuses a small numeric field in the row).
  - **Excluded member:** a quiet row — transparent with a neutral border at ~55% opacity; avatar, name muted, and "not included" (~12px muted) where the share would be.
  - Tapping anywhere on a row toggles inclusion (minimum one member; the payer may be excluded from the split if today's rules allow it — preserve existing semantics).
- **Who paid:** preserve the existing payer selector — a compact row above or below the member list ("Paid by You ▾") opening a member picker; defaults to the current user. (The mock omits it for brevity; it is required.)

### 6. Validation line
- A single centered ~12px line between the list and the button, always present, semantically colored:
  - Valid: "Shares add up to the full amount." in success-green.
  - Invalid (By amount / By %): "«$Δ» left to assign" / "Shares exceed the total by «$Δ»" in rose — and the commit button disables while invalid.
  - Evenly mode is always valid once amount > 0 and ≥1 member is included.

### 7. Commit button
- Full-width solid accent pill (~14px padding, ~15px bold white text) that **summarizes the action**: "Add expense · $312.00" — the amount updating live. Disabled (dimmed) until amount > 0, ≥1 member included, and shares valid.
- Tapping creates the expense optimistically, closes the sheet, and lands the new expense at the top of the expenses list (existing failure/retry treatment applies).

---

## Motion & feel
- Sheet: standard bottom-sheet slide; keyboard pushes it up when a field focuses.
- Row toggle: instant fill/glow swap; share values may count to their new value briefly (<200ms) or just swap — no looping animation. Respect the app's reduced-motion gating.
- Segment switch: instant, with the same quick color transition the app's segmented controls use.

## Data & state summary
- All data exists: the member roster, split math for the three modes, receipt-scan prefill, payer selection, date handling.
- New derived/UI state: per-member inclusion set, live per-person shares, validation delta, dirty flag (for discard confirmation), scan-in-progress state inline in the shortcut row.
- Creation, scanning, rounding, and validation rules are unchanged — the layout and entry points moved; nothing about the math may drift.

## Assets
- No new assets. Icons, avatars, and identity colors are existing app resources.

## Files
- `add-expense-1g-reference.html` — standalone static mock of the open sheet (Evenly mode, 4 of 6 members, valid state). It bakes in the trippy theme's rendered appearance for preview only.
