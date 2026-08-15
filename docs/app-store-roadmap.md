# Apple App Store roadmap

**Tracked HERE, not in the audit ledger** — the sibling of `docs/play-store-roadmap.md`, same
contract: items carry `AS-nn` ids and a Status column, updated in place and dated. The auditors
report defects in what exists; this tracks a road being built.

**The code side has its own design document: `docs/ios-technical-plan.md`** (2026-08-15) —
file-level designs, the constraint map against existing machinery (the `emailRedirectTo`
origin-pinning being the finding that shapes the auth design), and wave sequencing for every
`AS-nn` that is engineering. Execute from there; track status here.

**Researched 2026-08-15.** Every policy claim was fetched that day from the cited URL, not
recalled. Apple moves its review guidelines and SDK mandates on its own schedule — re-verify dated
claims before acting if months have passed. Prior art: `docs/mobile-evaluation.md` (PWA → Capacitor
sequence; stale on finding statuses, sound on reasoning) and `audit/ACCEPTED.md`'s two Capacitor
addenda, which measured the exact blockers this road must clear.

---

## How this road differs from the Play road

The two roads share assets (demo account, listing art, the name decision) but have **opposite
shapes**:

- **Play's calendar is gated, Apple's is engineered.** Play imposes a 12-tester/14-day clock;
  TestFlight imposes no minimum testing at all (internal testing is instant, external Beta App
  Review runs ~1–7 days). Apple's long pole is *product work* — the two gates below.
- **There is no TWA equivalent.** Apple offers no "your listing is your website" route, so the
  Capacitor blockers `ACCEPTED.md` measured — production's auth boundary rejecting a
  `localhost` origin, and the CSP not existing inside a WebView — stop being avoidable and become
  engineering items (AS-20, AS-21).
- **Two guidelines demand product work Play did not:**
  1. **Guideline 1.2 requires user blocking, unconditionally**, for UGC apps: *"the ability to
     block abusive users from the service"* alongside filtering, reporting (have it, F-271) and
     published contact info (have it) — fetched 2026-08-15,
     `developer.apple.com/app-store/review/guidelines/`. Play required blocking only for public
     UGC; Apple makes no such distinction. **This is the iOS road's F-271** (AS-10).
  2. **Guideline 4.2 (minimum functionality)**: *"features, content, and UI that elevate it beyond
     a repackaged website."* A Capacitor shell around the live site is the classic 4.2 rejection.
     The honest answer is shipping native value in v1 — push notifications being both the
     strongest reviewer signal and the thing `CLAUDE.md` already calls "the reason an app stays
     installed" (AS-11, D-A4).
- **Money and identity:** US$99/**year** (vs Play's $25 once); an individual account displays the
  **legal name as the seller** on every listing (fetched 2026-08-15,
  `developer.apple.com/programs/enroll/`); organizations need a D-U-N-S number.
- **The SDK mandate is already in force:** since 2026-04-28, submissions must be built with
  **Xcode 26 / iOS 26 SDK** (`developer.apple.com/news/upcoming-requirements/`). Capacitor 8
  requires Xcode 26.0+ and supports iOS 15+ deployment (`capacitorjs.com/docs/ios`), so the
  toolchain aligns — but Xcode 26 needs **macOS Sequoia 15.6+ on the Mac** (AS-02).

## What already stands (shared with the Play road)

| gate | how it's met |
|---|---|
| Account deletion in-app (5.1.1(v)) | F-243; guideline text fetched 2026-08-15 — in-app deletion for any app with account creation. Met |
| Privacy policy URL + contact info | `/privacy`, `/terms`, working `privacy@`/`support@itrippy.net` |
| UGC reporting + moderation + terms-at-signup | F-271 report sheet, F-144 organiser moderation — and since 2026-08-15 the *blocking* clause too (AS-10, done). All of guideline 1.2's named capabilities now exist |
| Payments (3.1.1/3.1.3) | trippy sells nothing in-app; expense deep links are reimbursement navigation between users, not purchases. `ACCEPTED.md`'s Scope line remains the reviewer answer |
| Sign in with Apple (4.8) | **Exempt today**: the exemption covers apps exclusively using their own account system — trippy is email+password only. Tripwire: any third-party login (Google is on the auth roadmap) triggers the 4.8 requirement |
| Demo review account | Same asset as the Play road's PS-12 — Apple's App Review Information wants working credentials too; build once, maintain for both stores |

## Decisions

| id | decision | recommendation | status |
|---|---|---|---|
| D-A1 | Packaging | **Capacitor 8** — the only store route on iOS; also positions Android's eventual native needs (F-272 named it the right second move there) | open |
| D-A2 | Account type | Individual ($99/yr, legal name displayed as seller) vs organization (D-U-N-S, entity name). Same trade as Play's D-2 — decide both together | open |
| D-A3 | Listing name | Shared with Play D-3 — the "Trippy" collisions exist on the App Store too (F-252). One name, both stores | open |
| D-A4 | **Native value for 4.2 — ship push in v1?** | Recommended yes: the notifications *table and triggers* exist (F-143); what's missing is delivery — APNs via a Capacitor plugin plus a sender (an Edge Function over the existing notification inserts, the storage-sweep pattern). It is the strongest 4.2 answer, and it is real product value, not reviewer theater. The alternative — haptics/share/picker garnish — risks a 4.2 bounce | open |
| D-A5 | iPhone-only vs +iPad at v1 | iPhone-only trims the screenshot/QA matrix; the responsive layout likely works on iPad, but every supported form factor is review surface. Recommend iPhone-only first | open |
| D-A6 | What "block" means in trippy | **Decided 2026-08-15, and it diverges from the recommendation in two measured ways.** A directed `user_blocks` table (blocker→blocked, silent — the blocked party's view is unchanged, because hiding a blocked member's expense splits would corrupt what every other member owes, F-293's arithmetic). Filtering is **client-side at the stores' computed seams**, deliberately not RLS: the data is already private-group scoped, the blocker's goal is not-seeing, and the tradeoff is recorded in the schema comment plus pinned by an e2e assertion so a security pass finds a decision, not a surprise. Hidden: chat, photos, comments, ideas, friend requests, invites. Visible on purpose: itinerary, shopping, expenses, roster | decided |

## Phase 0 — account + environment (owner; start alongside product work)

| id | item | detail | who | status |
|---|---|---|---|---|
| AS-01 | Enroll in the Apple Developer Program | $99/yr; two-factor Apple Account; legal name exactly (aliases delay approval); individual verification typically days | Nick | todo |
| AS-02 | Mac toolchain | Xcode 26 (mandatory for submission since 2026-04-28) needs **macOS Sequoia 15.6+** — check the Mac's OS version first; install Xcode 26 + CocoaPods. An iPhone for real-device testing strongly recommended (simulator hides camera/keyboard/push behavior) | Nick | todo |
| AS-03 | EU trader declaration | Required for **every** developer since 2025-02-17, even without EU distribution intent; non-trader is the likely honest answer for a hobbyist with no app income (EU customers then see a consumer-rights notice). Apps without a declared status are removed in the EU (`developer.apple.com/help/app-store-connect/.../manage-european-union-digital-services-act-trader-requirements`) | Nick | todo |

## Phase 1 — the two product gates (code; both have web value)

| id | item | detail | who | status |
|---|---|---|---|---|
| AS-10 | **User blocking (guideline 1.2)** | **Done 2026-08-15** (per D-A6, decided): `user_blocks` migration + `BlocksService` + filtering at every expressive-content seam, Block/Unblock in the members sheet, "Block them too" on a sent member report, a Blocked list on the profile. 11-assertion two-account e2e, mutation-verified specs, live two-account walk on dev including the realtime never-appears case. Blocking a member also pre-closes Play's public-UGC tripwire | code | **done** |
| AS-11 | **Push delivery (guideline 4.2 answer)** | **Web channel done 2026-08-15** (WP-A2 phase 1): `device_push_tokens` + `notifications.actor_id` + a fail-open webhook trigger → `push-sender` Edge Function (vault-wired, aes128gcm, blocked-actor suppression per AS-10, 404/410 pruning, `push_send_runs` audit) + a push-only `sw.js` and in-context permission UX. A new "you were invited" writer joined the four existing ones. **APNs remains** (phase 2, blocked on AS-01 + WP-A3): the sender gains the `platform='ios'` branch; no schema change — that was the point of the platform column | code | **web done; APNs todo** |
| AS-12 | Review/demo account upkeep | The Play road's PS-12 account, reused: reusable, OTP-free, English notes, seeded demo trip. One account, two consoles | Nick + code | todo |

## Phase 2 — Capacitor packaging (code)

| id | item | detail | who | status |
|---|---|---|---|---|
| AS-20 | **Auth origin fix** | `ACCEPTED.md` measured production GoTrue rejecting hostname-`localhost` (a Capacitor default origin). The clean fix: set Capacitor `server.hostname` to a real name (e.g. `app.itrippy.net`, `iosScheme: 'https'`) and add that **exact origin + `/**`** to the production Redirect URLs — an allow-list addition on the terms the auth section already documents (never a wildcard host). A security-adjacent change: flag to the security lane when made | code | todo |
| AS-21 | **CSP inside the WebView** | Bundled assets receive no Netlify headers, so the entire header posture must be re-established — a build step injecting the CSP as a `<meta http-equiv>` into the bundled `index.html`, derived from `public/_headers` so the two cannot drift (the `check:deploy` reconciliation pattern). Note `frame-ancestors`/HSTS don't exist in meta CSP; document what's lost | code | todo |
| AS-22 | Capacitor project | `@capacitor/core@8` + iOS platform; bundle id (e.g. `net.itrippy.app` — align with Play's `applicationId`, immutable after first release); the Angular build output is **bundled into the app**, not loaded remotely — remote loading is the 4.2 "web clip" magnet | code | todo |
| AS-23 | **Versioned-client tolerance** | Bundled clients break the repo's standing assumption that client and database deploy together: an App Store build lives for weeks against a forward-only-migrating schema. Adopt the discipline now: additive-first migrations once iOS ships, plus a remote minimum-version check (a `client_min_version` the app reads at launch, with an upgrade screen) so a breaking migration has a lever. Design item — needs its own plan | code | todo |
| AS-24 | Universal links (AASA) | `/.well-known/apple-app-site-association` with `TeamID.bundleid` — the `_headers` content-type rule has been waiting since F-183, and F-194 left the path 404ing on purpose. Load-bearing beyond `/join/` links: **auth emails** (confirmation, reset) land on `itrippy.net`, and universal links are what open them in the app instead of Safari | code | todo |
| AS-25 | Privacy manifest | `PrivacyInfo.xcprivacy` required since 2024-05-01: required-reason API declarations (Capacitor's Filesystem/Preferences plugins touch UserDefaults-class APIs; core plugins ship their own manifests). Validate with Xcode's Product → Analyze privacy report before submission | code | todo |
| AS-26 | Info.plist usage strings + icons/splash | `NSCameraUsageDescription` / `NSPhotoLibraryUsageDescription` for the upload flows (WKWebView file inputs with `capture` prompt through the app's strings); export compliance `ITSAppUsesNonExemptEncryption=false` (standard HTTPS only); icon set + splash from the 1024 brand master (`scripts/brand-mark-sizes.ps1`) | code | todo |
| AS-27 | Device smoke test | Real iPhone: sign-in, photo + HEIC upload (iOS's native format — F-164's converter earns its keep), video record/play (HEVC plays *on* iOS; F-265 is the Android viewer's problem), `/join/` universal link, payment deep links opening provider apps, push round-trip | Nick + code | todo |

## Phase 3 — App Store Connect (hours; accuracy enforced)

| id | item | detail | who | status |
|---|---|---|---|---|
| AS-30 | **Privacy nutrition labels** | Pre-built mapping below, from the fetched taxonomy (`developer.apple.com/app-store/app-privacy-details/`). Keep in lockstep with Play's PS-30 — same truth, two vocabularies | Nick | todo |
| AS-31 | Listing | Name (D-A3), subtitle, description, keywords; screenshots for the current required iPhone size (per D-A5, no iPad set if iPhone-only); support URL + `support@itrippy.net`; category Travel | Nick | todo |
| AS-32 | Age rating questionnaire | Answer as UGC-with-moderation (true since F-271/F-144); Apple's current guided questionnaire sets the tier — expect a teen-tier outcome driven by unfiltered-enough user content | Nick | todo |
| AS-33 | App Review Information | AS-12 credentials + notes: what the app is, that groups are private, where the demo content lives. Attach the `ACCEPTED.md` payment-links Scope line verbatim if payments questions come | Nick | todo |

### The privacy-label mapping (AS-30's content, pre-built)

Built 2026-08-15. Nothing trippy does meets Apple's "Tracking" definition (no third-party
ads/brokers) — the app declares **no tracking**. Supabase/Netlify/Resend are processors.

| Apple category | declare | linked to identity? | rationale |
|---|---|---|---|
| Contact Info → Name | **Collected** | linked | first/last (private), display name |
| Contact Info → Email | **Collected** | linked | account identity |
| Financial Info → Other Financial Info | **Collected** | linked | expense amounts, balances, payment-app handles (never card/bank data) |
| User Content → Photos or Videos | **Collected** | linked | uploads |
| User Content → Other User Content | **Collected** | linked | chat, comments, ideas, itinerary, shopping lists |
| Identifiers → User ID | **Collected** | linked | account id |
| Diagnostics → Crash Data | **Collected** | **not linked** | `client_reports` carries message/page/user-agent and **no user id** (F-180's design) — Apple's "not linked to you" bucket, and the reason to keep it id-free |
| Location | **Not collected** | — | no device geolocation anywhere (`Permissions-Policy` denies it); trip places are typed content. Same reasoning as Play's PS-30, keep it ready for a reviewer |
| Usage Data | Not collected | — | `funnel_counters` is an aggregate daily tally with no per-user rows — no user data leaves the device beyond the requests that serve the app |

## Phase 4 — TestFlight

| id | item | detail | who | status |
|---|---|---|---|---|
| AS-40 | Internal testing | Up to 100 App Store Connect users, builds live within minutes, no review — the fast loop | Nick | todo |
| AS-41 | External testing | Up to 10,000 via public link; **first build per version passes Beta App Review** (~1–7 days in practice, 2026); builds expire after 90 days; ≤6 builds/day. Recruit the real trip groups — the same people are Play's 12 testers | Nick | todo |

## Phase 5 — submission and what stays true afterwards

| id | item | detail | who | status |
|---|---|---|---|---|
| AS-50 | App Review + release | Typical 24–48h; the 4.2 and 1.2 answers (AS-10, AS-11) are what a rejection would cite — appeal path exists but fixing beats arguing | Nick | todo |
| AS-51 | Standing obligations | **$99 renews annually** (lapse = app removal); each April brings a new SDK/Xcode mandate; privacy labels must track feature changes; the review account lives forever; **release cadence is now real** — every fix ships through review, unlike the TWA/web channel | Nick | standing |
| AS-52 | Docs refresh | Record the shipped channel in CLAUDE.md + retire `docs/mobile-evaluation.md`'s stale status list | code | todo |

## Feature tripwires — future work that re-opens App Store requirements

- **Google sign-in (auth roadmap Phase 2):** triggers guideline 4.8 — an equivalent
  privacy-focused login option (Sign in with Apple qualifies) becomes required the moment a
  third-party login ships. Email+password alone keeps the exemption.
- **AI captions / receipt scanning:** privacy labels change (photos leave for a model — an Apple
  "sharing"-adjacent disclosure), the privacy manifest may need the provider SDK's entries, and
  moderation/reporting duties extend to generated content.
- **Any payment API integration:** re-opens 3.1.1 scrutiny and the `ACCEPTED.md` payment entry —
  same "most expensive tripwire" as Play's.
- **Monetization:** digital subscriptions must use IAP (30%, or 15% via the Small Business
  Program under $1M/yr); the P2P expense features stay outside IAP. Also flips D-A2's calculus
  toward an organization account.
- **iPad support (D-A5 revisit):** adds screenshot sets and layout QA per form factor.
- **The web channel keeps its own rules:** nothing here changes the TWA/Play road — the shared
  sender (AS-11) and shared demo account are the couplings, both deliberate.

## Cost and calendar

**Cash: $99/year** (plus $25 one-time on the Play side; the Mac and iPhone are assumed owned).
**The long pole is engineering, not process**: blocking (AS-10, **done 2026-08-15**) and push
(AS-11) were the real product work — push is what remains of the 2–3-week estimate — then
packaging ≈ 1 week, TestFlight external review ~1–7 days, App Review ~1–3 days. **Elapsed floor ≈ 4–5 weeks**, engineering-dominated (the inverse of Play's
calendar-dominated 3.5). Running both roads together: the shared work (demo account, listing
assets, name decision, data mapping) pays twice, and Play's 14-day tester window can tick while
iOS engineering runs.

## Sources

All fetched 2026-08-15:

- App Review Guidelines (4.2, 1.2, 4.8, 5.1.1(v), 3.1.3): https://developer.apple.com/app-store/review/guidelines/
- Program enrollment ($99/yr, individual vs D-U-N-S org, legal-name display): https://developer.apple.com/programs/enroll/
- SDK mandate (Xcode 26 / iOS 26 SDK since 2026-04-28): https://developer.apple.com/news/upcoming-requirements/
- Capacitor iOS environment (Xcode 26.0+, iOS 15+ deployment): https://capacitorjs.com/docs/ios
- Privacy nutrition labels taxonomy: https://developer.apple.com/app-store/app-privacy-details/
- Privacy manifests / required-reason APIs (Capacitor): https://capacitorjs.com/docs/v5/ios/privacy-manifest and https://capgo.app/blog/privacy-manifest-for-capacitor-apps-guide/
- TestFlight limits and Beta App Review timing: https://techconcepts.org/blog/testflight-guide and https://developer.apple.com/help/glossary/testflight-app-review/
- EU DSA trader status: https://developer.apple.com/help/app-store-connect/manage-compliance-information/manage-european-union-digital-services-act-trader-requirements/

## Changelog

- **2026-08-15 (later)** — `docs/ios-technical-plan.md` added: the engineering design for every
  code-side `AS-nn` (WP-A1..A7, constraint map, wave sequencing).
- **2026-08-15** — document created; research pass over nine policy surfaces; sibling to
  `docs/play-store-roadmap.md`.
