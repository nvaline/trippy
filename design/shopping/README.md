# Handoff: Shopping tab redesign — calm lists, smart add, shop mode (options 5a/5b/4g)

## Overview
A redesign of trippy's **shopping tab** inside the experience detail screen, in three connected parts:

1. **Lists view (5a)** — the collapsible lists lose their per-row clutter: the assignee dropdown becomes a tappable avatar, quantity folds into the item name, per-list progress becomes a slim bar in the list header, and adding becomes a single "Add an item" row.
2. **Smart add sheet (5b)** — the add flow becomes a bottom sheet: item field with suggestion chips, a quantity stepper, assign-as-you-add member chips, and one summarizing commit button.
3. **Shop mode (4g)** — the "Shop" side of the existing Lists/Shop toggle becomes a store-aisle checklist: a progress ring, huge tap targets, quantity leading each line, checked items sinking to the bottom.

**The bottom navigation bar is part of this screen.** Per the experience-shell redesign (see the 1d handoff), every experience tab renders the shared bottom tab bar — Chat / Timeline / Itinerary / Expenses / More. Shopping is not one of the five items: it lives under **More**, so on this screen the More item renders active (accent icon/label + underline). Mount the shared bar if it exists; otherwise build it per the 1d spec at the experience-shell level (summarized in section 5).

## About the Design Files
Three static mocks are included — `shopping-5a-lists-reference.html` (lists view), `shopping-5b-add-sheet-reference.html` (add sheet open), `shopping-4g-shop-mode-reference.html` (shop mode). They are **design references created in HTML**, not production code. Recreate this design in the trippy codebase's existing environment (Angular + Tailwind), reusing its patterns, data flows, and theme system. Everything the current tab does — list creation/collapse, item check/uncheck, quantity parsing, assignment, suggestion chips, expense linking, error states — must survive.

## Fidelity
**High-fidelity.** The mocks render the app's "trippy" theme. Match layout, sizing, spacing, and hierarchy as described. Critical rule: wherever this document says "primary accent," use the app's standard primary accent (today's indigo) — **never hardcode the gradient colors visible in the mocks**; the trippy theme repaints accents at the stylesheet level and the other three themes must keep working. Success-green is semantic and never themed. Member identity colors come from the existing per-user assignment.

---

## Part 1 — Lists view (5a)

### Header row
- Back chevron (muted) · "Shopping" (~15px bold, taking remaining width) · the **Lists / Shop toggle** right-aligned: a pill container on the raised surface tone (~3px inner padding) with two segments — "Lists" and "Shop («N»)" where N is the user's unchecked-item count. Active segment: solid primary accent fill, white text; inactive: transparent, muted. (Same semantics as today's toggle; N because "how much is left for me" is the number that matters.)

### List cards
One card per list (surface fill, subtle border, ~18px radius, ~16px apart):

- **List header** (~18px padding): the list name (~16px bold) with, right-aligned on the baseline, a quiet count — "4 of 7" (~12px muted), or "All done" in semantic green when complete. Below, a slim (~5px) rounded **progress bar**: accent-filled portion = checked/total (a completed list's bar fills in the muted success tone). Tapping the header collapses/expands the list (existing behavior); a completed list may rest collapsed by default.
- **Item rows** (inside the expanded card, hairline-separated, ~11px vertical padding):
  - A 24px rounded-square checkbox (~7px radius): unchecked = 2px neutral border; checked = primary accent fill with a white check.
  - The item name (~15px), with the **quantity folded in as a muted suffix** — "Coffee beans · 2 lb", "Eggs · 12". No separate qty badge. Checked items render muted with a strikethrough.
  - Right-aligned, the **assignee avatar** (28px): the assigned member's identity-color initials circle. Unassigned items show a dashed-border circle with a small plus. **Tapping the avatar opens a small member picker** (popover or mini-sheet listing members + "Anyone") to reassign — this replaces the old "You ▾ / Unassigned ▾" dropdowns. Checked items' avatars dim.
  - Existing swipe/long-press item actions (delete, edit) unchanged.
- **Add row:** the card's last row — a plus icon and "Add an item" in accent text. Tapping opens the add sheet (Part 2) scoped to that list. This replaces the old inline input + Add button + suggestion chips inside every list.
- **New list:** creating a list moves to the floating action button (below); the old always-visible "New list" input row is removed.

### Floating action button
- 56px, ~18px corner radius, primary accent fill, white plus icon, soft glow; bottom-right, 20px from the edge, ~16px above the bottom nav bar.
- Labeled "New list"; opens the existing create-list flow (a simple name prompt/sheet).
- Scroll area bottom padding ~96px to clear FAB + bar.

---

## Part 2 — Smart add sheet (5b)

Opened from a list's "Add an item" row. A bottom sheet (rounded 24px top, drag handle, dim scrim; keyboard up on open, field focused):

- Title: "Add to «List name»" (accent-styled, ~18px bold) with a close ✕.
- **Item field** — bordered input (~14px radius) with the app's focus treatment; autocomplete ghost-completes as the user types (muted completion tail, as in the mock's "egg|s").
- **Suggestion chips** directly under the field — the existing suggestion system (recent/common items): accent-outlined "+ «item»" chips to add-as-typed variants; already-present items render as muted "✓ «item»" chips (disabled). Tapping a chip fills the field.
- **Quantity** — labeled section: a stepper (40px round − / + buttons, the value large and bold between them) plus a unit selector chip ("count ▾" — count, lb, oz, etc., matching whatever units the current qty parser accepts). Quantity is optional; default 1/none.
- **Who's buying it** — labeled section: a row of member chips (avatar + name in a pill). Selected chip: accent border + tinted fill; others neutral. Include an "Anyone" chip (dashed avatar) as the unassigned default.
- **Commit button** — full-width solid accent pill that **summarizes the action**: "Add 12 eggs · you're buying" (name + qty + assignee folded into the label, updating live). Tapping adds the item optimistically, clears the field, and keeps the sheet open for rapid entry (a running "Added ✓" flash is enough feedback); the sheet closes on drag-down, ✕, or keyboard dismiss with an empty field.

---

## Part 3 — Shop mode (4g)

The "Shop" segment of the toggle — the in-store view, filtered to items assigned to the current user (plus "Anyone" items):

### Header
Same slim bar: back chevron · "Shop mode" (~15px bold) · a "Lists" pill returning to the lists view.

### Progress block
- A 64px **progress ring** (3.5px stroke: neutral track, accent arc) with "4/7" centered (~13px bold), beside a two-line block: "«N» items left" (~17px bold) over "Assigned to you across «M» lists" (~13px muted).

### The checklist
One large row-card per item (~8px apart, surface fill, subtle border, ~16px radius, ~16px padding — the whole card is the tap target, comfortably >44px):
- A 28px rounded-square checkbox (~8px radius), same states as the lists view.
- The line: **quantity leads in bold** — "**2 lb** Coffee beans", "**12** Eggs" (~17px) — with the source list's name as a ~12px muted second line ("Groceries"). Quantity-less items just show the name.
- Tapping anywhere on the card toggles the check, optimistically. **Checked items sink to the bottom** of the list, dimmed (~55% opacity) with strikethrough — they stay visible for un-checking mistakes.
- When everything is checked: a centered "All done 🎉"-style completion state (match existing copy tone) with a quiet "Back to lists" action.
- Empty shop list (nothing assigned to the user): a quiet empty state — "Nothing on your list · items assigned to you show up here."

Shop mode has no FAB (you don't author in the aisle); the bottom nav bar remains.

---

## Motion & feel
- Checking an item: instant check fill; in shop mode the row's sink-to-bottom may animate with a brief reorder transition — keep it under ~250ms, nothing looping. Respect the app's reduced-motion gating (instant reorder).
- Progress bar/ring animate width/arc briefly on change.
- Sheet: standard bottom-sheet slide with the keyboard.

## Data & state summary
- All data exists: lists with items (name, quantity, unit, assignee, checked, checker), member roster, suggestion source, the user's unchecked count.
- New derived/UI state: per-list progress (checked/total), shop-mode filtered + sorted list (unchecked first), add-sheet state (field, qty, unit, assignee), member-picker popover state.
- Check/uncheck, assignment, quantity parsing, suggestions, list create/delete, expense linking: unchanged flows — entry points and layout moved only.

## Section 5 — Bottom navigation bar (shared experience chrome)
The shared five-item bar — Chat / Timeline / Itinerary / Expenses / More — fixed at the bottom, card surface, hairline top border, safe-area aware:
- Shopping lives under **More**, so **More renders active** on this tab: primary accent icon, bold label, short accent underline bar (~16×3px, rounded). Tapping More opens the small sheet/menu listing the remaining tabs (Ideas, Shopping — Shopping marked current).
- Inactive items muted; Expenses keeps its semantic-red dot when the user has an outstanding balance; tap targets ≥44px; built at the experience-shell level. The old top pill-tab strip is removed from this tab.

## Assets
- No new assets. Icons, avatars, and identity colors are existing app resources.

## Files
- `shopping-5a-lists-reference.html` — lists view (calm rows, avatar assignment, progress bars, add row) with the bottom bar (More active).
- `shopping-5b-add-sheet-reference.html` — the smart add sheet open over the tab.
- `shopping-4g-shop-mode-reference.html` — shop mode (progress ring, aisle checklist) with the bottom bar (More active).
- All bake in the trippy theme's rendered appearance for preview only.
