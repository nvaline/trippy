# Google Play Store roadmap

**Tracked HERE, not in the audit ledger.** This document is the owner's gameplan for putting trippy
in the Play Store, deliberately separate from `audit/FINDINGS.md` — the auditors report defects in
what exists; this tracks a road being built. Items carry `PS-nn` ids and a Status column; update
statuses in place and date them. The playstore auditor's reports
(`audit/reports/playstore/`) remain its own lane and may cite this file, but nothing here is a
finding.

**The code side has its own design document: `docs/android-technical-plan.md`** (2026-08-15) —
file-level designs, the constraint map against existing guards, and the wave sequencing for every
`PS-nn` that is engineering. Execute from there; track status here.

**Researched 2026-08-15.** Every policy claim below was fetched that day from the cited URL, not
recalled. Play policies move on a published schedule — re-verify the dated claims before acting on
them if months have passed. Prior art: `audit/reports/playstore/2026-08-11-playstore.md` (the gate
table this supersedes) and `docs/mobile-evaluation.md` (whose blocking-findings list is stale but
whose reasoning holds).

---

## Where trippy already stands

Five store gates are **already met** by shipped work, verified in the repo rather than assumed:

| gate | how it's met |
|---|---|
| Privacy policy URL | `/privacy` live, linked in-app (F-172) |
| Account deletion, in-app | `delete_my_account()`, profile flow, e2e-proven (F-243) |
| Account deletion, web resource | `/privacy` deletion section + `privacy@itrippy.net` **delivering** since F-270 closed (2026-08-12, ImprovMX) |
| UGC report mechanism | `content_reports` + report sheet on all five content kinds (F-271); organiser moderation on all four reportable kinds (F-144); terms accepted at signup |
| Payments policy | deep links only, no funds — "peer-to-peer payments" is explicitly outside Play Billing's scope (`answer/9858738`, fetched 2026-08-11); `ACCEPTED.md`'s payment-links Scope line is the reviewer answer |

Also in hand: installable manifest with 192/512 maskable icons (F-249), real 404s under
`/.well-known/` with the `assetlinks.json` content-type rule ready (F-194/F-183), a working
`support@itrippy.net` (ImprovMX), and a brand pipeline (`scripts/brand-mark-sizes.ps1`) that can
emit any icon size from the 1024px master.

## The three facts that shape the calendar

1. **The closed-testing rule dominates.** A personal developer account created now must run a
   closed test with **12 testers opted in continuously for 14 days** before it may apply for
   production (`answer/14151465`, fetched 2026-08-15; "continuous" means uninterrupted — a tester
   who drops out resets their own clock). Production held ~63 DB rows on 2026-08-12; trippy does
   not obviously have 12 recruitable users. **Recruiting starts before any build work matters.**
2. **The target-API gate flips in sixteen days.** From **2026-08-31, new apps must target Android
   16 (API 36)**; extension requestable to 2026-11-01 (`answer/11926878`, fetched 2026-08-15).
   Since the tester window alone pushes submission past Aug 31, plan for API 36 — and note
   **Bubblewrap/PWABuilder still template API 35** (open issue
   `pwa-builder/PWABuilder#6160`), so the generated Android project's `targetSdkVersion` must be
   bumped by hand. A TWA has almost no native surface, so the bump is low-risk.
3. **The TWA route needs a service worker after all.** The 2026-08-11 audit left TWA quality
   criteria as its one `unknown`; resolved 2026-08-15: Bubblewrap/PWABuilder validation and Play's
   minimum-functionality enforcement expect a genuine PWA — **HTTPS + manifest + a service worker
   with a fetch handler and an offline fallback**, with Lighthouse performance ≥ 80 cited by
   multiple practitioner sources. F-249 deliberately shipped **no** service worker (ngsw's
   app-shell cache would fight F-181's stale-chunk recovery), so this is a real design item
   (PS-10), not a checkbox.

## Decisions (make these first)

| id | decision | recommendation | status |
|---|---|---|---|
| D-1 | **Packaging: TWA vs Capacitor** | **TWA** (re-affirming F-272): the app IS `itrippy.net` with its real CSP and its already-allowed auth origin; Capacitor re-opens both (`ACCEPTED.md` measured the loopback rejection and the headerless WebView). Capacitor remains the right *second* move when native push/camera/offline become goals | open |
| D-2 | **Account type: personal vs organization** | Personal ($25, no D-U-N-S) — but note verification wants government ID + a credit card under the legal name (`answer/6112435`, fetched 2026-08-15), and a personal account's **developer name is the legal name, displayed publicly on the listing** (confirm exact display rules at console signup — the help page does not enumerate them) | open |
| D-3 | **Listing name** | Two Travel-category apps named "Trippy" already exist (F-252). Pick a distinguishable 30-char title, e.g. "trippy — group trip planner". Decide before the listing, not after | open |
| D-4 | **Service worker shape** | A deliberately minimal SW: network-passthrough fetch handler + a tiny offline fallback page, **no app-shell precache** — satisfies the TWA bar without a second cache deciding what to do about deleted chunks (the F-181/ngsw conflict F-249 documented). See PS-10 | open |

---

## Phase 0 — account + the tester clock (owner tasks, start immediately)

| id | item | detail | who | status |
|---|---|---|---|---|
| PS-01 | Create the developer account | $25 one-time; government ID + credit card under legal name; verification takes days and gates everything (`answer/6112435`) | Nick | todo |
| PS-02 | **Start recruiting 12 testers** | The 14-day continuous clock is the critical path (`answer/14151465`). Testers need Google accounts, must install from the closed track, and must not opt out. Friends/family/the real trip groups. Aim for 15+ so dropouts don't reset the application | Nick | todo |
| PS-03 | Confirm public-display consequences | At signup, confirm what a personal account displays (legal name; address display rules for free apps) before committing — this is irreversible-ish reputation surface | Nick | todo |

## Phase 1 — web-app prerequisites (code; each has standalone web value)

| id | item | detail | who | status |
|---|---|---|---|---|
| PS-10 | **Minimal service worker + offline page** | D-4's shape: fetch-handler passthrough (network-first, no runtime caching of hashed chunks) + precache of exactly one tiny `/offline.html` served on navigation failure. MUST be designed against F-181: no app-shell cache, and `index.html` stays uncached (the `_headers` rules already forbid caching it — the SW must not reintroduce what F-183 removed). Verify F-181's recovery still works by re-running its reproduction | code | todo |
| PS-11 | Lighthouse pass ≥ 80 on the live origin | Practitioner-cited TWA bar. The bundle is ~145 kB transfer, so this should pass today — measure, record the number here, fix if under | code | todo |
| PS-12 | Review/demo account + seeded content | Review requires **reusable, always-valid, English sign-in details with no OTP** declared under App content → App access (`answer/15748846`, fetched 2026-08-15). Create `playreview@…` on **production**, member of one seeded demo trip (photos, expenses, itinerary, chat) so every feature is reachable; RLS isolates it from real users. Must be *maintained* — a rotated password mid-review is a rejection | Nick + code | todo |
| PS-13 | Dedicated deletion-request URL (polish) | The Data safety form wants a URL where deletion can be requested **without returning to the app** (`answer/13327111`). `/privacy`'s section + working mailbox qualifies; a small `/delete-account` page that says exactly two things (sign in → profile → delete; or email from any state) is clearer for a reviewer. Optional but cheap | code | todo |
| PS-14 | Export listing icon assets | 512×512 32-bit PNG (≤1 MB) for the console — regenerate from the 1024 master via `scripts/brand-mark-sizes.ps1`; console uploads are NOT shipped assets, so the asset-weight guard is not in play. Feature graphic 1024×500 and ≥2 phone screenshots need creating (see PS-31) | Nick + code | todo |

## Phase 2 — packaging (code)

| id | item | detail | who | status |
|---|---|---|---|---|
| PS-20 | Bubblewrap project from the manifest | `bubblewrap init --manifest https://itrippy.net/manifest.webmanifest`. Requires JDK + Android SDK (Bubblewrap offers to download both). Decide and record `applicationId` (e.g. `net.itrippy.app`) — **immutable after first publish** | code | todo |
| PS-21 | **Bump `targetSdkVersion` to 36** | The templates still emit 35 (PWABuilder#6160); edit the generated project. Required for any submission from 2026-08-31 (`answer/11926878`) | code | todo |
| PS-22 | `versionCode` scheme | A monotonic integer, unrelated to `package.json`'s semver — pick date-based (`2026081501`) and record it here. Immutable-ordering constraint, cheap now | code | todo |
| PS-23 | Play App Signing + upload key | Enroll (Google holds the signing key; local keystore is the *upload* key). **Custody note:** the upload keystore + passwords must live outside this repo and outside CI, with escrow like `BACKUP_PASSPHRASE`'s — losing it is recoverable via Google support, leaking it is not | Nick + code | todo |
| PS-24 | **`assetlinks.json` with the Play App Signing fingerprint** | The reason F-183 left it unwritten: it needs the SHA-256 fingerprint of the certificate **Google holds**, which exists only after PS-23. Serve as a real file under `public/.well-known/` (the content-type rule already waits in `_headers`); a wrong/debug fingerprint = browser chrome on every launch, the classic TWA failure. Verify with the asset-links tester after deploy | code | todo |
| PS-25 | Build + local install check | `bubblewrap build` → AAB (≤ 200 MB, trivially met) + APK for a real-device smoke test: launch full-screen (DAL verified), sign in, deep-link `/join/<token>` opens in-app | code | todo |

## Phase 3 — console declarations (hours, but accuracy is enforced)

| id | item | detail | who | status |
|---|---|---|---|---|
| PS-30 | **Data safety form** | Use the mapping table below — it was built from the fetched taxonomy (`answer/10787469`) against what trippy actually stores. Discrepancies are an enforcement surface, and anything a future feature changes must come back here | Nick | todo |
| PS-31 | Store listing | Title (D-3), 80-char short description, full description, 512 icon, 1024×500 feature graphic, ≥2 phone screenshots (`answer/9866151`, fetched 2026-08-11). Support email: `support@itrippy.net` (working). Category: Travel & Local | Nick | todo |
| PS-32 | Content rating questionnaire (IARC) | Answer as a UGC app **with** moderation + reporting (both true). Expect a Teen-adjacent rating driven by user-shared content | Nick | todo |
| PS-33 | **Financial features declaration** | Mandatory for every app. Trippy's answer: **"My app doesn't provide any financial features"** — the form's categories are loans/banking/wallets/transfers/crypto/insurance (`answer/13849271`, fetched 2026-08-15); expense *tracking* is not among them, trippy moves no money, and the payment links are P2P navigation. Revisit the instant any payment API integrates | Nick | todo |
| PS-34 | App access | The PS-12 credentials, kept valid for the account's lifetime, English instructions | Nick | todo |
| PS-35 | Remaining declarations | Ads: none. News: no. COVID: no. Government: no. Target audience: 18+/13+ decision (children's-policy avoidance: do NOT target under-13) | Nick | todo |

### The Data safety mapping (PS-30's content, pre-built)

Built 2026-08-15 from the form taxonomy vs. trippy's schema. "Service providers" (Supabase,
Netlify, Resend) are processors, not "sharing" under the policy's definition.

| form data type | declare? | rationale |
|---|---|---|
| Personal info → Name | **Collected** | first/last (private), display name |
| Personal info → Email | **Collected** | account identity; Resend sends mail as processor |
| Financial info → User payment info | **Not collected** | trippy never sees card/bank data — the deep links navigate to the provider |
| Financial info → Other financial info | **Collected** | expense amounts, balances, settle-status; payment-app usernames (Venmo/Cash App/PayPal handles). Declaring here is the honest reading; decide final wording at the console |
| Photos and videos | **Collected** | uploads to the media bucket |
| Messages → Other in-app messages | **Collected** | chat |
| App activity → Other user-generated content | **Collected** | comments, ideas, itinerary, shopping lists |
| Location (approximate/precise) | **Not collected** | no device geolocation anywhere (`Permissions-Policy` denies it); trip locations are user-typed place names + picked POI coordinates — content about the *trip*, not the user's location. Keep this reasoning ready for a reviewer question |
| App info and performance → Crash logs / Diagnostics | **Collected** | `client_reports` (F-180): error message, page path, user agent |
| Device or other IDs | Not collected | none |
| — Purposes | App functionality only | no ads, no marketing, no analytics — `funnel_counters` is a daily tally with **no user id**, which is the policy's "anonymous data" carve-out, and the privacy policy's no-analytics line is CI-enforced |
| — Security section | Encrypted in transit: **yes**. Deletion request: **yes** (PS-13 URL) | HTTPS everywhere; F-243. Note honestly: deletion anonymises — tombstones/archives persist per the privacy policy's own disclosure |

## Phase 4 — closed testing (the 14-day clock)

| id | item | detail | who | status |
|---|---|---|---|---|
| PS-40 | Closed track release | Upload the AAB, add the tester list (email list or Google Group), send opt-in links | Nick | todo |
| PS-41 | Hold 12+ testers for 14 continuous days | Monitor the console's tester count; a dip below 12 restarts nothing globally but the *application* needs the preceding 14 days continuous | Nick | todo |
| PS-42 | Use the window | Real-device pass over the review-risk list: HEVC `.mov` uploads (F-265 renders the warning?), `/join/` deep links, share-sheet invite (F-251), payment links opening provider apps | Nick + code | todo |
| PS-43 | Apply for production | The console asks *why* the app is ready; answers draw on the testing window | Nick | todo |

## Phase 5 — launch and what stays true afterwards

| id | item | detail | who | status |
|---|---|---|---|---|
| PS-50 | Production review + rollout | Days, typically; staged rollout optional (a TWA updates with the website anyway — only the wrapper ships through Play) | Nick | todo |
| PS-51 | Post-launch obligations register | Annual target-API raises (`answer/11926878`); Data safety accuracy as features ship; the review account stays valid **forever**; policy-deadline mail goes to the account owner address | Nick | standing |
| PS-52 | CLAUDE.md + mobile-evaluation refresh | Record the shipped channel; retire the stale blocking-findings list in `docs/mobile-evaluation.md` | code | todo |

## Feature tripwires — future work that re-opens store requirements

The user-facing features on the roadmap change the compliance surface. Recorded now so the change
is priced when the feature is, not discovered at review:

- **AI captions / receipt scanning (post-MVP list):** photos leaving for a third-party model is
  **Data safety "sharing"** with a third party (form update, PS-30), a privacy-policy third-party
  addition (CI-guarded there), and Play's **AI-generated content policy** requires in-app
  reporting/flagging of offensive generated content — the report sheet extends, but the obligation
  is new.
- **Any payment API integration (Open decisions list):** flips PS-33's declaration, likely into
  "payments and transfers" territory with its documentation burden, and re-opens the
  `ACCEPTED.md` payment-links entry. This is the single most expensive tripwire.
- **Public UGC of any kind** (public trip pages, shared galleries beyond invite): the UGC policy's
  public clause adds **mandatory user blocking** (`answer/9876937`) — F-271 deliberately deferred
  blocking on the private-groups reading. **Pre-closed 2026-08-15**: user blocking shipped anyway
  (AS-10 on the App Store road, where Apple requires it unconditionally), so this tripwire no
  longer carries engineering cost — going public would still need the reporting/flagging review
  pass above, but the blocking clause is already met.
- **Monetization (premium tier, F-260's area):** digital subscriptions must use **Play Billing**
  (15/30%); the P2P expense features stay exempt. Also flips the "free app" answers in PS-03/PS-31.
- **Push notifications:** no new Play gate (web push works inside a TWA). If it arrives via
  Capacitor instead, D-1 re-opens with `ACCEPTED.md`'s two measured blockers to price in.
- **Google sign-in (auth roadmap Phase 2):** keep PS-12's password demo account regardless —
  review requires OTP-free, reusable credentials.

## Cost and calendar

**Cash:** $25 one-time. **Elapsed floor: ~3.5 weeks** — account verification (days) → packaging +
console (≲ 1 week, parallelizable with the tester recruitment that should start on day one) →
14 continuous tester days → production review (days). The floor is set by verification plus the
tester window, not engineering. Realistic with recruitment friction: **4–6 weeks**.

## Sources

All fetched 2026-08-15 unless noted:

- Closed testing (12 testers/14 days): https://support.google.com/googleplay/android-developer/answer/14151465
- Target API 36 from 2026-08-31: https://support.google.com/googleplay/android-developer/answer/11926878
- Account deletion (in-app + web): https://support.google.com/googleplay/android-developer/answer/13327111
- Data safety form: https://support.google.com/googleplay/android-developer/answer/10787469
- UGC policy (report vs block): https://support.google.com/googleplay/android-developer/answer/9876937
- Financial features declaration: https://support.google.com/googleplay/android-developer/answer/13849271
- Review sign-in requirements: https://support.google.com/googleplay/android-developer/answer/15748846
- Developer registration/verification: https://support.google.com/googleplay/android-developer/answer/6112435
- Bubblewrap/PWABuilder target-SDK gap: https://github.com/pwa-builder/PWABuilder/issues/6160
- Fetched 2026-08-11 (audit run, unchanged assumptions): payments policy `answer/9858738`, listing
  assets `answer/9866151`, artifact format `answer/9859152`, TWA quick-start
  `developer.chrome.com/docs/android/trusted-web-activity/quick-start`

## Changelog

- **2026-08-15 (later)** — `docs/android-technical-plan.md` added: the engineering design for
  every code-side `PS-nn` (WP-1..WP-6, constraint map, wave sequencing).
- **2026-08-15** — document created; research pass over nine policy surfaces; supersedes the
  2026-08-11 audit gate table as the tracked plan (that report remains the audit lane's record).
