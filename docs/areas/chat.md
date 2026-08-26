# Chat

The chat tab (design 11a/11b): messages, reactions, event cards, the composer menu, and the
keyboard-docking bottom nav.

Full story: `docs/build-log/2026-08.md` — "A chat message can be taken back", "The chat tab is design
11a/11b", "Getting there surfaces (PR B)".

## Deletion is the only write path

- **Delete is one action reached two ways, chosen by ONE signal.** `PointerService.coarse`
  (`(hover: none) and (pointer: coarse)`) decides both whether the "×" renders and whether the
  long-press is armed, so the two cannot drift into a state with neither — nothing can delete — or
  both, a gesture and a button competing for the same bubble. It asks about the INPUT, not the
  screen: a narrow desktop window keeps hover affordances, a touchscreen laptop counts as a pointer
  device because the mouse is there, and the query is tracked so plugging in a mouse changes the
  answer live.
- **The long-press is armed only on messages the viewer can delete, and that scoping IS the
  select-to-copy protection.** Holding a bubble displaces the browser's own text selection, so the
  gesture exists only where it buys something; everyone else's messages — which you could not
  delete anyway — stay fully selectable. Both directions have specs.
- **It opens the confirm the "×" opens.** One destructive dialog, one copy of the wording about the
  tombstone everyone sees, `appModal`'s focus trap and Esc unchanged.
- **A press that travels more than 10px is a scroll**, and cancelling on that is what stops a flick
  through the conversation raising a delete dialog under the thumb. The directive also refuses
  non-primary and non-left buttons, and suppresses the native callout only while armed so
  right-click still works on a pointer device.
- **Testing note:** the gesture specs use REAL timers, because `jasmine.clock()` leakage is a
  documented hazard here and a 500ms hold costs less than a flaky suite. Dispatch the pointer events
  on the LEAF bubble — an ancestor also matches the message text, and an event dispatched there
  never reaches the directive, which makes every negative assertion pass for the wrong reason.
`chat_messages` had no UPDATE and no DELETE policy at all — the only permanent-by-accident content in
the app. `delete_chat_message()` is now the only way a message changes: soft, archived, tombstoned,
author **or trip organiser**, and system messages resist both (`author_id is null`).

- **`body` is nullable rather than blanked to `''`, as a testing decision.** `db:gen-types` turns it
  into `string | null`, so every render site became a compile error; blanking would have compiled
  everywhere and shipped an empty bubble. A check constraint makes `body is null` mean *exactly*
  "deleted", so the thread renders off one column instead of two that could disagree.
- **The organiser branch reads `is_experience_admin`**, not `created_by`, so all four reportable
  content kinds moderate identically. Note "creator can delete their own idea" elsewhere means the
  row's author, not the trip's.
- **Cleanup in a probe must go through the RPC.** A raw `.delete()` on `chat_messages` is RLS-filtered
  to zero rows and reports success — an e2e draft leaked its probe messages into the seeded chat that
  way. Verify the tombstone by re-read.

## Realtime, and the trap in it

Chat owns a single realtime channel with several bindings. **One binding on an unpublished table
silences the ENTIRE channel** while `subscribe()` still reports `SUBSCRIBED` — so
`chat_message_reactions` was added to `supabase_realtime` in the same migration that created it, and
`scripts/realtime-publication.test.mjs` enforces the rule generally.

Comment stripping is load-bearing in that guard, not hygiene: the second chat binding has a comment
between `.on(` and the literal, so a naive regex undercounts today's bindings.

**A stub matching on event type alone breaks when a second binding of the same type appears.** Two
suites captured the chat_messages INSERT handler by `filter.event === 'INSERT'`, which was correct
while only one INSERT binding existed; the reactions binding silently overwrote the captured
reference. Match on `filter.table` too.

**The store's UPDATE handler must copy every column it can receive.** It once copied only the
itinerary-tombstone columns — correct while a trigger was the only thing that updated a chat message
— so a delete arriving over that channel would have been dropped, leaving every *other* tab showing
the text until reload.

## No optimism, deliberately

`sendMessage()` and `toggleReaction()` write and stop; the UI updates only when realtime returns the
row. One code path, and it is a convention worth keeping. The photo viewer **re-reads after its
write** instead of waiting for realtime — also non-optimistic, just a different code path.
**Nothing in this app paints a reaction locally first**, so neither is precedent for an optimistic
update.

## Event cards

`chat_messages.itinerary_item_id` carries no FK, and its INSERT policy places no constraint on the
column, so "share an event" needed **zero schema change** — the sync/tombstone triggers were already
written expecting a member's own message to link an item.

- **The card's rendering key is `itineraryItemId !== null`**, not `authorId === null`. It reads its
  title and meta from the **resolved `ItineraryItem`**, never from `message.text`; the placeholder
  body a share writes is never displayed.
- **That widening broke something the mock never pictured.** Once a member's own share is tombstoned,
  `text` goes null but a card ignoring `text` kept rendering title, meta and a live Join button
  forever — making the confirm dialog's "everyone will see 'Message deleted'" a lie. The card now
  checks `text === null && itineraryItemId` first and renders a dashed tombstone. System cards never
  reach it, because `delete_chat_message` refuses a null-author row.
- **Resolution failing is a state, not an error.** A plan or item that is removed — or *unshared*,
  which the select policy then hides — stops resolving and the row falls back to its own text, which
  still reads true. One refresh attempt per unresolved id, so a deleted item settles on the pill
  instead of polling.
- **Both footer actions withdraw once the viewer's own plan covers that direction and day**, the
  unique constraint's client mirror.

## The composer

- **The "+" menu collapses to one photo action**, matching the timeline's own precedent: that upload
  input carries no `capture`, so the native picker already offers library-or-camera. It reuses
  `TimelinePhotoStore.uploadPhotos()` verbatim.
- **The announcement is posted only when the batch fully succeeded.** A partial or failed upload says
  nothing — claiming a share that didn't land is worse than silence.
- **`composerFocused` lives on `ExperienceChatStore`**, not a new service, because that store is
  already provided at the shell level for the channel's sake, so the tab (which sets it) and the
  shell (which reads it) share one instance for free.
- **The nav is gated with `@if`, not a CSS class.** An in-flow `shrink-0` flex child has to stop
  occupying layout space for the composer to actually dock down, not merely go invisible in place.
  A `visualViewport` resize listener — the first in this app — measures the real keyboard inset,
  `DestroyRef`-scoped so navigating away cannot strand the nav hidden.

## Blocking

A blocked author's messages are **stored but never rendered**: the store keeps raw `allMessages` and
exposes a filtered `computed()`, so a block lands mid-session with no reload and a realtime arrival
from a blocked author is silently dropped from the view. A live walk proved the channel still
delivered it — the message appeared only after the unblock.

System messages are author-less and therefore pass the block filter by the same rule, which is what
keeps travel and itinerary announcements visible.
