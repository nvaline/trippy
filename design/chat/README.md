# Handoff: Chat tab redesign (options 11a/11b)

## Overview
A redesign of trippy's **chat tab** inside the experience detail screen. The chat gains a compact tab header with a member stack, itinerary handoffs become tappable **event cards** with a Join action, message bubbles gain reaction badges, and the composer is rebuilt around the **shared bottom navigation bar**: at rest the composer sits directly above the tab bar; while typing, the tab bar hides and the composer docks to the keyboard. The two attachment buttons collapse into a single "+" button.

**The bottom navigation bar is part of this screen.** Per the experience-shell redesign (see the 1d handoff), every experience tab renders the shared bottom tab bar — Chat / Timeline / Itinerary / Expenses / More. On this screen **Chat is active**. Mount the shared bar if it already exists; otherwise build it per the 1d spec at the experience-shell level (summarized in section 6).

## About the Design Files
Two static mocks are included — `chat-11a-resting-reference.html` (resting state, tab bar visible) and `chat-11b-typing-reference.html` (typing state, keyboard up, tab bar hidden). They are **design references created in HTML**, not production code. Recreate this design in the trippy codebase's existing environment (Angular + Tailwind), reusing its patterns, data flows, and theme system. Everything the current chat does — grouping, day separators, system messages, deleted messages, reporting, the locked-room privacy note, optimistic sends — must survive.

## Fidelity
**High-fidelity.** The mocks render the app's "trippy" theme. Match layout, sizing, spacing, and hierarchy as described. Critical rule: wherever this document says "primary accent," use the app's standard primary accent (today's indigo) — **never hardcode the gradient colors visible in the mocks**; the trippy theme repaints accents at the stylesheet level, and the other three themes must keep working. Member identity colors come from the existing per-user assignment and are never repainted.

---

## The screen, top to bottom

### 1. Tab header
A slim bar at the top of the tab area:
- Back chevron (muted).
- A two-line block taking the remaining width: "Chat" (~15px bold, near-white) over "«Experience name» · «N» people" (~11px, muted).
- Right: an overlapping stack of member avatars — 26px identity-color initials circles, max two + a "+N" chip, each ringed with the surface color. Tapping the stack opens the existing members list/sheet.

### 2. Message stream
The scrollable conversation, ~20px side padding, newest at the bottom, auto-scrolled to the latest on entry (existing behavior):

- **Day separators:** a centered pill — the day name ("Saturday, Aug 15") in ~11px semibold muted text on a subtle translucent surface.
- **Messages from others** align left: a 28px identity-color initials avatar at the bubble's foot, then the bubble — surface fill with a subtle border, ~16px radius with the corner nearest the avatar tightened (~4px), ~8×12px padding, ~14px text. Consecutive messages from the same sender group: the avatar renders once (spacer thereafter), bubbles stack with a ~2px gap, and one timestamp line closes the group (~11px muted, indented past the avatar). Long-press actions (report, etc.) unchanged.
- **The user's own messages** align right, mirrored: avatar on the right, bubble in the **primary accent fill with white text** (the trippy theme animates it), the bottom-right corner tightened.
- **Reaction badges:** a bubble with reactions shows a small overlapping badge pinned to its bottom corner — a tiny surface-colored pill (border, ~10px text) with the emoji and count ("👍 2"). Tapping it opens the existing reaction picker/toggles; group spacing must leave ~10px clearance below a badged bubble so the badge never clips.
- **System messages** (member joined, etc.): keep the centered translucent pill style.
- **Deleted messages:** keep the italic, dashed-border "Message deleted" bubble.
- **Event cards (new):** when an itinerary event is created or shared into chat (today's "Jake added 'Sunrise hike' to the itinerary" system line), render a centered **event card** instead of the plain pill — ~88% width, surface fill, accent-tinted border, ~14px radius, ~10×12px padding, three parts in a row:
  - A 38px rounded-square calendar icon on an accent-tinted background.
  - A flexible two-line block: event title (~13px semibold) over "«Actor» added · «day, date» · «start» – «end»" (~11px muted).
  - A **Join** pill button (solid primary accent, white ~12px semibold text). Join RSVPs the user to the event optimistically; once joined it becomes a quiet "Going ✓" state (muted text, no fill). Users already attending see "Going ✓" from the start.
  - Tapping the card anywhere else opens the event's detail modal on the itinerary tab.
- The locked-room privacy note ("Only people invited to this experience can see and post here") moves to the **top of the history** (shown when scrolled to the beginning, styled as today) rather than living under the composer.

### 3. Composer — resting state (11a)
A single row pinned above the bottom tab bar, on the surface color with a hairline top border, ~10×16px padding:

- **One "+" button** (38px circle, neutral border, muted plus icon) replacing the old separate attach and camera buttons. Tapping it opens a small attachment menu (photo library, camera, share an event) — the two old actions live inside it.
- The message field: a pill input taking the remaining width ("Message…" placeholder, ~14px). Same character limits and validation as today.
- The send button: a 38px circle in the primary accent fill with a white up-arrow. Disabled (dimmed) when the field is empty; optimistic send with the existing failure/retry treatment.

### 4. Composer — typing state (11b)
When the field focuses and the keyboard rises:

- **The bottom tab bar hides** (it slides away with the keyboard's appearance); the composer docks directly to the top of the keyboard. This is the standard mobile chat pattern — the keyboard's send/enter key and the composer's send button both send.
- The focused field shows the app's focus treatment (accent border ring).
- On blur/keyboard dismiss, the tab bar returns beneath the composer. The message list keeps its scroll position pinned to the bottom through both transitions (no jump).

### 5. Scrolling & unread behavior
- Existing pagination ("load earlier messages" on scroll-up) is unchanged.
- If new messages arrive while scrolled up, keep the existing new-message affordance (or a simple "↓ new messages" chip if none exists — optional).
- The Chat tab's unread dot in the bottom bar clears when the tab is viewed, per the shared-bar spec.

### 6. Bottom navigation bar (shared experience chrome)
The shared five-item bar from the experience-shell redesign — Chat / Timeline / Itinerary / Expenses / More — fixed at the bottom, card surface, hairline top border, safe-area aware:
- **Chat is active:** primary accent icon, bold label, and the short accent underline bar (~16×3px, rounded) beneath.
- Inactive items muted; Expenses keeps its semantic-red attention dot when the user has an outstanding balance. Tap targets ≥44px.
- Build/mount at the experience-shell level, shared by all tabs. On this tab it additionally **hides while the keyboard is open** (section 4).
- The old top pill-tab strip is removed from this tab.

---

## Motion & feel
- Keyboard show/hide: the tab bar and composer move with the platform keyboard animation — no custom timing; the list stays bottom-pinned.
- Bubbles, buttons, and the event card use quick color transitions on press. New messages may fade/slide in subtly if the current implementation already does; add nothing new that loops. Respect the app's reduced-motion gating.

## Data & state summary
- All message data exists: messages with sender, timestamp, grouping, deleted flag, reactions; system events; itinerary events (title, time, attendees, RSVP state) for the event cards; the member roster.
- New derived/UI state: keyboard-open flag (drives tab-bar hide), attachment-menu open state, per-event-card Join in-flight state.
- Send, react, report, delete, pagination flows are unchanged — only entry points and layout moved. The Join action reuses the itinerary RSVP mutation.

## Assets
- No new assets. Icons, avatars, and identity colors are existing app resources.

## Files
- `chat-11a-resting-reference.html` — resting state: stream with an event card, composer above the active-Chat tab bar.
- `chat-11b-typing-reference.html` — typing state: keyboard up, tab bar hidden, composer docked, focused field.
- Both bake in the trippy theme's rendered appearance for preview only.
