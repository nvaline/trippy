# Taking trippy to Android and iOS — an evaluation

**Written:** 2026-08-04, at `fc98669` · **Status:** evaluation only, no decision made

This is a long-term question, so this document is written to be re-read months from now. It measures
the current codebase rather than estimating it, evaluates five routes with their real costs, and —
the part most such documents skip — lists the specific things in *this* app that break on a phone.

## What exists today, measured

| | |
|---|---|
| TypeScript (excl. specs) | 6,687 lines |
| HTML templates | 2,873 lines across 21 files |
| Specs | 1,937 lines, 151 passing |
| Global CSS | 144 lines |
| Components / injectables | 21 / 14 |
| `class="…"` attributes | 492 — Tailwind, everywhere |
| Runtime deps | Angular 20, `@supabase/supabase-js`, Leaflet, RxJS, zone.js |
| Built JS | ~956 kB total, 138 kB initial transfer |

**Web-platform coupling is lighter than expected, and concentrated.** Every use of `localStorage`,
`matchMedia`, `getBoundingClientRect`, `navigator` and `BroadcastChannel` lives in **five files**:

```
src/app/core/theme.service.ts                        5   localStorage + matchMedia
src/app/experiences/shell/experience-detail.component.ts   3   scroll measurement, visibilitychange
src/app/experiences/itinerary/itinerary-tab.component.ts  2
src/app/experiences/shell/experience-detail.store.ts       1
src/app/core/auth.service.ts                         1
```

Plus three `<input type="file" accept="image/*">` sites, two storage buckets (`avatars`, `media`),
and five realtime channel call sites. **The logic layer is portable. The 2,873 lines of Tailwind-ed
HTML are not** — that single fact decides most of what follows.

## The precedent that matters

trippy **was** a NativeScript Android/iOS app. Commit `d4eb189` (2026-07-29, six days ago) pivoted it
to plain Angular web, dropping `App_Resources/`, the platform configs, webpack and hooks, and porting
the UI "from NativeScript XML markup to standard HTML/Tailwind."

Read the numbers on that pivot carefully: it was cheap **because the app was one Welcome screen**.
Going back is not the same move in reverse. Every one of those 21 templates and 492 Tailwind
attributes was written after the pivot. Whatever the mobile route, the question "what happens to the
HTML?" is the question.

## Five routes

### A. Capacitor — wrap the existing app in a native shell — **recommended**

The built web app runs inside a native WebView; native capability arrives through plugins (Camera,
Filesystem, Preferences, Push Notifications, App/deep links, Share, Haptics, StatusBar).

- **Code reuse: ~100%.** Angular, templates, Tailwind, specs, stores all unchanged.
- **Ships to both stores** as a real app with a real icon and push notifications.
- **Effort:** days to a first device build; weeks to something store-quality, and most of that is the
  mobile-specific work listed below rather than Capacitor itself.
- **Costs:** a WebView performance ceiling; scroll momentum, keyboard avoidance and safe-area
  handling all need deliberate attention or it reads as "a website in a box." The scroll-jacked
  header (F-109) is exactly the kind of thing that feels wrong on a phone.

### B. PWA — installable from the browser, no store

- **Effort: 1–2 days** (`@angular/pwa` gives manifest + service worker).
- **No store presence**, which for a trip app shared by a group is a real distribution loss — "search
  the App Store" is how people install things together.
- iOS supports push for home-screen-installed PWAs (16.4+) with caveats, and storage can be evicted.
- **Do this regardless.** It is cheap, it is a prerequisite skill for offline work, and it is the
  fastest way to learn whether the app *feels* right on a phone before committing to a shell.

### C. NativeScript + Angular — the road already abandoned

Shares TypeScript, DI, routing and services. **Does not share templates**: NativeScript markup is not
HTML and Tailwind does not apply. All 21 templates and all styling get rewritten.

- **Genuinely native controls**, unlike a WebView.
- **Effort:** rewrite ~2,873 lines of template plus the entire visual layer.
- You left this six days ago. Returning would mean redoing, at 21 screens, the port that was cheap at
  one screen.

### D. React Native / Expo — best native feel of the cross-platform options

Services and pure logic port (they are plain TypeScript over Supabase). Angular DI, signals, RxJS
patterns, templates, Tailwind and all 151 specs do not.

- Supabase support is solid; Expo covers camera, notifications, secure store and deep links well.
- **Effort: months.** Effectively a rewrite that keeps the schema and the domain knowledge.
- Justified only if mobile becomes *the* product and the web app becomes secondary.

### E. Flutter, or two native apps (Swift + Kotlin)

Zero code reuse; for two native apps, double the work forever. Correct answers for a funded team
with native expertise. Not this project today.

## What actually breaks on a phone

This is the part that costs time, and it is largely independent of which route above is chosen.

### Blocking

1. **Session storage is wrong on mobile.** Supabase persists the session in `localStorage`. Inside a
   WebView that is neither secure nor durable — the OS can clear it. Needs a custom storage adapter
   backed by Capacitor Preferences / SecureStorage. Unchanged and still blocking. (F-127, the
   sign-out residue that made it sharper on a shared device, was fixed 2026-08-03 — with one
   deliberate exemption, `trippy-theme`, now recorded in `ACCEPTED.md`. The *adapter* is the mobile
   work; F-127 was the web half.)
2. **Email links need universal links.** Signup confirmation and password reset still send links. On
   mobile those must deep-link *back into the app*, which means Apple universal links
   (`apple-app-site-association`) and Android app links (`assetlinks.json`) — **both requiring a
   verified domain you control**. The hosting decision (F-118, F-044) therefore blocks mobile too,
   not just web launch.
3. **Offline.** A trip app is used on planes, abroad, and at campsites. The app has *no* offline
   support and Supabase ships no offline sync. This is the strongest product argument for going
   mobile and simultaneously the largest architectural addition — a local store plus reconciliation,
   in any of the five routes.
4. **Background suspension kills realtime.** iOS suspends the app and the WebSocket dies. There is
   one `visibilitychange` listener today (`experience-detail.component.ts:236`). F-111's
   reconnect-backfill fix becomes load-bearing rather than an edge case, and every store needs a
   resume path.

### Expensive, and better handled early

5. **HEIC becomes a certainty, not a possibility.** F-147 (broken thumbnails for HEIC) is marked
   PLAUSIBLE on web. iPhones shoot HEIC **by default** — on iOS this is the common path, not the
   edge case.
6. **Video is promised and absent.** F-140: MVP item 2 says "photo/video", the bucket refuses
   `video/mp4`, the client filters to `image/*`. On a phone, capturing video is an obvious
   expectation; the gap is far more visible than on desktop.
7. **Push notifications stop being optional.** The `notifications` table that nothing reads
   (F-045 area) is a web afterthought. On mobile, push *is* the reason an app stays installed —
   "Sarah added 12 photos", "Dan marked your $40 as paid". This flips from unbuilt nice-to-have to
   the core of the mobile value case, and the table already exists.
8. **Native camera and gallery.** Three `<input type="file">` sites become Camera plugin calls, with
   permission prompts, and the permission-denied state needs designing.
9. **Account deletion is a store requirement, and there is none.** Apple guideline 5.1.1(v) and
   Google Play's data-deletion policy both require an app that supports account creation to offer
   account deletion **in the app**. trippy offers no path at all; the privacy policy answers the
   obligation by asking users to email `privacy@itrippy.net`, which is fine for a website and does
   not satisfy either store. Filed as **F-243**. This belongs in the *blocking* list above rather
   than here on effort grounds — it is a submission gate, not a polish item — and it is listed at
   this position only because it was added after that list was written (2026-08-07, from an
   `ACCEPTED.md` review). It also drags F-162's ~18 undeclared FK on-delete choices in with it: they
   stop being an inventory and become money-integrity decisions the moment a real deletion runs.

10. **App Store review risk on payment links.** `payment-links.ts` deep-links to Venmo, Cash App and
   PayPal. Apple's payment rules target *digital goods sold by the developer*; peer-to-peer
   reimbursement between users is an established pattern (Splitwise ships it). Likely fine, **but
   plan for a reviewer to question it** and have the "these are reimbursements between friends, we
   handle no funds" answer ready. Worth noting `ACCEPTED.md` already documents that trippy handles
   no funds and no credentials — that entry is the argument.
11. **Performance floor.** ~~F-151 — zero secondary indexes, every experience-scoped query a
    sequential scan~~ — **F-151 was fixed 2026-08-04**: the schema now declares 19 indexes, applied to
    both projects. The general point survives and is why this item stays: latency is the dominant
    cost on a mobile network, so any *future* unindexed query shape costs more here than it does on
    a desktop. The concrete complaint is closed.

### Cosmetic but conspicuous

12. **The scroll-jacked header** is the app's largest motion effect and will feel wrong against
    native scroll physics — but **F-109 was fixed 2026-08-07**: under `prefers-reduced-motion` the
    header now collapses in one step and the scroll is no longer intercepted. What remains here is a
    *feel* judgement against native physics for everyone else, not an accessibility gap.
13. **Leaflet in a WebView** works, and the map route is already lazy (~166 kB). Acceptable under
    Capacitor; would be replaced by a native map under D or E.
14. **Touch targets** — F-085 fixed the worst, but a store review and real thumbs will find more.

### Already solved, by accident

**Dropping magic link was the single best thing that happened to a future mobile port**, and it
happened yesterday for unrelated reasons. Email-link sign-in on mobile is genuinely painful: the link
opens a browser, which must hand off to the app, which requires the universal-link infrastructure in
item 2 — for *every sign-in*, not just recovery. Password auth removes that from the daily path
entirely. `docs/auth-roadmap.md`'s Phase 1 retired a mobile blocker without setting out to.

## Recommendation

**Sequence, not a single decision:**

1. **PWA now** (1–2 days). Cheap, reversible, and the fastest honest answer to "does this feel right
   on a phone?" Everything learned carries forward.
2. **Fix the mobile-blocking findings that are already open anyway.** As written this named F-147
   (HEIC), F-140 (video), F-151 (indexes) and F-127 (storage hygiene). **Two of the four are done**
   — F-151 2026-08-04 and F-127 2026-08-03 — so what is left of this step is **F-147** and
   **F-140**, plus **F-243** (account deletion), which was not known when this was written and is a
   store gate rather than a nicety. Each is on the backlog for web reasons; each is worse on mobile.
   Still free progress that needs no mobile decision.
3. ~~**Make the hosting decision.**~~ **Done 2026-08-04**: `itrippy.net` is live, and
   `public/_headers` already carries the `/.well-known/apple-app-site-association` content-type rule
   universal links will need, inert until an app exists. This step gated F-118 and F-044, both since
   closed. What it does *not* yet gate-open is the deep-link work itself — no `assetlinks.json`, no
   association file content, and per the loopback entry in `ACCEPTED.md` a Capacitor build's default
   `localhost` origin is **rejected** by production's redirect boundary (measured), so email links
   back into the app remain unsolved.
4. **Then Capacitor**, if and when store presence is the goal. By then the app is a PWA with a
   storage adapter, native-friendly media handling and a real origin — and Capacitor becomes a shell
   over a codebase that is already ready, rather than a rescue.
5. **Push notifications and offline** are the two genuinely large additions. Sequence them by which
   one users ask for first; push is far cheaper and the table already exists.

**Do not** revisit NativeScript (C) or start a React Native rewrite (D) at this size and staffing.
Both trade a working 21-screen app for a rewrite, and the thing that makes trippy valuable — the
schema, the RLS policies, the expense math, the audit trail of 162 findings — lives in layers that a
WebView keeps for free.

## What this evaluation did not do

- **No prototype was built.** No Capacitor build was attempted, so the WebView performance claim is
  reasoning, not measurement. A one-day spike would settle it and should precede any commitment.
- **No store-policy review.** Item 9 is a flag, not legal advice.
- **Capacitor plugin specifics are not pinned to a version**, and that ecosystem moves; verify plugin
  names and capabilities against current docs before planning work from this document.
- **Cost and quota implications are unmodelled** — the scale lane has never run, and mobile photo
  and video volume would land squarely on Supabase storage and egress.
