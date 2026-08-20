# Handoff: Experience detail & photo timeline redesign (option 1d)

## Overview
A redesign of trippy's **experience detail screen**, focused on its default tab — the photo timeline. The tall cover hero shrinks to a compact banner, the pill tab strip moves from the top of the screen to a **bottom tab bar** (thumb reach), uploading gets a floating camera button, and the day-grouped photo grid gains per-day headers with counts, a featured first photo, video duration badges, and a "+N" overflow tile.

**Important, forward-looking:** the bottom tab bar introduced here is not timeline-only. **Every experience tab — Chat, Timeline, Itinerary, Expenses, and the rest — will render this same bottom bar in the future.** Build it as the experience screen's shared navigation chrome (one component, owned by the experience detail shell, not by the timeline tab), so switching the other tabs over later is a matter of routing, not rebuilding.

## About the Design Files
`experience-1d-reference.html` in this bundle is a **design reference created in HTML** — a static mock showing the intended look and behavior, not production code to copy. The task is to **recreate this design in the trippy codebase's existing environment** (Angular + Tailwind), reusing its established patterns, components, data flows, and theme system. Everything the current screen already does — loading/error/empty states, permissions, accessibility, optimistic updates — must survive the redesign.

## Fidelity
**High-fidelity.** The mock renders the app's "trippy" theme (the dark psychedelic skin). Match layout, sizing, spacing, and hierarchy exactly as described. Critical rule: the app has four themes; the trippy theme repaints the standard primary accent and surfaces with animated gradients at the stylesheet level. Wherever this document says "primary accent," use the app's normal primary accent (today's indigo) — **never hardcode the gradient colors visible in the mock.** The other three themes must keep working untouched.

---

## The screen, top to bottom

### 1. Compact cover header
A short banner replaces today's tall hero — roughly 120px tall instead of ~210px, so photos start higher on the screen.

- The fill is the experience's cover: its chosen cover photo, or the generated per-trip gradient when none is set (the existing cover component does this; reuse it).
- A dark scrim covers the banner — stronger at the bottom (~75% black) easing upward (~30%) — so all text and buttons on it stay readable over any cover.
- Top-left: a circular back button (36px) in blurred half-black glass with a white chevron. Returns to the dashboard.
- Top-right: an **Invite** pill in the same glass style — a small person-plus icon and the word "Invite," white, semibold. Opens the existing invite modal. (The edit-experience pencil that sits in today's hero moves into an overflow within the invite modal area or stays as a second glass circle to the pencil's current behavior — if in doubt, keep a second 36px glass circle with the pencil icon left of Invite.)
- Bottom of the banner, one row, ends aligned:
  - Left block: the trip name (~19px, bold, white, one line, ellipsized) with a slight text shadow, and beneath it a ~12px line in 85% white: "«Location» · «date range»" (omit location and its separator when unset — never render a leading "·").
  - Right block: an overlapping stack of member avatars — 24px circles of initials on each member's identity color, overlapping a few pixels, each ringed with translucent black to separate from the photo; at most three, then a translucent blurred "+N" chip. Member identity colors come from the existing per-user color assignment. Tapping the stack opens the existing members list/sheet.
- The separate full-width member row that today sits under the hero is **removed** — the avatar stack in the banner replaces it.

### 2. Photo timeline content
The scrollable body between banner and bottom bar. Horizontal padding ~20px; bottom padding generous (~96px) so the last row scrolls clear of the camera button and tab bar.

**Day groups.** Photos group by calendar day, newest day first (exactly today's grouping logic):

- **Day header row** — label left, count right, on the baseline:
  - Left: the day name, e.g. "Saturday, Aug 15" — ~15px, bold, near-white. (This replaces today's small sticky uppercase label; the header scrolls with content.)
  - Right: a quiet summary — "6 photos · 1 video" — ~12px, muted. Word the counts naturally: omit the video part when there are none; singular/plural correctly.
- **The grid** for that day, ~6px gutters, tiles rounded ~14px:
  - A 3-column square grid, with one twist: the **first photo of each day renders featured** — it spans 2 columns and 2 rows (a large square), with the remaining tiles filling in as normal 1×1 squares around and below it. If a day has only one or two photos, they just render as normal tiles (no featured treatment needed for tiny days).
  - Tiles show the photo thumbnail, cover-cropped. (The mock uses gradient placeholders; production uses real thumbnails through the existing lazy-loading image pipeline.)
  - **Video tiles** overlay a centered small play glyph in a blurred dark circle, and a duration badge ("0:24") in the bottom-right corner — small dark pill, white ~10px semibold text.
  - **Overflow tile:** each day shows at most 6 tiles (the featured one counting as one). When a day has more, the sixth tile renders its photo dimmed under a 55% black overlay with "+N" centered in bold white (~15px) — where N is the remaining count. Tapping it expands the day to show all its tiles (or navigates to the day, matching whatever is cheapest with current routing — expansion in place is preferred).
  - Tapping any tile opens the existing photo detail screen for that photo.
- ~24px vertical space between day groups.

**Load more / upload.** Today's "Load more photos" link keeps working: when more photos exist beyond the loaded window, a centered quiet text button after the last group loads the next window. The old full-width "Upload photos" button at the bottom is **removed** — replaced by the floating camera button.

**States to preserve:**
- Photo load error: the existing inline alert line renders above the grid.
- Empty timeline (no photos yet): keep the existing empty state's copy and icon, centered in the body, inviting the first upload — the camera FAB remains visible and is the action it points to.
- Upload progress/failure behavior is unchanged, merely triggered from the new button.

### 3. Floating camera button (upload)
- A 56px button with strongly rounded (~18px) corners floating bottom-right: 20px from the right edge, ~16px above the bottom tab bar.
- Solid primary accent fill (theme animates it under trippy), a white camera icon (~24px), soft colored glow beneath.
- Labeled "Upload photos" for screen readers. Tapping opens the same photo picker / upload flow as today's button.
- Only shown to users who can upload (same permission rules as the current upload button).

### 4. Bottom tab bar — the experience's shared navigation
A fixed bar across the bottom (respecting safe-area insets), card surface color, hairline top border. **This bar is the future navigation chrome for ALL experience tabs — Chat, Timeline, Itinerary, Expenses, More — so build it once at the experience-shell level and have the timeline merely mark itself active.**

- Five equal-width items, each an icon (~20px) over a ~10px label:
  1. **Chat** — the existing chat bubble icon.
  2. **Timeline** — the existing photo/landscape icon. Active on this screen.
  3. **Itinerary** — the existing calendar icon.
  4. **Expenses** — the existing dollar-circle icon.
  5. **More** — a hamburger/lines icon; opens a small sheet or menu listing the remaining tabs (Ideas, Shopping) and any secondary actions. (Today's tab strip holds six pill tabs; five bottom slots + More keeps targets big. If the team prefers, Ideas and Shopping can swap in directly later — the bar's API should make the set configurable.)
- Active item: primary accent color, bold label, and a short accent-colored underline bar (~16×3px, rounded) beneath the label. Under the trippy theme this underline renders as a little gradient bar automatically if it's drawn with the accent fill.
- Inactive items: muted icon and label.
- **Unread/attention dots:** the Expenses item shows a small red dot pinned near the icon's top-right when the user has an outstanding balance (the same signal that today drives the red dot on the Expenses pill). Chat shows the same dot for unread messages if that signal exists. These dots are semantic red — never repainted by themes.
- Each item's full tap target is at least 44px tall. Switching tabs is instant (same in-page tab switching as today, now driven from the bottom).
- The old top pill-tab strip is **removed** from this screen. (While other tabs still use the old strip during migration, the experience shell can render top strip for them and bottom bar for timeline — but the intended end state is bottom bar everywhere, so prefer building the shared bar now and switching all tabs to it in one go if the change is cheap.)

---

## Motion & feel
- Grid tiles and buttons use quick color/opacity transitions on press; no new keyframe animations.
- Day expansion (tapping "+N") may simply re-render the fuller grid — no bespoke animation required.
- The trippy theme's ambient drift comes from the global theme stylesheet and is already gated for reduced-motion users; introduce nothing that moves outside that system.

## Data & state summary
- All data shown already exists: the experience with cover, name, location, date range, members; photos with timestamps, kind (photo/video), duration, thumbnails; the user's upload permission; the outstanding-expenses signal.
- New derived state: per-day photo/video counts for the header; per-day visible window (6 tiles + expand); which tab is active in the bottom bar.
- Video duration for the badge: use it when the data already carries it; otherwise omit the badge (keep the play glyph).
- Pagination, upload, permission checks, error retries: unchanged.

## Assets
- No new assets. Covers, avatars, and icons are all existing app resources; the reference HTML's gradient tiles are placeholders for real thumbnails.

## Files
- `experience-1d-reference.html` — standalone static mock of the full screen (open in a browser next to this document). It bakes in the trippy theme's rendered appearance for preview only.
