# trippy playstore audit — 2026-08-11

**Auditor:** trippy-playstore-auditor · **Mode:** full (inaugural run for this lane)
**Commit:** `463cb25` · **Verified by execution:** repo inventory (`public/`, `src/index.html`,
`src/assets/images/`, `package.json`, `angular.json` — measured, not recalled); live-origin GETs of
`/manifest.webmanifest`, `/.well-known/assetlinks.json`, `/.well-known/apple-app-site-association`,
`/privacy`, `/terms`; MX/TXT lookups for `itrippy.net` against the local resolver **and** `8.8.8.8`;
eight Play/Chrome/Capacitor policy pages fetched today (each carries its URL and this date). The
toolchain (`lint`/`test:ci`/build) was not run: nothing in this lane consumes it, and the 2026-08-11
numbers in `CLAUDE.md` are hours old.

## Summary

There is no Android channel and no decision to build one, so almost everything here is `INFO` by
design — the store artifacts that are missing are missing because the road has not been taken, and
that is a fact, not a defect. Two things are not `INFO`. First, **the published privacy contact is a
dead mailbox**: `itrippy.net` has **no MX record**, so `privacy@itrippy.net` — the address the live
privacy policy and terms name four times as the data-export path and the deletion path for anyone
who cannot sign in — cannot receive mail. That is a live website obligation, unmet today, store or
no store (F-270, HIGH). Second, Play's UGC policy requires in-app report functionality even for
private-group apps, and trippy — photos, video, comments, chat, ideas — has **no way to report
anything or anyone**, which is the one store gate that is product engineering rather than paperwork
(F-271, MEDIUM). The packaging recommendation, re-derived rather than inherited: **TWA first,
Capacitor second** — both of the measured Capacitor blockers (the auth redirect boundary rejecting
the `localhost` origin, and the CSP not existing inside a WebView) vanish under a TWA, because a TWA
*is* the live site with its real headers.

## Verification run

What was executed, with results:

```
ls public/                          → _headers, _redirects only (no manifest, no .well-known/, no robots.txt)
ls android capacitor.config.*       → none exist
grep @angular/pwa|@capacitor pkg    → no matches; no serviceWorker key in angular.json
src/index.html                      → icons declared: 32, 64, 180px; no <link rel="manifest">
src/assets/images/                  → largest icon 256px (45,653 B); no 192px, no 512px
scripts/asset-weight.test.mjs       → MAX_BYTES = 64*1024 per file, EXEMPT map exists
payment-links.ts                    → all three providers are https: URLs, no custom schemes
grep report|block|mute|flag src/app → zero UI affordances (all hits are CSS `block` classes)

GET https://itrippy.net/manifest.webmanifest          → 200 text/html 4,381 B (SPA shell)
GET https://itrippy.net/.well-known/assetlinks.json   → 200 text/html 4,381 B (SPA shell)
GET https://itrippy.net/.well-known/apple-app-site-association → 200 application/json, shell body (F-194, unchanged)
GET https://itrippy.net/privacy , /terms              → 200 text/html each

nslookup -type=MX itrippy.net (local resolver AND 8.8.8.8) → SOA only: NO MX RECORDS
nslookup -type=TXT itrippy.net → "v=spf1 include:amazonses.com ~all" (sending half only)
```

Ledger discipline note (conventions rule 6): the index is ~83k tokens; I read the header, the full
F-137–F-180 and F-242–F-269 ranges, and grepped the remainder for this lane's subjects (manifest,
store, PWA, Capacitor, UGC, icons, push, offline). That is a targeted read, not a full one, and is
declared here as the conventions require.

## Findings

### HIGH

#### H1. `privacy@itrippy.net` cannot receive mail — the live legal pages' only contact route is a dead mailbox  ·  F-270
- **Where:** DNS for `itrippy.net` (no MX record); `src/app/legal/privacy.component.html:15,117`,
  `src/app/legal/terms.component.html:17,89` (four `mailto:privacy@itrippy.net` links, live on the
  production origin — both pages measured 200 today)
- **Evidence:** `nslookup -type=MX itrippy.net` returns **SOA only — no MX records** — against both
  the local resolver and `8.8.8.8` (measured 2026-08-11). With no MX, delivery falls back (RFC 5321
  implicit MX) to the apex A record, which is Netlify's web edge and does not accept SMTP; mail to
  any `@itrippy.net` address bounces. The TXT record shows SPF for Amazon SES — the *sending* half
  (Resend, F-166) works; nothing was ever built to *receive*. This is exactly the pending item
  F-172's own fixed row recorded on 2026-08-06 (*"the `privacy@itrippy.net` forward still needs
  creating at Squarespace"*) — nothing in `audit/` since records it done, and the DNS says it was not.
- **Why it matters:** the privacy policy names this address as the data-export path and as the
  account-deletion path for a user who cannot sign in; the terms name it as the contact for
  everything. A user exercising a privacy right today gets a bounce — an obligation trippy already
  carries **as a website**, which is the one category this lane grades HIGH. It also sits directly
  under a Play gate: the account-deletion policy (URL in the gate table) requires a **"functional"**
  web resource where deletion can be requested *without going back to the app*, and trippy's web
  resource routes signed-out requesters to this mailbox. `docs/auth-roadmap.md` D2's hosted-policy
  condition silently re-opens too.
- **Fix sketch:** create the forward (Squarespace email forwarding or any MX-backed mailbox for
  the domain), then **send a real test mail and see it arrive** — DNS presence is not delivery.
  No repo change needed unless the address changes, in which case both legal pages and
  `ACCEPTED.md`'s deletion entry move in the same commit.
- **Confidence:** CONFIRMED (MX absence measured on two resolvers; the bounce consequence is
  RFC-level inference from measured facts, labelled as such)
- **Effort:** S

### MEDIUM

#### M1. No way to report content or users exists anywhere in the app — the one Play gate that is product engineering  ·  F-271
- **Where:** absence across `src/app/**` (grep for report/block/mute/flag affordances returns only
  CSS `block` classes); UGC surfaces: media timeline, comments, chat, ideas, avatars, display names
- **Evidence:** Play's UGC policy — fetched 2026-08-11,
  `https://support.google.com/googleplay/android-developer/answer/9876937` — requires apps serving
  *"a specified set of users through means such as user verification"* (an invite-only private group
  is that) to *"provide in-app functionality to report content and users"*; for publicly accessible
  UGC it additionally requires blocking. Trippy hosts six kinds of UGC and offers no report
  affordance, no block, no mute — and the only escalation route it does offer is the mailbox F-270
  just measured as dead. Terms acceptance before UGC creation is arguably met (signup carries an
  agree-to-terms line, F-172), so the report mechanism is the whole gap.
- **Why it matters:** every other store gate is paperwork, money, or configuration; this one is
  schema + RLS + UI + an operator workflow (a report has to *go* somewhere someone reads). Graded
  MEDIUM per this lane's calibration — deferral forces real feature work on shipped surfaces, and it
  has standalone web value today: a member of a group has no recourse against abusive content except
  an email address that bounces. The privacy of invite-only groups mitigates the *likelihood* but
  does not exempt the obligation, and Play's reviewer will not weigh the mitigation.
- **Fix sketch:** smallest compliant shape: a `content_reports` table (reporter, target
  table/id, reason, created_at) with insert-only RLS in F-180's `client_reports` mould, a "Report"
  item on the existing photo/comment/chat overflow affordances, and a notification to the
  experience owner plus the operator. Blocking can wait until the public-UGC clause applies (it
  does not today). This is a *decision to take before the store road*, not urgent web work.
- **Confidence:** CONFIRMED (policy fetched and quoted; absence grepped at HEAD)
- **Effort:** M–L

### INFO

The whole of this section is strategy for a road not yet taken. Nothing in it is a defect in the
working product, and nothing in it should be graded up until the owner decides trippy is going to a
store.

#### I1. Packaging, re-derived: TWA is the cheaper first listing; Capacitor remains the right second move  ·  F-272
- **Where:** decision record; `docs/mobile-evaluation.md` (prior art), `audit/ACCEPTED.md` (the
  loopback/Capacitor addendum and the Nominatim/CSP addendum)
- **Evidence and reasoning:** the prior art recommends "PWA first, then Capacitor once store
  presence is wanted" — written before two things were *measured*. (1) Production's redirect
  boundary **rejects** hostname-`localhost`, which is a Capacitor build's default origin
  (`ACCEPTED.md`, measured 2026-08-07); fixing that means widening the production allow-list, a
  security decision. (2) `public/_headers` is a Netlify response header — a WebView loading bundled
  assets receives **no CSP at all** (`ACCEPTED.md`), so Capacitor means re-establishing the entire
  header posture in another mechanism. A **TWA has neither problem by construction**: the app *is*
  `https://itrippy.net`, served by Netlify with its real headers, on the origin the auth boundary
  already accepts, with session storage in the browser profile rather than a WebView's evictable
  store. Web push works in Chrome on Android — including inside a TWA — so "the reason an app stays
  installed" does not require a native shell for the Play listing (it does for iOS, which is not
  this lane). What TWA costs: the app must genuinely be an installable PWA (F-249's manifest plus a
  service worker), `assetlinks.json` must be served as a real file (F-194's class) carrying the
  **Play App Signing** certificate fingerprint — note the signing key Google holds, not a local
  debug key, which the Chrome docs call the common verification failure
  (`https://developer.chrome.com/docs/android/trusted-web-activity/quick-start`, fetched
  2026-08-11) — and native capability is out of reach. **What would change this recommendation:**
  offline support or native camera becoming goals (Capacitor); wanting store releases decoupled
  from web deploys (a TWA updates the instant the site does — also a *loss* of release gating);
  or Play's TWA quality bar (the one `unknown` row in the gate table) demanding offline behaviour
  the app lacks. Capacitor 8 pins target SDK 36
  (`https://capacitorjs.com/docs/android/setting-target-sdk`, fetched 2026-08-11), so the API gate
  is satisfied on that route too when its day comes.
- **Confidence:** CONFIRMED for every measured input; the recommendation itself is judgement
- **Effort:** n/a (decision)

#### I2. The submission-gate inventory: what the road costs, and which gate dominates the calendar  ·  F-273
- **Where:** the gate table below; repo prerequisites measured this run
- **Evidence:** each gate in the table carries its URL and today's fetch date. The four points worth
  lifting out: **(1) the calendar is dominated by the closed-testing rule** — a personal developer
  account created now must have **12 testers opted in continuously for 14 days** before it can
  apply for production
  (`https://support.google.com/googleplay/android-developer/answer/14151465`, fetched 2026-08-11),
  and production's database held 50 rows across 26 tables on 2026-08-10, i.e. trippy does not
  currently *have* twelve users to recruit — tester recruitment starts before any build work
  matters. **(2) The target API gate is "now":** new apps must target **API 36 from 2026-08-31**
  (extension to 2026-11-01;
  `https://support.google.com/googleplay/android-developer/answer/11926878`, fetched 2026-08-11) —
  satisfied by current Capacitor 8; Bubblewrap's current target SDK is **unverified** this run.
  **(3) The identity trio is immutable at first publish:** no `applicationId` exists anywhere, no
  Android `versionCode` scheme (`package.json` is `1.0.0` with no monotonic integer counterpart),
  and the signing decision (Play App Signing: Google-generated vs uploaded key) is unmade — all
  cheap today, unchangeable after the first release; the keystore/upload-key custody is
  security's, noted in handoffs. **(4) One real repo interaction:** an installable manifest needs a
  512px icon, and `scripts/asset-weight.test.mjs` caps shipped files at **64 kB** — the existing
  256px icon is already 45,653 B, so a 512px PNG will exceed the cap and needs an `EXEMPT` entry
  with its reason (the mechanism exists and documents itself), or the icon lives outside the two
  walked directories. Cash cost of the whole road: **$25 one-time**
  (`https://support.google.com/googleplay/android-developer/answer/6112435`, fetched 2026-08-11)
  plus person-time; listing assets (512px icon, 1024×500 feature graphic, ≥2 screenshots, 80-char
  short description — `answer/9866151`, fetched 2026-08-11) are console uploads, not repo files.
  **What is worth doing with no store decision at all:** F-270's mailbox (obligatory anyway),
  F-249's manifest and icons (the stated PWA goal), real files under `/.well-known/` (F-194), and
  the F-271 decision. Everything else on the road is worthless unless the road is walked, and is
  labelled so.
- **Confidence:** CONFIRMED for each fetched gate; the two unverified sub-claims are named in the
  table
- **Effort:** n/a (inventory)

## The submission gate table

"trippy today" is met / unmet / partial / unknown. `unknown` means *could not verify*, and is not
laundered into unmet. All fetches 2026-08-11.

| gate | what Play requires (URL, fetched) | trippy today | evidence | blocks submission? | cost to close |
|---|---|---|---|---|---|
| Developer account | US$25 one-time fee; government-ID + credit-card identity verification (`support.google.com/googleplay/android-developer/answer/6112435`) | unmet | no account exists (correctly — this lane is read-only) | yes | $25 + days of verification lead time |
| Closed testing (new personal accounts) | accounts created after 2023-11-13: **12 testers opted in, 14 continuous days**, before applying for production (`…/answer/14151465`) | unmet | no account, no app — and ~a handful of production users to recruit from (50 DB rows total, 2026-08-10 backup manifest) | yes — gates production access | ≥14 days elapsed + recruiting 12 people; **the calendar-dominant gate** |
| Artifact format | AAB via Play App Signing; 200 MB compressed-download ceiling (`…/answer/9859152`) | unmet | no `android/`, no `capacitor.config.*`, no `@capacitor`/`@angular/pwa` deps (measured) | yes | days via either packaging route |
| Target API level | new apps target **API 36** from 2026-08-31; extension available to 2026-11-01 (`…/answer/11926878`) | unmet (by absence; satisfiable) | Capacitor 8 pins target SDK 36 (`capacitorjs.com/docs/android/setting-target-sdk`); **Bubblewrap's current target: unverified** | yes, from 2026-08-31 | included in packaging work if tooling is current |
| Privacy policy URL | required for apps handling personal data; linked on the listing **and in-app**; active URL covering the app (`…/answer/9859455`) | **met** | `/privacy` live 200 (measured today), linked in-app from welcome/login/signup/profile; F-172 (cited, fixed) | no | none |
| Account deletion — in-app | intuitive, prominent in-app deletion of account + data (`…/answer/13327111`) | **met** | F-243 (cited, fixed): `delete_my_account()`, flow at `profile.component.html:327-380`, e2e 12/12 | no | none |
| Account deletion — web link | a **"functional"** web resource to request deletion **without returning to the app** (`…/answer/13327111`) | partial | the page exists and routes in-app users correctly, but the signed-out route is `privacy@itrippy.net` — **which cannot receive mail (F-270)** | yes, until F-270 closes | S — create + test the mailbox |
| Data safety form | mandatory declarations of collection/sharing/security; enforcement on discrepancies (`…/answer/10787469`) | unmet | console task; the content is ready-made from the privacy policy's disclosures (Supabase/Netlify/Resend/OSM egress, funnel counters) | yes | hours — accuracy matters more than effort |
| Content rating | questionnaire mandatory for new submissions (`…/answer/9859655`) | unmet | console task | yes | hours |
| UGC policy | terms acceptance before UGC + moderation + **in-app report of content and users** (private-group clause) (`…/answer/9876937`) | unmet | F-271: no report/block/mute affordance anywhere (grepped); terms-at-signup arguably covers the acceptance clause | yes | M–L — the one product-engineering gate |
| Payments policy | Play Billing for digital goods sold in-app; **"peer-to-peer payments"** explicitly outside scope (`…/answer/9858738`) | **met** | `payment-links.ts`: all three providers are `https:` `<a href>` navigations between users; no funds, credentials, or API (read today; `ACCEPTED.md` holds the reviewer answer) | no | none — keep the Scope line true |
| Store listing assets | 512×512 32-bit PNG icon ≤1 MB; 1024×500 feature graphic; ≥2 screenshots; 80-char short description (`…/answer/9866151`) | unmet | nothing exists; largest repo icon is 256px/45,653 B; note the 64 kB asset-weight interaction (I2) for any *shipped* 512px manifest icon | yes | days — LOW-class artifacts |
| Digital Asset Links | `/.well-known/assetlinks.json` served as a real file, carrying the **Play App Signing** cert fingerprint; verification failure = browser chrome in a TWA (`developer.chrome.com/docs/android/trusted-web-activity/quick-start`) | unmet | measured today: the path answers 200 `text/html` with the SPA shell (F-194's class, cited) | yes for TWA; listing-quality for Capacitor app-links | S once the signing cert exists (the fingerprint cannot exist before Play App Signing does) |
| Installable PWA (TWA route) | Bubblewrap generates the project from the Web Manifest (same URL as above) | unmet | F-249 (cited, marketing's row): no manifest, no service worker, no 192/512px icons | yes, for the TWA route | 1–2 days (prior art's estimate; serves the stated PWA goal regardless) |
| TWA quality criteria beyond DAL | whatever Play/Chrome currently require of a listed TWA beyond verification (offline behaviour, load quality) | **unknown** | could not verify the current criteria this run; the quick-start does not enumerate them | unknown | unknown — fetch before committing to the TWA route |

**Count: met 3 · partial 1 · unmet 10 · unknown 1.**

## Review risk, specific to this app (Pass 4)

- **Payment deep-links: survives, on fetched policy.** The payments policy places "peer-to-peer
  payments" outside Play Billing's scope (URL above), and trippy's links are pure `https:` profile
  and payment URLs between users — the `ACCEPTED.md` Scope line is the reviewer answer, verbatim.
  One refinement to that entry's mobile addendum: it warns about `LSApplicationQueriesSchemes` /
  `<queries>` for custom schemes, but `payment-links.ts` uses **no custom schemes** — `https:` VIEW
  intents need no package-visibility declaration on Android, so the silent-failure risk it forecast
  does not apply to the current link shapes (worst case is the provider's website opening instead of
  its app). Not re-litigated; noted for whoever next reads that entry.
- **UGC without a report path** is the stop-the-review item — F-271.
- **The deletion web-link route** dead-ends in F-270's mailbox — a reviewer who reads the privacy
  page's signed-out route and tests it finds a bounce.
- **Permissions:** a TWA requests none of its own; a Capacitor shell should also request none at
  MVP (uploads use the file picker, the map uses typed text, `Permissions-Policy` on the web app
  already denies camera/geolocation). Any permission a wrapped build adds must map to a visible
  feature or it is a Data-safety-form discrepancy.
- **F-265 (cited, feature's row):** an iPhone HEVC `.mov` can upload and be a dead player for other
  viewers — a plausible reviewer-visible defect if review devices open a seeded group. Mitigated by
  the uploader warning; worth a pre-submission check with the review track's demo content.
- **Name collision (cited, F-252, marketing's row):** two Travel-category apps named "Trippy"
  already sit in the stores; the listing channel is confusing at best, and impersonation-adjacent
  review friction is conceivable. Priced in marketing's row; not re-filed.

## Sequence and cost (Pass 5)

Worth doing now, store decision or none: **F-270** (hours, obligatory anyway) → **F-249** manifest +
icons (1–2 days, the stated PWA step) → real `/.well-known/` files (F-194, one deploy) → decide
**F-271**'s report affordance (product work with web value). Worth doing only if the road is taken,
in dependency order: console account + identity verification ($25, days) → **start recruiting the
12 testers immediately** (the 14-day clock is the critical path) → packaging build (TWA: Bubblewrap
over the manifest; fingerprint → `assetlinks.json`) → Data safety + content rating + listing assets
(days) → closed test → production application. Elapsed floor is roughly **three weeks**, set by
verification plus the 14-day tester window, not by engineering.

## Regression pass

Inaugural run — no `fixed` rows exist in lane `playstore`. Adjacent fixed rows this lane depends on
were re-verified rather than trusted: F-172 (`/privacy`, `/terms` live 200 today), F-243 (in-app
deletion flow present at `profile.component.html:327-380`; privacy page routes to it). F-140/F-147
cited from the ledger, not re-executed.

## Handoffs

- **security** — F-194 re-measured today, unchanged (shell body now 4,381 B); it becomes
  load-bearing the day a TWA route starts, and `assetlinks.json` is squarely its class. The future
  signing keystore / upload-key custody and any CI secret a build pipeline holds are also its.
- **production** — F-270's fix is an ops task (Squarespace forward or mailbox + a delivered test
  mail); the no-MX posture also intersects F-168's deliverability work (a domain that sends but
  cannot receive is also DMARC-less — its area).
- **marketing** — F-249 gains a second dependent: the manifest now also gates the TWA store route,
  not just the PWA install channel. One line for its owner to fold in if they agree.
- **feature** — F-271's fix sketch, if adopted, is a product feature with web value; the report
  affordance belongs on surfaces it owns.
- **monetization** — nothing new; Play's fee structure is already in F-260.

## Since the last report

First report in this lane. Filed F-270 (HIGH), F-271 (MEDIUM), F-272 (INFO), F-273 (INFO). Nothing
regressed; nothing was inherited.

---

## Update, 2026-08-11 (same day)

**The UGC gate moved `unmet` → `met`.** F-271 shipped: `content_reports`, a report sheet, and five call sites (photo/video, comment, chat message, idea, member). Blocking remains deliberately unbuilt — Play requires it only for public UGC, and leaving a trip is the member's own immediate remedy. Gate tally is now **met 4, partial 1, unmet 9, unknown 1**.
