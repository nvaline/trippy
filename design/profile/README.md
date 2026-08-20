# Handoff: Profile redesign — grouped profile, three-field names, theme swatches (options 10b, 10a, 8b)

## Overview
A redesign of trippy's **profile screen** in three connected parts:

1. **The profile screen itself (10b)** — the long single form becomes a centered identity header plus grouped setting cards (payment handles, appearance), with per-row actions and autosave instead of one "Save changes" button.
2. **Name editing (10a)** — a bottom-sheet editor introducing a **three-field name model**: first name, last name, and display name.
3. **Theme picking (8b)** — the four text buttons become live mini-preview swatches on their own screen/sheet, opened from the profile's Theme row.

**Data-model note (important):** today the app stores a single free-form `displayName`. This redesign adds **first name** and **last name** as separate persisted fields. That requires a schema/API change and a migration (existing users: leave first/last empty and prompt or infer lazily — do not block anyone; the display name remains the only required name). Signup should also collect first/last going forward — out of scope here, but design the model so signup can write the same fields.

## About the Design Files
Three static mocks are included — `profile-10b-reference.html` (the screen), `name-edit-10a-reference.html` (the name sheet), `theme-8b-reference.html` (the theme picker). They are **design references created in HTML**, not production code. Recreate them in the trippy codebase's existing environment (Angular + Tailwind), reusing its patterns, data flows, and theme system. Everything the current profile does — avatar upload, handle validation, theme persistence, sign out — must survive.

## Fidelity
**High-fidelity.** The mocks render the app's "trippy" theme. Match layout, sizing, spacing, and hierarchy as described. Critical rule: wherever this document says "primary accent," use the app's standard primary accent (today's indigo) — **never hardcode the gradient colors visible in the mocks**; the trippy theme repaints accents at the stylesheet level and the other three themes must keep working. Success-green and danger-red are semantic and never repainted.

---

## Part 1 — The profile screen (10b)

### Header bar
- Back chevron (muted) · "Profile" (~15px bold, taking remaining width) · a quiet **Sign out** text button (~12px semibold, muted) right-aligned. Sign out keeps its existing confirmation.

### Identity header (centered block)
- The user's avatar at 88px: their photo, or their initials on their identity color. Pinned to its bottom-right corner, a 30px circular camera badge in the primary accent fill (white camera icon, ringed with the page background so it reads as sitting on the avatar). Tapping avatar or badge opens the existing photo picker/upload flow.
- Below, the **display name** (~18px bold) with a small muted pencil icon after it — tapping either opens the name editor sheet (Part 2).
- Beneath that, one muted ~13px line: "«First Last» · «email»" — e.g. "Alex Riviera · alex@example.com". When first/last are unset, just the email.
- **Avatar initials derive from the display name** (e.g. "Lex" → LE), consistent everywhere in the app.

### Payment handles card
Section label PAYMENT HANDLES (small caps style: small, bold, letter-spaced, muted). Then one card (surface fill, subtle border, 16px radius) with one row per provider, hairline-separated:

- **Row anatomy:** a 38px rounded-square brand mark (tinted background, bold brand letter — blue "V" for Venmo, green "$" for Cash App), then a two-line block (provider name ~14px semibold; status line ~12px), then a right-aligned action.
- **Set + verified/matching:** status shows the handle and a green note — once first/last exist, "@alex-rides · matches Alex Riviera" (the point of real names: payment matching); before that, "checked". Action: **Edit** (accent text button) — opens inline editing of that row (field + the existing "open my profile" verification link), autosaving on blur/done.
- **Not set:** status "Not set · friends can't pay you here" (muted). Action: **Add** — a small solid accent pill button.
- Below the card, a ~11px muted caption: "Used to prefill payment links when settling expenses. Changes save automatically."
- **No global Save button.** Every field on this screen commits on its own (optimistic, with the existing error toasts/retry).

### Appearance row
Section label APPEARANCE, then a single card row: a 38px tinted icon square (theme/palette icon in accent tint), "Theme" (~14px semibold) over the current theme's name (~12px muted, e.g. "Trippy"), and a right chevron. Tapping opens the theme picker (Part 3).

---

## Part 2 — Name editor bottom sheet (10a)

Opened from the identity header. A bottom sheet (rounded 24px top, drag handle, dim scrim behind; keyboard pushes it up):

- Title: "Your name" (accent-styled, ~18px bold) with a close ✕ at the right.
- **First name / Last name** — two equal fields side by side, each with a small ~12px label above. Standard bordered inputs (12px radius); the focused field shows the app's focus treatment (accent border). Under them, one ~11px muted caption: "Your real name — used for payment matching and only visible to friends."
- **Display name** — full-width field below, labeled, with a character counter caption ("3 / 50 · what everyone sees on trips, chat, expenses and photos").
  - To the right of its label, a small accent text chip: **Use "«First Last»"** — one tap fills the display name from first + last. Show it only when first+last are non-empty and differ from the current display value.
  - Auto-suggest behavior: while the user has never customized the display name, typing first/last live-updates a *suggested* display name; once they edit the display field directly, stop auto-updating (a dirty flag).
- **Live preview row** — a quiet inset card showing exactly how they'll appear: their avatar rendered with the *new* initials, the new display name, and a caption "How you'll appear · initials «XX»". Updates keystroke-by-keystroke.
- **Save name** — full-width solid accent button; **Cancel** as quiet text below. Validation: display name required (non-empty after trim), max 50; first/last optional, max 50 each; the existing rejection rules (profanity/URL checks etc.) apply to all three. Save is optimistic; errors render inline above the button.
- The sheet closes on save; the header and everything app-wide reflect the new display name immediately.

---

## Part 3 — Theme picker (8b)

Opened from the Appearance row. A dedicated screen (or full-height sheet) titled "Appearance" with a back chevron:

- Section label THEME, then a **2×2 grid of theme swatch cards** (~12px gap): Light, Dark, Trippy, System.
- **Each card is a live miniature preview** (not a screenshot asset — drawn with the theme's own tokens): an ~86px tall preview area showing a caption bar, a small card, and an accent button chip in that theme's colors:
  - Light: light-gray page, white card, indigo chip.
  - Dark: near-black page, dark card, indigo chip.
  - Trippy: the deep-space gradient page, dark violet card, an animated gradient chip, and the label rendered in gradient text.
  - System: a half-and-half split of the light and dark previews (diagonal or vertical split).
- Below each preview, the theme's name (~13px semibold) on a surface-colored footer strip.
- **Selected state:** an accent border ring with a soft glow plus a small accent check badge in the card's top-right corner. Unselected cards get the neutral border.
- Tapping a card applies the theme **immediately** (same instant-apply the current buttons do) and persists it via the existing theme service; the selection ring moves. A ~11px muted caption below the grid: "Applies right away, on every device you're signed into."
- Cards are big tap targets (each well over 44px); the whole card is tappable, with proper radio-group semantics for accessibility (one group, selected state announced).

---

## Motion & feel
- Sheet: standard bottom-sheet slide with the keyboard; instant dismiss on save/cancel.
- Theme swap: instant, as today. The Trippy preview chip may drift (it inherits the theme's existing animation) — nothing else animates, and all motion respects the app's reduced-motion gating.
- Buttons/rows: quick color transitions on press.

## Data & state summary
- **New persisted fields:** `firstName`, `lastName` (optional strings, max 50) alongside the existing `displayName`. Migration: existing users keep displayName; first/last start empty.
- New derived state: display-name dirty flag (stops auto-suggest), initials derived from display name (existing logic unchanged if it already splits words).
- Payment-handle "matches «First Last»" status renders only when first/last are set; otherwise fall back to today's "checked" note.
- Handle editing, avatar upload, theme persistence, sign out: existing flows, new entry points only.

## Assets
- No new assets. Brand marks are typographic (letter on tint); avatars, icons, and theme tokens are existing app resources.

## Files
- `profile-10b-reference.html` — the profile screen (identity header, payment card, appearance row).
- `name-edit-10a-reference.html` — the three-field name editor sheet.
- `theme-8b-reference.html` — the theme swatch picker.
- All bake in the trippy theme's rendered appearance for preview only.
