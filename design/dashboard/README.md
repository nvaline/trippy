# Handoff: Dashboard redesign (option 6a)

## Overview
A redesign of trippy's dashboard — the signed-in home screen listing the user's experiences. The redesign replaces the stacked invitation cards with a one-card-tall swipeable carousel, promotes the next upcoming trip to a large "Up next" hero card, renders the remaining trips as compact horizontal rows, moves "New experience" into a floating action button, and moves Calendar / Map / Friends into a bottom navigation bar. There is no Home item in that bar — this screen is home.

## About the Design Files
`dashboard-6a-reference.html` in this bundle is a **design reference created in HTML** — a static mock showing the intended look and behavior, not production code to copy. The task is to **recreate this design in the trippy codebase's existing environment** (Angular + Tailwind), using its established patterns, components, data, and theme system. Everything the current dashboard already does correctly — loading, error, and empty states; accessibility labels; optimistic updates — must survive the redesign.

## Fidelity
**High-fidelity.** The mock was rendered in the app's "trippy" theme (the dark psychedelic skin). Match the layout, sizing, spacing, and hierarchy exactly as described below. One critical rule: the app has four themes, and the trippy theme works by repainting the app's standard accent color and surfaces with animated gradients at the stylesheet level. So wherever this document says "primary accent," implement it as the app's normal primary accent (the indigo used everywhere today) — do **not** hardcode the gradient colors seen in the mock. The theme layer supplies them automatically, and the other three themes must keep working.

---

## The screen, top to bottom

### 1. Header
A slim, non-scrolling header row at the very top of the screen.

- Left: the app's brand mark — the square logo icon at about 36px with slightly rounded corners, followed by the lowercase wordmark "trippy" at roughly 22px, bold, in the primary accent color (under the trippy theme this becomes animated gradient text on its own).
- Right: the user's avatar — a 36px circle showing their photo, or their initials on the standard avatar fill if they have none. Tapping it opens the profile screen, as today.
- Nothing else lives in the header. The current header's "+ New experience" button is gone (replaced by the floating action button, section 6), and the search box moves out of the header to its own row below.
- Horizontal padding roughly 20px; a few pixels of breathing room above and below.

### 2. Search
Directly under the header, a full-width search field on its own row.

- A pill-shaped (fully rounded) input on the subtle raised-surface tone, with a small magnifying-glass icon inset on the left and the placeholder "Search experiences."
- Same behavior as today: typing filters the experience list live (both the hero and the rows), same character limit, same accessible label. When a search matches nothing, keep today's "No experiences match "…"" message in place of the list.
- About 20px side margins, 16px space below.

### 3. Invitations carousel
Shown only when the user has pending experience invitations. Replaces today's vertical stack of full-width invite cards — the section is now **always exactly one card tall**, no matter how many invites are waiting.

**Section header row** — label left, position right, aligned on the baseline:
- Left: the word INVITATIONS in small caps styling (small, bold, letter-spaced, muted color), followed immediately by a count badge: a small pill in the primary accent fill with white bold text showing the total number of pending invites (e.g. "4").
- Right: a position indicator, "1 of 4" — small, semibold, muted. It updates as the user swipes.

**The carousel itself** — a horizontally swipeable row of invite cards:
- Each card is a fixed ~300px wide rounded rectangle (16px corners) on the card surface color, with a subtle accent-tinted border (the same tinted border today's invite cards use). Cards sit side by side with a ~10px gap; the next card peeks in from the right edge so it's obvious there's more to swipe.
- Swiping snaps card-by-card (scroll-snap feel, native momentum). No arrows, no pagination buttons — touch is the input.
- Card contents:
  - Trip name, one line, semibold, truncated with an ellipsis if long.
  - Sub-line, small and muted: "«Inviter name» invited you · «trip start date»" — e.g. "Sarah invited you · Oct 3". If the start date isn't available on the invite data, drop the date part gracefully.
  - A row of two equal-width pill buttons: **Accept** (solid primary accent fill, white text) and **Decline** (transparent with a neutral border, muted text). Both comfortably tall — the full tap target must be at least 44px.
- Cards other than the one currently snapped-to may render slightly faded (about 70% opacity), returning to full opacity when snapped to. This is a nice-to-have, not essential.

**Dots row** — centered under the carousel: one dot per invite. The active dot is a short accent-colored bar (wider than tall, ~16×6px, rounded); inactive dots are small muted circles. Dots and the "N of M" indicator both track the swipe position.

**Behavior:**
- Accept and Decline call the same flows as today (optimistic, with the button pair disabled and dimmed while a response is in flight). A handled invite's card leaves the carousel; the count badge, position indicator, and dots all update; the carousel snaps to the next card.
- When the last invite is handled, the entire section (header, carousel, dots) disappears and the content below moves up.
- Errors responding to an invite surface the same inline error message the dashboard shows today.

### 4. "Up next" hero
The single most prominent element on the screen: the user's next upcoming trip as a large cover-image card.

- Section label above it: UP NEXT, in the same small-caps label style as INVITATIONS.
- The card: full content width (20px side margins), 16:10 aspect ratio, generously rounded corners (~20px), with a soft drop shadow lifting it off the page.
- The fill is the experience's cover — its chosen cover photo, or, when none is set, the app's generated per-trip gradient (the existing cover component already does exactly this; reuse it).
- A dark scrim gradient rises from the bottom of the card — strong at the bottom (~80% black), fading through the middle, transparent by the top half — so the white text at the bottom always reads, whatever the cover.
- Top-left corner: a countdown chip — "In 3 days" / "Tomorrow" / "Today" style — a small pill of blurred half-black glass with white semibold ~12px text. Reuse the countdown wording the calendar screen already computes.
- Top-right corner: a photo-count chip in the same glass-pill style — the app's small camera icon plus the number of photos in the trip.
- Bottom-left, over the scrim:
  - The trip name in large bold white (~24px) with a slight text shadow; clamp to two lines.
  - Under it, one line at ~13px in 85%-white: "«Location» · «date range»" (omit the location and its separator when the trip has none — never render a leading "·").
- Bottom-right, on the same line as the location/date: an overlapping stack of member avatars — 24px circles with initials on each member's identity color, overlapping by a few pixels, each ringed so they separate visually against the photo; show at most three, then a translucent "+N" chip for the rest. Member identity colors are meaningful and must come from the existing per-user color assignment.
- Tapping anywhere on the card opens that experience.

**Which trip is the hero:** the upcoming experience with the soonest start date (today counts as upcoming). If no trip is upcoming, the most recent one. The hero trip does not repeat in the list below.

### 5. "All experiences" rows
Every other experience, as a vertical list of compact rows.

- Section label: ALL EXPERIENCES, same label style.
- Each row is a full-width card (20px side margins, ~12px gap between rows): card surface color, subtle border, 16px corners, ~10px inner padding, everything vertically centered:
  - Left: a 64px square cover thumbnail with ~12px rounded corners — again the cover photo or the generated gradient via the existing cover component.
  - Middle (flexible, truncating): the trip name at ~15px bold in the primary accent color (gradient text under the trippy theme), then a muted ~13px sub-line: "«Location» · «date range» · «N» people".
  - Right: a quiet "«N» photos" count in small muted text.
- The whole row is tappable and opens the experience.
- Sort: soonest upcoming first, then past trips most-recent-first (i.e., the same ordering the dashboard uses today, minus the hero).

**Empty account:** a brand-new user with no experiences sees the existing "Start your first experience" empty state (icon, heading, explainer sentence, create button) in place of the hero and rows — keep it exactly as it is today.

**Other preserved sections:** if the dashboard currently shows notification cards, the push-notifications permission card, or the "couldn't load" retry cards, they keep working and render between the search row and the invitations section, styled as they are today.

### 6. Floating action button — New experience
- A 56px square button with strongly rounded (~18px) corners, floating at the bottom-right: 20px from the right edge, hovering ~16px above the bottom navigation bar.
- Solid primary accent fill (the trippy theme animates it), a white plus icon (~24px, slightly heavy stroke), and a soft colored glow/shadow beneath it.
- Labeled "New experience" for screen readers; tapping it starts the same create-experience flow as the old header button.
- The scrolling content needs enough bottom padding that the last row can scroll clear of the FAB and nav bar.

### 7. Bottom navigation bar
A fixed bar across the bottom of the screen (above the device's gesture area, respecting safe-area insets), on the card surface color with a hairline top border.

- Exactly three destinations, equal widths: **Calendar**, **Map**, **Friends** — using the same three icons the dashboard's launcher circles use today (~22px), each with a ~10px label beneath. There is deliberately no Home item.
- On this screen all three render in the inactive style: muted icon and label. If the bar is later shared with the Calendar/Map/Friends pages themselves, the active page's item switches to the primary accent color with a bolder label.
- The Friends item carries a badge when there are pending friend requests: a small red pill pinned to the icon's top-right corner with the count in white. This red is semantic (alerts/danger) and must remain red in every theme. Hidden when the count is zero.
- Each item's full tap target is at least 44px tall.
- The old row of launcher circles (Calendar / Map / Friends) is removed from the page body.

---

## Motion & feel
- The carousel uses native swipe momentum with per-card snapping — no custom animation engine.
- Buttons and tappable rows use quick color transitions on press; no new keyframe animations are introduced by this redesign.
- The trippy theme's ambient background/button drift comes from the global theme stylesheet and is already disabled for reduced-motion users — introduce nothing that moves outside that system.

## Data & state summary
- All data shown already exists: experiences with covers, locations, date ranges, members, photo counts; pending invitations with inviter names; pending friend-request count. The only possibly-new field is the trip start date on an invitation row (for the "· Oct 3" sub-line) — add it to the invites data if cheap, otherwise omit that fragment.
- New derived state: which experience is the hero ("up next"), the remaining list, and the carousel's current position (driving "N of M" and the dots).
- All existing loading/failure behavior stays: never show "no invitations/experiences" while a load is in flight or failed; failed loads keep their retry affordances.

## Assets
- `trippy_logo_icon-80.png` — the brand icon (already in the codebase's assets; included here so the reference HTML renders).
- Everything else is drawn: cover gradients, avatar initials, inline SVG icons already present in the app. No new assets are required.

## Files
- `dashboard-6a-reference.html` — standalone static mock of the full screen (open in a browser next to this document). It bakes in the trippy theme's rendered appearance for preview only.
