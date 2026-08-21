# Handoff: Expenses tab redesign — person-first settle-up (option 1f)

## Overview
A redesign of trippy's **expenses tab** inside the experience detail screen. The balance card + settle-up card + expense-card stack becomes a person-first ledger: a big directional balance at the top, then "who pays whom" rows with the payment actions inline, then a compact list of all expenses with settle progress. Adding an expense moves to a floating action button.

**The bottom navigation bar is part of this screen.** Per the experience-shell redesign (see the 1d handoff), every experience tab renders the shared bottom tab bar — Chat / Timeline / Itinerary / Expenses / More. On this screen **Expenses is active**, and its red attention dot (outstanding balance) clears contextually — the dot reflects the balance state, so it disappears once the user settles, not merely on viewing. Mount the shared bar if it exists; otherwise build it per the 1d spec at the experience-shell level (summarized in section 6).

## About the Design Files
`expenses-1f-reference.html` in this bundle is a **design reference created in HTML** — a static mock showing the intended look and behavior, not production code to copy. Recreate this design in the trippy codebase's existing environment (Angular + Tailwind), reusing its patterns, data flows, and theme system. Everything the current tab does — settle-up deep links to Venmo/Cash App, mark-paid and request flows, split math, delete permissions, error states — must survive.

## Fidelity
**High-fidelity.** The mock renders the app's "trippy" theme. Match layout, sizing, spacing, and hierarchy as described. Critical rule: wherever this document says "primary accent," use the app's standard primary accent (today's indigo) — **never hardcode the gradient colors visible in the mock**; the trippy theme repaints accents at the stylesheet level and the other three themes must keep working. Two colors here are **semantic and never themed**: the owed/negative rose and the owed-to-you/positive emerald the app already uses.

---

## The screen, top to bottom

### 1. Tab header
A slim bar at the top of the tab area:
- Back chevron (muted).
- A two-line block taking the remaining width: "Expenses" (~15px bold) over "«Experience name» · $«total» total" (~11px muted) — the trip's total spend as quiet context.
- Right: a **History** pill (small, neutral border, muted semibold text) opening the settled/past view (see section 5).

### 2. Your balance (the headline)
A centered block at the top of the scroll area:
- Label: YOUR BALANCE in the small-caps section style (small, bold, letter-spaced, muted).
- The amount, huge (~40px, extra-bold, tight letter-spacing), **signed and colored semantically**: negative ("−$84.50") in rose when the user owes overall; positive ("+$40.00") in emerald when they're owed; "$0.00" in the normal text color with a "You're settled up 🎉"-style sub-line when even (keep wording consistent with existing copy; no emoji unless the app already uses one there).
- Sub-line (~13px muted) summarizing direction: "You owe 2 people · pay below to settle" / "3 people owe you" / "All settled".
- **Settle progress:** a slim (~6px) rounded progress bar, max-width ~240px centered, accent-filled portion showing settled shares vs total ("6 of 10 shares settled" as a ~11px muted caption beneath). This reads as the trip's overall settling progress.

### 3. Who-pays-whom rows (the action list)
The computed pairwise settlements (the same math that powers today's settle-up card), one card per counterparty, ~10px apart. Two row types:

**You pay someone** (user owes):
- A card (surface fill, subtle border, 16px radius, ~14×16px padding) with a header row: the **user's** 36px identity-color avatar, a small rose arrow pointing right, the **counterparty's** avatar, then a flexible two-line block — "You pay «Name»" (~14px semibold) over the expense context (~11px muted, e.g. "Dinner at the lodge", or "2 expenses" when aggregated) — and the amount right-aligned (~17px bold, rose).
- Below, a button row (~8px gap): one pill per configured payment handle — **Pay with Venmo** (solid primary accent, white text) first, **Cash App** (neutral border, muted text) second. Buttons deep-link exactly as today (opens the other app with amount prefilled); a counterparty with no handles shows a single quiet "No payment handles set" caption instead of buttons.
- After paying externally, the counterparty confirms receipt (existing flow) — keep whatever pending state exists ("waiting for «Name» to confirm") as a muted caption replacing the buttons once the user taps Pay.

**Someone owes you:**
- Same card anatomy reversed: counterparty avatar, emerald arrow, your avatar; "«Name» owes you" over the context line; amount in emerald.
- Right-aligned under the amount: a **Mark paid** accent text button (confirms receipt, same mutation as today's per-share "Mark paid"). Keep the existing **Request** affordance if the app supports nudging — as a second quiet text action.

Rows sort: debts you owe first (largest first), then debts owed to you. When everything is settled, this section collapses to a single quiet "All settled up" card.

### 4. All expenses (the record)
- Section label ALL EXPENSES.
- One compact row per expense, ~10px apart: a 36px rounded-square icon tile (accent-tinted background, a category-ish icon — the dollar glyph by default, the cart for shopping-linked expenses); a flexible two-line block — the expense title (~14px semibold, truncated) over "«Payer» paid · «N» people · «X» of «Y» settled" (~11px muted); the amount right-aligned (~14px bold).
- Tapping a row expands it in place (or opens the existing detail) to the full per-person split — the same share list, per-share settled markers, Request/Mark-paid actions, and Delete (with its existing permission rules and confirmation) that today's expense cards carry. The redesign compresses the resting view; nothing is lost, it moves one tap deeper.
- Newest first. The existing empty state ("No expenses yet…") renders here when the trip has none, with the FAB as the pointed-to action.

### 5. History
The History pill in the header opens the settled/archived view — fully settled expenses and confirmed payments, in the compact row style with a settled check and date. If the current implementation has no such split, filter fully-settled expenses out of section 4 into History; if that's more than this change should carry, History may simply scroll-filter the same list (flagged as implementer's choice).

### 6. Floating action button — add expense
- 56px, ~18px corner radius, primary accent fill, white plus icon, soft glow; bottom-right, 20px from the edge, ~16px above the bottom nav bar.
- Labeled "Add expense"; opens the existing add-expense flow (or the redesigned sheet if option 1g ships together). Replaces the "Add expense" button inside today's balance card.
- Scroll area bottom padding ~96px to clear FAB + bar.

### 7. Bottom navigation bar (shared experience chrome)
The shared five-item bar — Chat / Timeline / Itinerary / Expenses / More — fixed at the bottom, card surface, hairline top border, safe-area aware:
- **Expenses is active:** primary accent icon, bold label, short accent underline bar (~16×3px, rounded).
- The Expenses attention dot is **not shown while the tab is active**; elsewhere it reflects outstanding balance (semantic red, never themed).
- Inactive items muted; tap targets ≥44px; built at the experience-shell level, shared by all tabs. The old top pill-tab strip is removed from this tab.

---

## Motion & feel
- Buttons and rows: quick color transitions on press. Row expansion (section 4) may use a simple height transition; nothing loops. Respect the app's reduced-motion gating.
- The progress bar animates its width only on data change, briefly.

## Data & state summary
- All data exists: expenses with payer, shares, settled flags; the pairwise balance computation; payment handles per user; delete permissions.
- New derived state: overall settled-shares progress (X of Y); aggregated pairwise context lines ("2 expenses"); expanded-row state; pending-confirmation state after tapping Pay (if the flow tracks it — otherwise omit).
- Deep links, mark-paid, request, delete, split math: unchanged — entry points and layout moved only.

## Assets
- No new assets. Icons, avatars, and identity colors are existing app resources.

## Files
- `expenses-1f-reference.html` — standalone static mock of the screen with the bottom bar (Expenses active). It bakes in the trippy theme's rendered appearance for preview only.
