# iOS technical plan — the code side of the App Store road

**Written 2026-08-15.** The companion to `docs/app-store-roadmap.md`, in the same contract as the
Android pair: the roadmap tracks *what* and *whether*; this designs *how*, at file level, so each
execution session starts from decisions already made. Statuses live in the roadmap.

**The architecture in one paragraph — and why this is the harder road.** Capacitor is a **real
second client**: the Angular build output is bundled *into* the app and served from the shell's
own origin, not loaded from `itrippy.net`. Nothing about the app's logic changes, but three
web-platform assumptions break at the packaging boundary — the auth flows assume
`window.location.origin` is the web origin, the security headers assume Netlify serves them, and
the deploy model assumes every client is hours old at most. Those three breaks, plus the two
product features Apple demands (blocking, push), are the whole plan. As with Android: **most of
this ships as web value regardless** — blocking, push delivery, and the version lever all improve
the product with no store involved.

---

## The constraint map (read before executing anything)

Verified against source 2026-08-15:

| existing machinery | touched by | resolution |
|---|---|---|
| **`emailRedirectTo` is origin-pinned** (`auth.service.ts:429-431` builds from `window.location.origin`; two layers of `safeReturnUrl` hardening) | WP-A3 | Inside the shell, "own origin" becomes the app origin, which GoTrue rejects → falls back to Site URL → **the confirmation session lands in Safari, not the app**. The two designs (below) differ exactly here; either way this function is the line that changes |
| **`check:auth` asserts the auth table** (`check-auth-config.mjs` `EXPECTED` block vs dashboard vs CLAUDE.md — a trio that must move together, daily CI) | WP-A3 option B | Any Redirect-URL addition must land in all three in one change, or the daily workflow fails naming the mismatch. Option A avoids touching the allow-list entirely |
| **`_headers` is Netlify-only** (the entire header posture: CSP, HSTS, XFO, Permissions-Policy) | WP-A3 | A WebView receives none of it (`ACCEPTED.md`, measured). CSP is re-established as a build-step-injected `<meta>` **derived from `_headers`** so the two cannot drift (guard below). Honest losses to document: `frame-ancestors`, HSTS and `X-Frame-Options` do not exist in meta form — acceptable inside a shell that frames nothing |
| **Permissions-Policy denies camera/mic/geolocation** (header, also lost in the shell) | WP-A3 | Deliberately NOT re-established: `<input capture>` uses the native camera UI, not `getUserMedia`, so uploads keep working — and the app requests no web-API camera/geolocation anywhere. Note it in the injection script's comments |
| **F-181 stale-chunk recovery** | WP-A3, WP-A5 | Inert in the shell — bundled chunks always exist. The failure mode *transposes*: instead of stale chunks, stale *clients* against an evolved schema. WP-A5 is F-181's iOS-shaped replacement |
| **Notification triggers already write the rows** (four `insert into public.notifications (experience_id, recipient_id, body)` sites: itinerary deletion, experience deletion, shopping assignment, content report) | WP-A2 | Push delivery rides these inserts with **zero new notification logic** — one AFTER INSERT trigger fans out to the sender. New trigger follows F-277 (EXECUTE revoked) |
| **The vault/cron pattern** (storage-sweep: migrations run on every project, so function URL + key live in `vault`, never hard-coded; service keys are `sb_secret_`, caller-checked by membership in `SUPABASE_SECRET_KEYS`) | WP-A2 | The push sender is the second Edge Function and inherits all four of storage-sweep's established lessons verbatim |
| **New tables need the full house treatment** (RLS + probe suite; F-276 double-spelling where policyless; `db:gen-types` + `schema.sql` sync in the same commit) | WP-A1, WP-A2, WP-A5 | `user_blocks`, `device_push_tokens`, `client_requirements` each arrive with policies, probes, types — budgeted into their effort, not discovered after |
| **Netlify build-ignore lacks an `ios` exclusion** (same class as `android/`) | WP-A3 | One combined edit adds both exclusions — batch into whichever deploy train comes first (the Android plan's WP-1 train is the likely carrier) |
| **The two machines** (CLAUDE.md) | all | iOS builds are **Mac-only** (Xcode 26, Sequoia 15.6+ — roadmap AS-02). The APNs `.p8` key and any signing material follow the upload-keystore custody rule: never in the repo, escrowed like `BACKUP_PASSPHRASE` |
| **`dead-end.component`** (two tones, actions projected) | WP-A5 | The forced-upgrade screen is a dead end by definition — reuse it, don't invent a sibling |

---

## WP-A1 — user blocking (AS-10; guideline 1.2's unconditional gate)

**SHIPPED 2026-08-15** — live on production the same day this plan merged (PR #70, migration
`20260815083000_user_blocks`). The sketch below became the built thing with three divergences
worth recording, because a reviewer of this plan should trust the shipped design over the sketch:

- **Shopping attributions are NOT hidden.** The sketch listed them among the filtered kinds; the
  shipped rule is sharper — *expressive* content is hidden (chat, photos, comments, ideas, friend
  requests, experience invites), *functional* shared state stays visible (itinerary, shopping,
  the roster, expenses). An assigned shopping item is coordination, not expression; hiding it
  breaks the group's plan the way hiding a split breaks the money.
- **Filtering sits at computed seams, not map time**: each store keeps raw rows in a private
  signal and exposes a filtered `computed()` — same intent (one line covers fetch and realtime),
  but a block now takes effect mid-session with no reload, and a realtime arrival from a blocked
  author is stored-but-never-rendered rather than dropped. The unblock proof falls out for free:
  content posted while blocked appears the moment the block lifts.
- **The pair is a composite PK** (not a separate unique), `blocker_id` defaulted-and-pinned, with
  a named no-self-block constraint; `delete_my_account` clears both directions;
  `list_my_experience_invites` was recreated to return `invited_by` (invite filtering needed it).

Everything else shipped as sketched: global not per-experience, directed and silent, store-level
filtering with the tradeoff recorded in the schema comment **and pinned by an e2e assertion**
(`audit:e2e:blocks`, 11/11 — blocked-author content is asserted server-readable, so a security
pass finds a decision, not a surprise), Block/Unblock on the members sheet, "Block them too" on a
sent member report, a Blocked list on the profile, and the money math untouched (F-293's ids).
Verified live with two accounts, including the realtime never-renders case. Details:
`docs/app-store-roadmap.md` AS-10/D-A6 and the CLAUDE.md entry of the same date.

## WP-A2 — push delivery (AS-11; the guideline 4.2 answer)

- **Token registry:** `device_push_tokens (user_id, token unique, platform, updated_at)`; RLS
  owner-only; client upserts on registration, deletes on sign-out (the F-189 sign-out-hygiene
  list gains one line).
- **Client:** `@capacitor/push-notifications`; permission requested **in context** (first
  notification-worthy moment — e.g. joining a trip — never at boot; both a 4.2 nicety and better
  acceptance rates). Tap-through deep-links to the notification's experience route.
- **Sender:** Edge Function `push-sender`, storage-sweep's four lessons inherited: platform
  injects the service key; caller check by `SUPABASE_SECRET_KEYS` membership; the trigger's
  webhook URL and key read from `vault` (a hard-coded ref would have production calling dev);
  JWT-valid ≠ authorized. APNs HTTP/2 token auth (ES256-signed JWT from the `.p8`, key held as a
  function secret — custody per the constraint map). One AFTER INSERT trigger on `notifications`
  fans out; F-277 revoke applied; failures logged to the function's own run table, never
  user-visible.
- **The web-push future rides free:** the sender keys on token `platform`; adding `web` rows
  later reuses everything (the Android roadmap already noted this).
- **Tests:** probe for token-table RLS; trigger fire verified the F-277 way (by effect, not by
  grant reading); a sender dry-run mode against dev.

**Effort: L. Needs the Apple account (APNs key) — engineering can stub the sender against dev
first.**

> **2026-08-15: phase 1 SHIPPED — everything except APNs itself.** `device_push_tokens` (written
> only through a steal-on-conflict definer RPC — a browser endpoint changing accounts must move,
> which owner-scoped policies cannot express), `notifications.actor_id` (the AS-10 suppression was
> impossible without it; the report writer deliberately stays actor-less for reporter anonymity),
> a FAIL-OPEN webhook trigger (an exception there would break shopping assignment, not push), the
> `push-sender` function (vault-wired like storage-sweep, `npm:web-push` proven in the Edge
> runtime by spike, blocked-actor suppression, 404/410 pruning, `push_send_runs` audit), a
> push-only `sw.js` with NO fetch handler, boot reconciliation instead of trusting
> `pushsubscriptionchange`, in-context permission UX with a once-only denied explanation, and a
> new "you were invited" writer. Phase 2 here = the APNs branch keyed on `platform='ios'` plus
> `@capacitor/push-notifications` registration into the same table.

## WP-A3 — the Capacitor shell (AS-20, AS-21, AS-22, AS-26)

> **2026-08-16: Group A shipped — the platform-agnostic half, built and verified on Windows.**
> Auth-fork **Option A** is live in `AuthService.emailRedirectTo` (pins to `https://itrippy.net`
> when `environment.nativePlatform` is set — WP-A5's seam, no Capacitor import in the web bundle);
> the CSP injector `scripts/inject-csp-meta.mjs` + its derivation guard `scripts/csp-meta.test.mjs`
> re-establish the WebView CSP from `_headers` in the `build:ios` pipeline only; `capacitor.config.ts`
> (`net.itrippy.app`), `@capacitor/core`/`cli@8`, the `build:ios` script, and `ios`/`android`
> build-ignore exclusions are in. **Still Mac + enrollment (Group B/C):** `cap add ios`, Info.plist,
> the device auth-fragment spike (the one true unknown), signing, the archive.

- **Project:** `@capacitor/core@8` + `ios/` committed (Pods and build products ignored);
  `capacitor.config.ts` with `appId` matching Android's `net.itrippy.app` family and `webDir:
  'dist/trippy/browser'`. A `build:ios` npm script chains `ng build` → CSP injection → `cap
  sync`. (This adds npm scripts — unlike the Android whereami case, packaging scripts belong in
  `package.json`; the deploy cost is one train.)
- **The auth fork — resolve by device test, both designs ready:**
  - **Option A (preferred): keep the allow-list untouched.** Pin `emailRedirectTo` to the *web*
    origin when `Capacitor.isNativePlatform()` (an `environment`-style constant, not a sniff),
    so confirmation/reset links keep targeting `itrippy.net` — which universal links (WP-A4)
    intercept into the app, where the existing routes complete the flow. **The risk to verify on
    a real device first:** the token rides the URL *fragment*, and fragment survival through
    universal-link delivery is exactly the kind of thing Apple changes quietly. One spike build
    answers it.
  - **Option B (fallback): the shell origin joins the allow-list.** `server.hostname:
    'app.itrippy.net'`, `iosScheme: 'https'`, and `https://app.itrippy.net/**` added to **both**
    projects' Redirect URLs — landing in the dashboard, `check-auth-config.mjs`'s `EXPECTED`,
    and CLAUDE.md's table in one change, per the trio rule. Security-lane flag either way.
- **CSP re-establishment:** `scripts/inject-csp-meta.mjs` parses the CSP line out of
  `public/_headers` (comments stripped — house rule), drops the meta-invalid directives
  (`frame-ancestors`), and writes the `<meta http-equiv>` into the *bundled* `index.html` only —
  the deployed web copy never changes, so the inline-script hash and `verify:deploy` are
  untouched. **Guard:** `scripts/csp-meta.test.mjs` asserts the injector's output equals the
  `_headers` policy minus the documented exclusions — the derivation IS the guard, so the two
  copies cannot drift silently.
- **Info.plist:** `NSCameraUsageDescription` / `NSPhotoLibraryUsageDescription` (file-input
  capture prompts through these), `ITSAppUsesNonExemptEncryption: false`. Icons/splash via
  `@capacitor/assets` from the 1024 brand master.

**Effort: M–L.** Shell + injection are days; the auth spike is the schedule risk.

## WP-A4 — universal links / AASA (AS-24)

Unlike Android's DAL, **the Team ID exists at enrollment** — AASA can land early.
`public/.well-known/apple-app-site-association`: `appID` = `TEAMID.net.itrippy.app`, paths
`["/join/*"]` plus the auth landing routes iff Option A wins the fork. The `_headers`
content-type rule has waited since F-183; the real file shadows the 404 rule by design (F-194).
Same-commit guard `scripts/apple-app-site-association.test.mjs`: parses, appID shape, paths
include `/join/*`, agreement with `capacitor.config.ts`'s appId. No placeholder ever — the file
appears only with the real Team ID. **Effort: S, one deploy (batchable).**

## WP-A5 — the version lever (AS-23; ships BEFORE the first store build)

- **Schema:** `client_requirements` — one row, `min_ios_build int`; select granted to
  `authenticated` + `anon`, writes revoked everywhere (F-276 double spelling); changed only by
  migration.
- **Client:** at boot, only when native: read the row, compare to the bundled build number, and
  on failure render the **forced-upgrade dead end** (reusing `dead-end.component`, tone `error`,
  one action: open the App Store listing). Fail *open* on fetch error — a network blip must not
  brick the app (the storage-cap precedent).
- **The doctrine half** (as important as the code): a paragraph in the **`db-migrations` skill**
  and CLAUDE.md — once an iOS build ships, migrations are additive-first; a breaking change
  raises `min_ios_build` first, waits out the fleet, then lands. The lever must exist in build
  1, which is why this WP precedes the first archive upload.

**Effort: S–M** (one migration, one boot check, one doctrine edit).

## WP-A6 — privacy manifest (AS-25)

`ios/App/PrivacyInfo.xcprivacy`: `NSPrivacyCollectedDataTypes` transcribing the roadmap's
nutrition-label table (AS-30 — one truth, three vocabularies now: Play form, Apple labels, this
plist); `NSPrivacyTracking: false`; required-reason entries for whatever the Xcode privacy
report (Product → Analyze) names — Capacitor's core plugins ship their own manifests, the app
declares only its own usage. Light guard: the file parses and declares no tracking. **Effort: S,
folded into WP-A3's PR.**

## WP-A7 — device verification (AS-27)

The checklist lands in the roadmap row at execution: sign-in; HEIC photo upload (iOS's native
format — F-164's converter on its home turf); video record + play (HEVC plays *here*; F-265
stays an Android-viewer issue); `/join/` universal link cold and warm; auth-email round trip
(the Option A/B proof); push round trip; payment deep links into provider apps; blocking hides
content live; the upgrade dead end (temporarily raise `min_ios_build` on dev).

---

## Sequencing for efficiency

```
Now (web value, no Apple account needed):   WP-A1 blocking (DONE 2026-08-15) · WP-A5 lever+doctrine · WP-A2's dev-side (tables, trigger, sender vs dev)
At enrollment (AS-01 + Mac ready, AS-02):   WP-A3 shell + auth spike (decides A/B) · WP-A6 · WP-A4 AASA (Team ID in hand)
After the fork resolves:                    finish WP-A2 (real APNs) · WP-A7 device pass → TestFlight internal
Owner-parallel:                             AS-01/02/03, D-A2..D-A6 confirmations, WP-6-style demo upkeep (shared with Play)
```

Shared with the Android road, built once: the `netlify.toml` exclusions (one edit covers
`android` + `ios`), the date-based version scheme, the demo review account, the brand asset
pipeline, and — if push ships here first — the sender that web push later reuses.

Same three execution rules as the Android plan: **each WP gets its own plan-mode pass and PR**
(WP-A1 and WP-A2 especially — both carry schema); **deploy-touching work rides trains**; **every
guard is mutation-verified red first**. The exit state: an archive Xcode will upload, from a repo
where the blocking and push features stand on their own, the schema knows how old its clients can
be, and no security property was quietly lost at the WebView boundary — each one either
re-established or its loss documented.

## Changelog

- **2026-08-15** — written; constraint map verified against source the same day (the
  `emailRedirectTo` origin-pinning at `auth.service.ts:429` being the finding that shaped the
  auth fork).
- **2026-08-15, later** — WP-A1 shipped (PR #70) before this plan merged; its section now records
  the shipped design and the three divergences from the sketch rather than the sketch itself.
- **2026-08-15, later still** — WP-A2 phase 1 shipped (everything except APNs); its section
  carries the shipped-state note. The web channel is live product, and the Android road's WP-1
  inherits an existing worker file rather than a blank page.
- **2026-08-16** — WP-A3 Group A shipped (auth-fork Option A, the CSP-meta injector + guard,
  `capacitor.config.ts` + Capacitor 8 deps + `build:ios`, native build-ignore exclusions), all
  verified on Windows. The Mac session is now scaffold + the device auth spike, nothing more.
