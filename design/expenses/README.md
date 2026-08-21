# Handoff: Expenses tab redesign — calm ledger (options 3a/3b)

## Overview
A redesign of trippy's **expenses tab** inside the experience detail screen, replacing the balance card + settle-up card + expense-card stack with a decluttered, person-first layout. Two variants are included — implement **3a as the primary design**; 3b is an alternative treatment of the settle section noted where it differs:

- **3a — Calm ledger (primary):** a centered balance headline, then three quiet sections — **You owe** (rows with one Pay button each), **Owed to you** (rows with Mark paid), and **All expenses** (compact record rows). One avatar, one action, one accent per row; everything else plain text.
- **3b — One debt at a time (variant):** the same headline split into "You owe / Owed to you" totals, then a single **focus card** for the next debt to settle (big avatar, big amount, one Pay button), with the remaining debts queued as quiet text rows beneath.

**The bottom navigation bar is part of this screen.** Per the experience-shell redesign (see the 1d handoff), every experience tab renders the shared bottom tab bar — Chat / Timeline / Itinerary / Expenses / More. On this screen **Expenses is active**; its red attention dot reflects outstanding balance elsewhere in the app and is not shown while the tab is active. Mount the shared bar if it exists; otherwise build it per the 1d spec at the experience-shell level (summarized in section 6).

## About the Design Files
Two static mocks are included — `expenses-3a-ledger-reference.html` (primary) and `expenses-3b-focus-reference.html` (variant). They are **design references created in HTML**, not production code. Recreate this design in the trippy codebase's existing environment (Angular + Tailwind), reusing its patterns, data flows, and theme system. Everything the current tab does — settle-up deep links to Venmo/Cash App, mark-paid and request flows, split math, delete permissions, error states — must survive.

## Fidelity
**High-fidelity.** The mocks render the app's "trippy" theme. Match layout, sizing, spacing, and hierarchy as described. Critical rule: wherever this document says "primary accent," use the app's standard primary accent (today's indigo) — **never hardcode the gradient colors visible in the mocks**; the trippy theme repaints accents at the stylesheet level and the other three themes must keep working. Two colors are **semantic and never themed**: the owed/negative rose and the owed-to-you/positive emerald the app already uses. Member identity colors come from the existing per-user assignment.

---

## The screen (3a — primary), top to bottom

### 1. Tab header
A slim bar: back chevron (muted) · "Expenses" (~15px bold, taking remaining width) · the experience name (~12px muted) right-aligned.

### 2. Your balance
A centered block: "Your balance" (~13px muted) over the net amount, huge (~40px, extra-bold, tight letter-spacing), signed and semantically colored — rose when negative ("−$84.50"), emerald when positive, normal text color at "$0.00" with a "You're settled up" sub-line. This is the only large element on the screen; no card around it, no progress bar, no gradient text — the number carries the section.

### 3. "You owe" section
- Section label YOU OWE in the small-caps style (small, bold, letter-spaced, muted). Rendered only when the user owes someone.
- One card containing one row per counterparty, hairline-separated (~16px padding per row):
  - The counterparty's 36px identity-color initials avatar — the only avatar in the row.
  - A two-line block: "«Name» · $«amount»" (~15px — name semibold near-white, the amount as a muted suffix) over the expense context (~12px, quieter muted — "Dinner at the lodge", or "2 expenses" when aggregated).
  - One right-aligned **Pay** pill button (solid primary accent, white ~13px semibold). Tapping it opens the payment options for that person — if they have one handle it deep-links directly (existing Venmo/Cash App flow, amount prefilled); with multiple handles it opens a small chooser sheet ("Pay with Venmo / Cash App"); with none, the button is replaced by a quiet "No payment handles" caption.
  - After the user pays externally, keep the existing pending state ("waiting for «Name» to confirm") as a muted caption replacing the button.

### 4. "Owed to you" section
- Same card-of-rows anatomy under OWED TO YOU, rendered only when someone owes the user:
  - Debtor's avatar; "«Name» · $«amount»" with the amount suffix in **emerald**; context line beneath.
  - One right-aligned **Mark paid** pill (neutral border, muted text — deliberately quieter than Pay). Confirms receipt via the existing mutation, with its existing confirmation if any. Keep the existing **Request** nudge, if supported, as a secondary quiet text action.

### 5. "All expenses" section
- Under ALL EXPENSES, one card of compact record rows, hairline-separated (~14×16px padding):
  - A two-line block: the expense title (~14px semibold, truncated) over "«Payer» paid · split «N» ways" (~12px muted).
  - The total right-aligned (~14px semibold, normal text color).
  - No avatars, no icons, no per-share lists at rest — tapping a row expands it in place (or opens the existing detail) to the full per-person split with settled markers, Request/Mark-paid per share, and Delete (existing permissions and confirmation). Nothing is lost; it moves one tap deeper.
- Newest first. The existing empty state renders here when the trip has no expenses, pointing at the FAB.
- When fully settled, sections 3–4 collapse and a single quiet "All settled up" line sits under the balance.

### 6. Floating action button + bottom navigation bar
- **FAB:** 56px, ~18px corner radius, primary accent fill, white plus icon, soft glow; bottom-right, 20px from the edge, ~16px above the nav bar. Labeled "Add expense"; opens the add-expense flow (the 1g sheet if it ships together, else the existing form). Replaces the old in-card "Add expense" button. Scroll area bottom padding ~96px.
- **Bottom bar:** the shared five-item bar — Chat / Timeline / Itinerary / Expenses / More — card surface, hairline top border, safe-area aware. **Expenses active:** accent icon, bold label, short accent underline (~16×3px). Inactive items muted; tap targets ≥44px; built at the experience-shell level. The old top pill-tab strip is removed from this tab.

---

## The 3b variant — where it differs

Everything above holds except sections 2–4, which become:

- **Split headline:** two columns on one row — left: "You owe" (~13px muted) over the owed total (~34px extra-bold rose); right, right-aligned: "Owed to you" over the incoming total (~34px extra-bold emerald). Zero sides render "$0.00" in the normal text color.
- **Focus card:** one prominent card (~20px radius, ~24px padding, soft shadow, centered content) for the **next debt to settle** — largest debt the user owes first: the counterparty's 52px avatar, "Pay «Name»" (~15px, name bold), the amount huge (~32px extra-bold, normal text color), the context line (~12px muted, "Dinner at the lodge · Sat, Aug 15"), then a full-width **Pay with Venmo** accent pill and, beneath it, a quiet "Use Cash App instead" text action (render only handles the counterparty has; none → "No payment handles" caption). When the user owes nothing but is owed, the focus card flips to the largest incoming debt with **Mark paid** as its action.
- **The queue:** the remaining debts as plain rows (32px avatar, "Then «Name» · «context»" / "«Name» owes you · «context»", amount right-aligned in its semantic color, ~12px vertical padding, no card, no buttons). Settling the focus card promotes the next row into it.
- **View all expenses:** a centered quiet text link replacing the inline All-expenses card — it opens the full record list (the 3a section 5 treatment on its own screen or expanded in place).

Pick 3a unless product prefers the guided one-at-a-time flow; the two share all data and mutations.

---

## Motion & feel
- Buttons and rows: quick color transitions on press; row expansion may use a simple height transition. In 3b, the queue-to-focus promotion may animate briefly (<250ms). Nothing loops; respect the app's reduced-motion gating.

## Data & state summary
- All data exists: expenses with payer, shares, settled flags; the pairwise balance computation; payment handles; delete permissions.
- New derived state: aggregated pairwise context lines ("2 expenses"); expanded-row state (3a); the focus-debt selection and queue order (3b); pending-confirmation state after Pay (if tracked today — otherwise omit).
- Deep links, mark-paid, request, delete, split math: unchanged — entry points and layout moved only.

## Assets
- No new assets. Avatars, icons, and identity colors are existing app resources.

## Files
- `expenses-3a-ledger-reference.html` — the primary calm ledger with the bottom bar (Expenses active).
- `expenses-3b-focus-reference.html` — the one-debt-at-a-time variant with the bottom bar (Expenses active).
- Both bake in the trippy theme's rendered appearance for preview only.
