# Handoff: Photo detail redesign — immersive viewer (option 1i)

## Overview
A redesign of trippy's **photo detail screen**. The current stacked page (header bar, boxed media, caption, reaction chips, action buttons, comment list, composer) becomes an **immersive full-bleed viewer**: the photo fills the entire screen edge to edge, all chrome floats over it in blurred glass, and comments live in a peeking bottom sheet the user swipes up to read. **Navigation between photos is by horizontal swipe** — swiping left advances to the next photo in the timeline, swiping right goes to the previous one.

## About the Design Files
`photo-1i-reference.html` in this bundle is a **design reference created in HTML** — a static mock showing the intended look and behavior, not production code to copy. The task is to **recreate this design in the trippy codebase's existing environment** (Angular + Tailwind), reusing its established patterns, components, data flows, and theme system. Everything the current screen already does — permissions, reporting, caption editing, optimistic reactions and comments, accessibility — must survive the redesign.

## Fidelity
**High-fidelity.** Match the layout, sizing, and hierarchy described below. This screen is mostly photo and neutral black glass, so theming matters less here than elsewhere — but the same rule applies: anything described as "primary accent" uses the app's standard accent (today's indigo), never hardcoded gradient colors; the trippy theme repaints accents itself. The reaction highlight described below uses the accent's tinted treatment consistent with the rest of the app.

---

## The screen

### 1. The photo — full bleed
- The photo (or video) fills the entire screen, edge to edge, top to bottom, on a pure black background. Fit the image within the screen (letterboxed against black where aspect ratios differ) — never crop content.
- Videos render the same way with the existing player controls appearing on tap.
- All other UI floats above the media and never reflows it.

### 2. Chrome visibility
- A single tap anywhere on the photo toggles all floating chrome (top bar, caption, reactions, comment sheet) between visible and hidden, leaving just the photo on black. Chrome fades quickly (~150ms). It starts visible on entry.
- A pinch or double-tap zoom, if the current viewer supports it, keeps working; while zoomed, horizontal swipes pan the photo instead of changing photos (photo navigation resumes when zoomed back out to fit).

### 3. Top bar (floating)
A gradient scrim across the top (~55% black fading to transparent downward) keeps the bar readable. Contents, left to right:

- A circular back button (36px, blurred half-black glass, white chevron). Returns to the timeline, scrolled to this photo's day.
- A two-line text block (flexible width, truncating):
  - Line 1: the experience name — ~13px, bold, white.
  - Line 2 — ~11px, 75% white: "«day, date» · by «uploader name» · «position» of «total»" — e.g. "Sat, Aug 15 · by Alex · 4 of 24". The position counter updates live as the user swipes between photos.
- A download button — 36px glass circle with the download icon. Same download behavior as today's Download button.
- An overflow button — 36px glass circle with a vertical three-dot icon. Opens a small menu holding the actions that were buttons on the old screen: **Set as cover** (only for users with that permission), **Edit caption** (only the uploader), **Report**, and **Delete** (only the uploader/admin, styled destructive). Same handlers and confirmation flows as today.

### 4. Photo-to-photo navigation — horizontal swipe
- **Swiping left moves to the next photo; swiping right moves to the previous photo**, in the same order as the timeline grid the user came from (the day-grouped, newest-first sequence).
- The transition is a native-feeling horizontal slide with momentum — the neighboring photo drags in with the finger and snaps into place (carousel/pager behavior, like every native gallery). No arrow buttons on mobile; the old edge chevrons are removed.
- On swipe, everything updates for the new photo: counter, uploader line, caption, reactions, comment sheet contents, overflow permissions. The URL/route updates too, so refresh and share land on the same photo (matching how the current screen routes per photo).
- At either end of the sequence the swipe rubber-bands — a soft bounce, no wraparound.
- Preload the immediate neighbors (next and previous images) so swipes never land on a blank frame.
- Keyboard left/right arrows keep working for hardware-keyboard users, mapped to previous/next.

### 5. Caption (floating, lower third)
- Above the reactions row, over the bottom scrim: the caption text — ~14px white with a slight text shadow, up to ~3 lines then truncated with an ellipsis (tapping the truncated caption expands it inline).
- No caption: nothing renders (no placeholder). The uploader edits the caption via the overflow menu.

### 6. Reactions row (floating)
A single horizontal row of pill chips directly under the caption:

- Each existing reaction renders as a pill: the emoji plus its count — glass style (35% black, blurred) with white text, ~14px emoji, ~12px semibold count.
- A reaction the current user has made renders highlighted: an accent-tinted fill with an accent border (the same "selected chip" treatment used elsewhere in the app), instead of neutral glass.
- Tapping a chip toggles the user's reaction of that emoji, optimistically, exactly as today.
- The last chip is a "+" pill (glass, no count) opening the existing emoji picker for a new reaction type.
- Chips have comfortable tap targets (≥40px tall including padding); the row scrolls horizontally if it overflows — it must not wrap into the caption or the sheet.

### 7. Comments — peeking bottom sheet
The comment thread lives in a bottom sheet that **peeks** above the bottom edge and expands on swipe.

**Peek state (default):**
- A rounded-top (18px) sheet on a near-opaque blurred dark surface (the app's card tone at ~92% opacity), with a small drag handle centered at its top.
- One header line: "«N» comments" in bold white ~13px, followed by a quiet hint ("swipe up to read all") in ~11px 55% white.
- Below it, a single preview row: the most recent comment — the commenter's 24px identity-color initials avatar and one truncated line of their text.
- Total peek height ≈ 96px, sitting flush with the bottom of the screen; the bottom scrim behind caption/reactions blends into it.
- With zero comments the peek line reads "No comments yet — say something" and opens the expanded sheet with the composer focused.

**Expanded state (swipe up on the sheet, or tap it):**
- The sheet slides up to cover roughly the lower 70% of the screen (photo still visible above it), same rounded top and handle.
- Inside, the full comment thread, newest at the bottom, each row: 28px identity-color avatar, the comment text (~14px, light on dark), and a meta line (~11px muted) with the time, "(edited)" when edited, and the same per-comment actions as today — Report on others' comments; Edit / Delete on the user's own (Delete styled destructive, same confirmation).
- Pinned at the sheet's bottom: the comment composer — a pill input ("Add a comment…") with a circular accent send button (36px, white arrow icon). Identical behavior to today: optimistic post, error retry, character limits.
- Swiping the sheet down (or tapping the dimmed photo area above it) returns to peek. The keyboard pushes the composer up as usual.
- While the sheet is expanded, horizontal photo swipes are disabled (the sheet owns gestures); they resume in peek state.

### 8. System bars
- The screen requests dark/immersive treatment: black status-bar backdrop, content extending under it with the top scrim keeping icons readable; safe-area insets respected by the top bar and the sheet.

---

## Motion & feel
- Photo swipes: native pager physics — 1:1 finger tracking, momentum snap, rubber-band at the ends.
- Sheet: standard bottom-sheet drag with two detents (peek, expanded), springing crisply between them.
- Chrome toggle: fast fade (~150ms). No new looping/keyframe animations; reduced-motion users get instant transitions instead of slides where the platform provides that.

## Data & state summary
- All data exists today: the photo/video with caption, uploader, timestamp, duration; the ordered photo list of the experience (for position "N of M", neighbors, and preloading); reactions with per-user state; comments with edit/delete permissions; cover-setting and caption-editing permissions.
- New derived state: current index in the sequence, chrome visibility, sheet detent (peek/expanded).
- Optimistic flows (react, comment, edit, delete, set cover) are unchanged — only their entry points moved (buttons → overflow menu, inline list → sheet).

## Assets
- No new assets. Icons, avatars, and identity colors are existing app resources; the mock's gradient stands in for a real photo.

## Files
- `photo-1i-reference.html` — standalone static mock of the viewer in peek state (open in a browser next to this document).
