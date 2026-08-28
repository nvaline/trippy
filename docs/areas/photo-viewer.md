# The photo viewer

`src/app/experiences/photo/photo-detail.component.{ts,html}` — the immersive full-bleed viewer (design
1i), paging **vertically** between a trip's photos.

Full story: `docs/build-log/2026-08.md`, "The photo detail screen is an immersive viewer" and "The
photo viewer pages VERTICALLY".

## The route is the single source of truth

- **The pager must be parked on the active slide by EVERY entry path, not just the warm one**
  (F-332). The viewer mounts the whole sequence and scrolls to the active photo; a path that
  forgets to scroll leaves the track on slide 0, which is not the active slide and therefore has
  no signed still (the preloader covers `active-1/active/active+1` only). The result is a blank
  screen with **no error**, because nothing failed — and it looks like "only the first photo
  works", since index 0 needs no scroll. Sync AFTER the sequence loads: `activeIndex` derives from
  it, so syncing earlier scrolls confidently to zero.
`activeIndex` derives from `photoId()`, which only the paramMap subscription writes. The gesture is
an *input* to the route, never a parallel state.

A separate index signal owned by the scroll handler was rejected deliberately: it diverges the
moment a resolver is slow, a browser Back arrives, or a block reshapes the sequence — and then
"which photo am I looking at" has two answers.

**`replaceUrl: true` on every in-sequence move** (swipes, arrows, both chevrons). Twenty swipes must
not mean twenty presses of Back to leave a gallery; Back still means "leave the viewer".

## The numbers that matter

- **`PAGER_SNAP_TOLERANCE_PX = 2`** is the smallest and most important constant here. `Math.round`
  alone flips at the halfway point *mid-drag*, firing a navigation and four requests while the
  finger is still moving. Gating on "parked on a snap point" fires exactly once, on settle — no
  timer, no debounce, no `scrollend`.
- **`showsStill` covers `activeIndex ± 1` inclusive.** Between the route changing and `loadPhoto()`
  resolving, the incoming slide shows the full-resolution still it was already displaying as a
  neighbour — byte-identical URL, so the swap is invisible. Narrowing it to `=== 1` blanks the
  screen for one round trip; a mutation run caught exactly that.

## Per-photo budgets, not per-visit booleans

`repairAttempted` is a `Set<string>` and `unplayableVideoIds` a set. With three slides mounted, one
shared budget lets the first slide to error spend every other slide's repair, and carries a video's
"can't play" verdict to the next video the user swipes to.

The repair budget is also **the detection mechanism**: `MediaError.code` reports
`SRC_NOT_SUPPORTED` both for a missing decoder and for a source that would not load, so the codes
cannot separate them — but an error that survives a freshly re-signed URL was never about the URL.

## The vertical axis

- **`overscroll-y-contain` is load-bearing**, not tidiness. On the old horizontal axis it stopped a
  flick past the last photo becoming a browser back-navigation. On this axis, an unconstrained pull
  past the FIRST photo chains to the document and Chrome on Android turns it into
  **pull-to-refresh**, reloading the app out from under someone looking at a picture.
- **`preventDefault` on the arrow keys went from tidy to necessary.** The track IS a vertical scroll
  container, so Up/Down would scroll it natively *as well as* through the handler — one press, two
  slides. Left/Right are kept as aliases; removing a working path costs a user something.
- **The chevrons stay** even though a mouse wheel now scrolls this axis. They are the only *visible*
  affordance, and they are real `<a href>`s that work with JS off, which no gesture does.
- **The sheet and the pager are separated by where a drag STARTS**, not by direction — the sheet is
  a z-30 sibling of the track, not a descendant. The `Math.abs(dy) <= Math.abs(dx)` dominance test
  survives, but its original reason ("a mostly-horizontal drag is someone reaching for the pager")
  is now false; what it still earns is a threshold, so an idle wobble on a tap cannot toggle a
  detent.

## Three guards hardcode this file path

This is why nothing here was extracted into a sub-component:

- `signed-url-ttl.test.mjs` wants `(error)="…repair…"` in `photo-detail.component.html`, so the
  handler must keep a name starting `repair`.
- `form-contract.test.mjs` registers that exact path **three times** — the file must keep exactly 3
  `<form>` tags. Fewer trips `overRegistered`; more trips the unregistered check.
- `write-error-policy.test.mjs` would pull four bare `"Try again."` strings into scope if a
  `.store.ts` appeared here mid-refactor.

**Every `<img>` site needs its own `(error)` repair binding** — the TTL guard is satisfied by ONE
match per template, so a new tile variant missing it ships thumbnails that silently break at the
one-hour TTL. Only a behavioural spec catches that.

## Deliberate non-obvious choices

- **The comment sheet is NOT an `appModal`.** `ModalDirective` hard-sets `role="dialog"
  aria-modal="true"`, which on a permanently visible peek sheet would tell a screen reader the rest
  of the page is inert. The overflow menu and reaction picker *are* modals.
- **The reactions row reverses F-141 deliberately** — chips only for emoji someone used, plus a "+"
  opening all six. Six permanent chips floating over a photo is clutter. A spec says so, so a future
  restoration has to argue with it.
- **The sequence query is block-filtered and `.limit()`ed.** Before design 1i it was neither: Next
  could walk into a blocked uploader's photo (landing on a privacy dead end), and it was silently
  subject to PostgREST's 1000-row cap. The counter now says `1000+` rather than claiming a total it
  never measured.

## What automation cannot check here

The swipe gesture itself — a synthetic touch cannot drive native scroll-snap — and anything
rAF-driven, including `scrollTo({behavior:'smooth'})`, because this surface renders the tab
occluded and produces no animation frames. The wheel path goes through the compositor and *is*
drivable.
