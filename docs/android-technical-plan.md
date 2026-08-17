# Android technical plan — the code side of the Play Store road

**Written 2026-08-15.** The companion to `docs/play-store-roadmap.md`: the roadmap tracks *what*
and *whether*; this designs *how*, at file level, for every `PS-nn` item that is code. It exists
so each execution session starts from decisions already made and constraints already mapped,
instead of re-deriving them. Statuses live in the roadmap — this document does not track, it
specifies.

**The architecture in one paragraph.** The TWA route (roadmap D-1) means the Android app *is*
`https://itrippy.net` — no Android-specific application logic, no second client, no WebView copy
of the headers. The entire engineering surface is: finishing the PWA (a service worker the site
deliberately never had), two small web pages, a thin committed wrapper project (`android/`), and
the trust wiring (`assetlinks.json`) that removes browser chrome. Everything else on the road is
console work. The corollary that keeps this cheap: **almost every line written here ships as web
value regardless of whether the store road completes.**

---

## The constraint map (read before executing anything)

Each Android work package collides with machinery this repo already has. The collisions and their
resolutions, verified against source on 2026-08-15 — the table exists so no execution session
rediscovers one the hard way:

| existing machinery | touched by | resolution |
|---|---|---|
| **F-181 stale-chunk recovery** (`stale-chunk-recovery.ts`, full-page `location.assign` on stale-chunk nav errors; declines when offline) | WP-1 | The SW must never cache `index.html` or hashed chunks — then recovery is untouched by construction. The two are complementary: recovery handles *deploy-invalidated* chunks online; the SW's offline page handles *navigations with no network*. Document the pairing in both files |
| **CSP inline-script hash** (`_headers` allows exactly one inline script, the theme snippet; editing `index.html` means regenerating the hash) | WP-1 | Register the SW from **Angular code**, not an index.html snippet — zero hash churn. `worker-src 'self'` is already in the CSP (verified), so no `_headers` change at all |
| **`check:deploy` derived rules** (`check-deploy-config.mjs` derives `_redirects`/immutable rules from files matching `-[A-Z0-9]{8}.(js\|css)` in dist) | WP-1, WP-5 | `sw.js`, `offline.html`, `assetlinks.json` are un-hashed and outside its derivation. Netlify's default `max-age=0, must-revalidate` is exactly right for a SW file — no cache rule needed, and adding an immutable one would be the bug |
| **asset-weight guard** (64 kB/file, 128 kB non-exempt total, 768 kB shipped; walks `public/` + `src/assets/`) | WP-1, WP-5 | New files total ~5 kB (sw ≈ 2, offline ≈ 2, assetlinks < 1). Fits current headroom; the guard runs in `test:scripts` and will say so. Store *listing* art goes to `docs/brand/store/` — deliberately outside the walked directories, because console uploads never ship |
| **origin-contract guard** (sitemap ⊆ routes; robots/sitemap/routes reconciled) | WP-2 | Add the `/delete-account` route and its sitemap entry in the same commit |
| **`/.well-known/*` 404 rule** (`_redirects`; F-194 — an unforced rewrite never shadows a real file) | WP-5 | Dropping the real `assetlinks.json` in just works; `.json` gets the right Content-Type from Netlify's MIME table (the AASA override exists because that file has no extension) |
| **Netlify build-ignore** (excludes `audit`, `docs`, `*.md`, `supabase`, `scripts`, `.github`, `.claude` — NOT `android`) | WP-4 | Add `':(exclude)android'` to the ignore rule, or every wrapper tweak publishes a pointless web deploy. `netlify.toml` edits themselves trigger a build — batch this line into WP-1's deploy train |
| **F-249's no-SW decision** (CLAUDE.md: ngsw's app-shell cache would fight F-181) | WP-1 | Honored, not overturned: the design below is not ngsw and holds no app-shell cache. The decision's *reasoning* survives; its *conclusion* updates because the TWA bar demands a SW |
| **form-contract guard** (17-form registry) | WP-2 | The deletion page has links, not form controls — registry untouched |

---

## WP-1 — the minimal service worker (PS-10, PS-11)

**The crux of the road, and the only genuinely delicate piece.**

> **2026-08-15, before this WP started: the worker file now EXISTS** — WP-A2 (push delivery,
> the iOS road) shipped `public/sw.js` with `push`/`notificationclick` handlers and **no fetch
> handler at all**, so every invariant this WP's analysis protects holds by construction today.
> WP-1's job is therefore to ADD the offline `navigate` handler and `offline.html` to that file,
> not to create it — and `scripts/service-worker.test.mjs` currently pins the ABSENCE of a fetch
> handler, so this WP's PR replaces those assertions with the guards described below,
> deliberately, in the same change. Registration (`updateViaCache: 'none'`, failure-swallowed
> app-initializer) also already exists in `src/app/core/push.service.ts`.

### Design

Three files, no build-step changes, no libraries:

- **`public/sw.js`** — hand-rolled, copied verbatim to dist root like `_headers`:
  - `install`: pre-cache exactly `['/offline.html', '/assets/images/trippy_logo_icon-64.png']`
    into a versioned cache name; `self.skipWaiting()`.
  - `activate`: delete any cache not bearing the current name; `clients.claim()`. Both safe
    *because* the SW holds no versioned app assets — there is no "old shell" to strand.
  - `fetch`: intercept **only** `event.request.mode === 'navigate'`:
    `event.respondWith(fetch(event.request).catch(() => caches.match('/offline.html')))`.
    Every other request gets **no `respondWith` at all** — hashed chunks, Supabase calls, signed
    URLs and realtime sockets never pass through SW code. The caching, auth and F-181 invariants
    hold *by construction*, not by careful cache-key management.
- **`public/offline.html`** — self-contained, **zero JavaScript** (the CSP allows only the theme
  snippet's hash; a scriptless page sidesteps the whole question), inline `<style>` (allowed:
  `style-src 'unsafe-inline'`), `prefers-color-scheme` for dark mode, the 64px mark (pre-cached
  beside it), copy: you're offline, what still works is nothing, a plain `<a href="/">Try again</a>`.
- **`src/app/core/register-service-worker.ts`** — a `provideAppInitializer` in `app.config.ts`:
  `navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' })`, guarded on API
  presence, failure swallowed with a comment (boot must never fail over an enhancement — the
  storage-cap fail-open precedent). `updateViaCache: 'none'` because the HTTP default caching of
  the SW script is the classic stale-SW trap, and Netlify's `max-age=0` default makes byte-checks
  cheap.

### Interactions worth restating in the code's own comments

- Offline navigation previously showed the browser dino page; now `offline.html`. F-181's
  recovery *already declines* to reload when `!navigator.onLine` — the SW picks up exactly the
  case recovery deliberately left, and neither path caches what the other invalidates.
- `ng serve` serves `public/` too, so the SW registers in dev — harmless (it caches two static
  files), but worth a comment so nobody blames it for a dev oddity. The CSP half is only ever
  exercised in a real build (F-182's blind spot): **`verify:deploy` is part of this WP's gate.**

### Guards and specs to write

- **`scripts/service-worker.test.mjs`** (house style: comment-stripped source reads,
  guard-the-guard included):
  - `sw.js` contains no reference to `index.html`, `main-`, `chunk-`, `styles-`, `polyfills-`
    in any cache operation — the F-181 invariant as a regex-able property;
  - the fetch handler gates on `mode === 'navigate'`;
  - `offline.html` exists, contains **no `<script>`**, and stays under 8 kB;
  - the registration file passes `updateViaCache: 'none'`.
- **Karma spec** for the initializer: registers when the API exists, no-ops (without throwing)
  when it does not, never blocks boot on rejection.
- Mutation-verify both (cache `index.html` in a scratch copy → guard names it; drop the
  registration → spec red).

### Done criteria

Build emits both files; devtools offline test against a **production build** shows `offline.html`
on navigation and untouched behavior online; `verify:deploy` green; after the deploy train, a
Lighthouse run on the live origin recorded in the roadmap (PS-11 expects ≥ 80; the 145 kB
transfer bundle should clear it comfortably); `bubblewrap doctor`/validate accepts the site as
installable. **Effort: M** — small code, large blast-radius analysis, already done above.

## WP-2 — the deletion-request page (PS-13)

A standalone static component at `/delete-account` in the legal family: the two paths stated
plainly (signed in: profile → Delete account, with a `routerLink`; cannot sign in: mail
`privacy@itrippy.net`, delivery-verified since F-270). Linked from the privacy policy's deletion
section; sitemap entry added in the same commit (origin-contract). This page's URL is what
PS-30's Data safety form declares. Spec: a small render spec in the legal pages' mould. **Effort:
S** — rides any deploy train.

## WP-3 — store listing assets pipeline (PS-14)

Extend `scripts/brand-mark-sizes.ps1` (its `Write-Mark` bitmap plumbing generalizes):

- **512 icon**: the PWA 512 already exists and Play applies its own masking — re-emit a copy to
  `docs/brand/store/` so console uploads never depend on shipped-asset paths.
- **Feature graphic 1024×500**: new `Write-Banner` function — brand background, mark centered at
  ~70% height, no text (text in feature graphics ages badly and localizes worse).
- **Screenshots**: owner-captured from the closed-testing build (real device beats emulator for
  status-bar honesty); a short capture checklist appended to the roadmap at execution time.

Outputs land in `docs/brand/store/` — outside both asset-weight walked directories, deliberately.
ASCII-only in the `.ps1` (the PowerShell 5.1 BOM trap is documented in CLAUDE.md). **Effort: S,
free merge** (scripts + docs only).

## WP-4 — the wrapper project (PS-20, PS-21, PS-22)

- **`android/` at repo root, committed** — `bubblewrap init --manifest
  https://itrippy.net/manifest.webmanifest` output plus `twa-manifest.json` (the regeneration
  source of truth). Ignore inside it: `.gradle/`, `build/`, `local.properties`, `*.keystore` —
  **the upload keystore never enters git** (PS-23's custody note).
- **`applicationId: net.itrippy.app`** (proposed; owner confirms before first upload — immutable
  after). `appVersionCode`: date-based `YYYYMMDDnn`.
- **Target SDK 36 by hand** (PS-21): Bubblewrap templates 35 today; edit the generated Gradle
  config, and expect `bubblewrap update` to regress it — which is why the guard exists.
- **`scripts/android-project.test.mjs`** — the drift guard, house style: `targetSdkVersion ≥ 36`
  in the Gradle source; `applicationId` agrees between Gradle and `twa-manifest.json`;
  `appVersionCode` matches the date format; **skips cleanly with a named reason when `android/`
  does not exist yet**, so it can merge before the project does.
- **`netlify.toml`**: append `':(exclude)android'` to the build-ignore (batched into WP-1's
  deploy train — the edit itself triggers a build).
- Build environment: the Windows desktop (Bubblewrap fetches its own JDK/Android SDK; note the
  choice in CLAUDE.md's two-machines table when it happens). **Effort: M. Depends on nothing but
  D-1; upload depends on PS-01.**

## WP-5 — Digital Asset Links (PS-24)

Written **only when the Play App Signing fingerprint exists** (after PS-23) — no placeholder
ever: F-183's lesson is that a placeholder DAL fails exactly like a missing one while looking
finished. One commit carries: `public/.well-known/assetlinks.json` (real fingerprint,
`package_name` = the WP-4 `applicationId`) **and** `scripts/assetlinks.test.mjs` — parses, one
colon-form SHA-256 fingerprint, `delegate_permission/common.handle_all_urls`, package agrees with
`twa-manifest.json` (extending WP-4's guard into a biconditional once both files exist). Verify
live with Google's statement-list tester **and** a real install launching chrome-less — the
browser bar appearing is the DAL failure mode, and it is only observable on a device.
**Effort: S, one deploy.**

## WP-6 — demo content for review (PS-12, the code half)

Deliberately **no seeding script**: it would write to production, and a script's convenience is
not worth normalizing production writes for a one-time task. The owner creates the review
account and one demo trip by hand (photos, a split expense, an itinerary item, chat); a
ten-line checklist gets appended to the roadmap's PS-12 row at execution time. RLS isolates the
account by construction. **Effort: S, owner-led.**

---

## Sequencing for efficiency

```
Wave 1 (now; web value regardless of the store):     WP-1 + WP-2 + netlify-ignore line   → ONE deploy train
Wave 2 (now; free merges):                           WP-3, WP-4's guard (skip-cleanly form)
Wave 3 (after PS-01, account exists):                WP-4 project commit                  → free (ignore rule live)
Wave 4 (after PS-23, fingerprint exists):            WP-5                                 → one deploy
Owner-parallel throughout:                            PS-01/02/03 (account, testers, D-decisions), WP-6
```

Three rules for executing sessions: **each WP is its own plan-mode pass and PR** (this document
is the input, not the substitute — WP-1 especially deserves its own mutation list); **batch
deploy-touching WPs into trains** per the deploy budget; **every new guard is mutation-verified
red before green** (house rule, no exceptions earned here).

The exit state: `bubblewrap build` produces an installable AAB from a repo where every Android
artifact is versioned, every drift direction has a guard, and the web app got a real offline
page, a deletion-request URL and a listing-asset pipeline out of the deal — value that stands
even if the store road stops.

## Changelog

- **2026-08-15** — written; constraint map verified against source the same day.
