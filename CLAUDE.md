# trippy

Web app (Angular), targeting desktop and mobile browsers.

## App concept

**trippy** is a shared "experience" hub for trips, events, and gatherings. A group creates an *Experience* (e.g. "Tahoe Trip 2026," "Sarah's Wedding"), invites members via a share link, and everything tied to that event lives in one place: a collaborative photo/video timeline, and expense tracking with flexible splitting and payment links (Venmo/Cash App/PayPal).

The differentiator vs. plain photo-sharing or expense-splitting apps: it unifies memories + money + logistics around a single shared event, rather than solving only one piece.

### MVP scope

1. Experience CRUD + invite link + membership (plus **in-app friend invites** since 2026-08-05 —
   `experience_member_invites`, accepted via `accept_experience_invite()`; the share link remains
   for people who aren't on trippy yet). The **U** was missing until 2026-08-05 and is now
   `update_experience` (F-142); itinerary items became editable the same day (F-145)
2. Photo/video upload, shared chronological timeline, comments/reactions
3. Expenses: manual entry, split evenly / by amount / by percentage, running balances
4. Payment deep-links (Venmo/Cash App/PayPal) + mark-paid

Deferred post-MVP: AI receipt scanning, AI captions/search/highlights, face grouping, stories, memory books, trip planning tools.

Built beyond the MVP list: a **map** view (`/map`, Leaflet + Nominatim geocoding — see
`audit/ACCEPTED.md`), a **calendar** view, a **friends** graph, and four **themes** including
"trippy". Maps used to sit in the deferred list above, which quietly told the feature auditor not
to look at a shipped feature with third-party network egress.

Cut from scope (2026-08-02): shared documents per experience (originally MVP item 5) — decided
against building it. The `documents` table and its policies were dropped by the `drop_documents`
migration; no storage bucket was ever created for it.

## Stack

- **Framework:** Angular 20, standalone components, esbuild/Vite-based `@angular/build:application` builder (`ng serve` / `ng build`)
- **Styling:** Tailwind CSS (v3), auto-detected by the Angular CLI build via `tailwind.config.js`
- **Backend:** Supabase (Postgres, auth, storage, realtime) — chosen over a custom ASP.NET Core API to avoid standing up auth/storage/realtime infra solo before any product work exists. A thin custom service (Edge Functions or a small sidecar) can be layered in later for AI features (receipt OCR, embeddings/search).
- **Entry point:** `src/main.ts`
- **Config:** `angular.json`

## Directory layout

- `src/app/` — application source (components, routes)
- `src/index.html`, `src/main.ts`, `src/styles.css` — app shell, bootstrap, global styles
- `public/` — static assets copied as-is into the build output (favicon, etc.)
- `supabase/migrations/` — the deployed schema, and the source of truth (see Database migrations)
- `supabase/schema.sql` — annotated reference for that same schema; `supabase/seed.sql` — dev seed
- `scripts/` — db-push wrapper, schema-sync checker, seed guard, RLS probe harness
- `audit/` — the findings ledger, accepted tradeoffs, auditor conventions, per-lane reports and
  probes. `audit/README.md` maps which file answers which question
- `angular.json` — build/serve/test targets

## Common commands

```
npm start                # ng serve — dev server at http://localhost:4200
npm run build            # production build to dist/trippy
npm run watch            # dev build in watch mode
npm test                 # ng test (Karma/Jasmine) — WATCH MODE; hangs in automation
npm run test:ci          # ng test headless, single run — use this one in a script or agent
npm run lint             # ng lint
npm run typecheck        # tsc --noEmit; catches what the build tolerates
```

## Dependencies

- **Node v22.12.0, npm 10.9.0** (measured 2026-08-04). This file previously said v22.16.0 / npm
  11.4.2; that version is not installed on this machine and nothing depended on the difference.
- **Node version is managed by nvm, and the version floor is a real tripwire.** The Angular CLI
  refuses to run below `v20.19` or `v22.12` — it exits with a "Please update your Node.js version"
  message *instead of* the usual CLI output, so `npm start` fails with nothing that looks like a
  build error. nvm's `default` alias was `20.9.0` on 2026-08-04, which is under the floor and made
  every `ng` command in a fresh shell fail this way. Fixed by pointing the alias at the already
  installed 22.12.0 (`nvm alias default 22.12.0`) and adding **`.nvmrc`** pinning `22.12.0`, so
  `nvm use` in the repo selects it without argument.

  Two things this means in practice: nvm's default lives in `~/.nvm/alias/default` (outside the
  repo, so no CI check can see it drift), and `node --version` inside an already-running shell
  reflects the `PATH` that shell started with — verify a version change with a *new* login shell,
  not the current one.
- Angular CLI 20.3.x as a **devDependency**, so every `npm run` script and CI use the local copy;
  a global `npm install -g @angular/cli` is optional convenience. `npx ng version` → CLI 20.3.32,
  Angular 20.3.27. There is **no** global `ng`, which is why `~/.zshrc` guards its
  `source <(ng completion script)` line with `command -v ng` — unguarded, it printed
  `command not found: ng` in every new shell.

## Git

Repo was initialized automatically by `ns create` with an initial commit; the project was later pivoted from a NativeScript mobile app (Android/iOS) to a plain Angular web app, dropping all NativeScript/native-platform scaffolding.

## Long-term production goals

- **Native Android/iOS apps** — a stated long-term goal, evaluated 2026-08-04 in
  `docs/mobile-evaluation.md`. Recommendation is a sequence, not a single decision: PWA first, then
  Capacitor once store presence is wanted, and **not** a NativeScript return or a React Native
  rewrite — 21 templates and 492 Tailwind attributes now exist that did not when this repo pivoted
  away from NativeScript on 2026-07-29, so that move is no longer cheap in reverse.

  Four things follow from it that affect work happening now, listed here because they are easy to
  forget while doing something else:

  - The **hosting decision gated mobile too** — resolved 2026-08-04: `itrippy.net` now serves the
    app, and `public/_headers` already carries the `/.well-known/apple-app-site-association`
    content-type rule universal links need (inert until an app exists). Email confirmation/reset
    links land on the live domain, which is the deep-link entry point a future app will claim.
  - **Several open findings are mobile-blocking**, and are on the backlog for web reasons anyway:
    F-147 (HEIC — a certainty on iOS, where phones shoot HEIC by default), F-140 (video promised,
    absent), F-151 (zero indexes; worse on mobile networks), F-127 (session storage hygiene —
    `localStorage` in a WebView is neither secure nor durable).
  - **Push notifications and offline** are the two large additions mobile actually requires. The
    `notifications` table is now read, dismissible and written by two triggers (F-143, 2026-08-05),
    so the in-app half exists; what mobile adds is *delivery* — push, when the app is closed —
    which is the reason an app stays installed.
  - **Retiring magic link removed a mobile blocker** without setting out to — email-link sign-in on
    mobile needs the universal-link machinery for *every sign-in*, not just recovery.

## Open decisions

- **Payment provider integrations** — deep-links shipped 2026-08-03 (`src/app/experiences/payment-links.ts`); still **no** direct payment API integration, since each provider's policies/APIs vary and trippy deliberately handles no funds and no credentials. See the payment-link entry in `audit/ACCEPTED.md` for what leaves the app.
- **AI provider** — not yet chosen (OpenAI suggested in original planning) for post-MVP receipt scanning/search/highlights.
- **Auth migration** — **done for email/password** (`docs/auth-roadmap.md`, phases 0/1/4 shipped
  2026-08-03): magic link is gone, sign-in is email + password, with signup, password reset and
  change-password. **Google (its Phase 2) is planned but skipped**, so `handle_new_user` has no
  `full_name` handling yet; Facebook (Phase 3) is deferred. **Production sign-in was re-enabled
  2026-08-04** once hosting shipped: Site URL `https://itrippy.net`, redirect list
  `https://itrippy.net/**`, boundary re-measured (see the auth configuration section), signups
  turned back on the same day.
- **Hosting** — **decided 2026-08-04: Netlify**, live at `https://itrippy.net` the same day. See
  the "Hosting (Netlify)" section for what shipped and what the decision was actually weighed on.
  This was the most blocking open decision in the project; closing it unblocked the F-118 rollout
  (done, same day), the SPA-rewrite/CSP half of F-044 (shipped in `public/`), and the
  universal-link prerequisites `docs/mobile-evaluation.md` needs. From that cluster: uptime
  monitoring (F-171) shipped 2026-08-04/05, client error reporting (F-180) shipped 2026-08-07 —
  still open is F-168's deliverability outcome. **2026-08-05: automatic
  deploys are paused** — free-tier credits exhausted; see the Hosting section before expecting a
  push to `main` to reach production.

## Verified working

**Verified 2026-08-04** (at `9a4a711`, on `main`): `npm run lint`, `npm run typecheck`, **209
specs** via `npm run test:ci`, the production build (551.88 kB raw / 138.49 kB transfer initial —
unchanged by the photo pipeline work, which lands in the lazy experiences chunk),
`npm run db:check-sync`, `npm run audit:check-ledger` (178 findings, one canonical row each), and
`npm audit --omit=dev` (0 vulnerabilities) all pass. RLS probes **36/36 baseline, zero skips**,
against dev — re-run this pass because the `media_thumbnails` migration changed a storage policy.

**21 migrations, all 21 applied to both projects** — and this time that claim was checked the
expensive way. `db:status` reports 21/21 on each, *and* a full type-level diff of the two **live**
schemas (`supabase gen types --linked` against each) returns nothing. Those are different claims,
which is the day's main lesson: both projects sat at matching migration history this morning while
their schemas differed in two places, in opposite directions. Dev carried a `media.thumb_path`
column no migration declared (F-176); production carried a `default auth.uid()` on
`itinerary_item_attendees.invited_by` that no migration declared (F-177). Both were hand-applied,
both are now reconciled — and **nothing in CI could have found either** (F-178, open). A green
`db:check-sync` compares two files; it has never compared either one to a database.

Not re-run this pass: the auth/password-change/reset-enumeration probe suites
(`audit/probes/suites/`), last green 2026-08-04 during the F-130…F-136 work — the
password-change suite has one permanent skip until the dev audit user gets a ≥8-char password.

What this section still cannot tell you: the toolchain being green says nothing about the
**dashboard** configuration, which lives in no file here — and round 9 showed it says nothing about
Supabase's *own* behaviour either, which changed the redirect boundary server-side between two
audits with nothing in this repo to record it (F-134). A fully green verification run coexisted with
production's Site URL being `http://localhost:3000` (F-118) for as long as this section existed, and
with two undeclared schema objects for as long as F-176/F-177 went unnoticed. Green means the code
compiles and behaves; it never meant the system is sound.

Also unverified here: the two projects run **different PostgREST versions** (dev 14.15, production
14.5, observed 2026-08-04). Supabase manages that, nothing in this repo pins it, and it means dev can
behave differently from production for reasons no file here records — the F-134 pattern again.

Date this section whenever it's re-verified, and say what you *didn't* check. An undated "it works"
claim can't decay visibly: this one previously described only the scaffold's Welcome screen and
survived unchanged through 18 components and 17 routes. The spec count sat at 78 for three merges
that added twenty.

## Supabase projects

Two projects. `ng serve` uses the dev one via `fileReplacements` in `angular.json`; a production
build uses the other.

| | ref | used by |
|---|---|---|
| **dev** | `iyajwrexifaeqqnkepvy` | `environment.development.ts`, i.e. `ng serve` and `npm test` |
| **production** | `mbbgexgpxcljjukjkgav` | `environment.ts`, i.e. `ng build` |

Dev has its own auth users, unrelated to any production account. Production's user table was
emptied on 2026-08-03 (`docs/auth-roadmap.md` Phase 0), and signups were re-enabled 2026-08-04
when hosting shipped — so **production holds real user data from the first signup on**. Every
"zero users, so low stakes" judgement in older findings (F-139's INFO severity, for one) dates
from before that flip and should be re-read accordingly.

## Hosting (Netlify)

Decided and shipped 2026-08-04: Netlify, live at **`https://itrippy.net`** (`www` 301s to the
apex), site name `itrippy`, deploying `main` from GitHub on push. Chosen over Cloudflare Pages
and Vercel for one dominant reason: **it needed no nameserver migration** — `itrippy.net` stays
on Squarespace DNS, where Resend's DKIM/SPF records live, and moving that zone mid-F-168 (spam
deliverability tuning) was the risk that ruled Cloudflare out. Vercel fell to its free tier's
non-commercial clause. Bandwidth was a non-factor: photos and API traffic go browser↔Supabase
directly; the host serves only the ~140 kB app shell.

**Update 2026-08-05 — automatic deploys are paused, so pushes to `main` currently reach GitHub
but not production.** Netlify's free plan meters ~15 credits per production deploy against
300/month (~20 deploys), and the auto-deploy-on-push default consumed all of August's allowance in
the first four days — a cost dimension the 2026-08-04 decision never weighed (Cloudflare Pages and
Vercel don't charge per deploy; worth re-weighing only if this recurs after the cadence changes).
Two dashboard switches were then set deliberately: **builds are Stopped** and **auto-publishing was
Locked**, pinning the live site to `main@304ecf4` — which means production is *behind* `main`
(`3a8562c` and `07880ca` were skipped, "account credit usage exceeded").

**The CLI path was tried on 2026-08-05 and it does not work either — confirmed, not assumed.**
`npx netlify deploy --prod --dir dist/trippy/browser`, authenticated and correctly linked to
`itrippy`, answers **`JSONHTTPError: Forbidden`**. Production still serves `main-PNUMAR2U.js` while
the verified local build is `main-JTA3RCIJ.js`. So the sentence below is now measured: **until the
billing cycle resets or the team upgrades, no production deploy path works at all** — the pause is
team-wide and the CLI is not an escape hatch from it.

**Watch the order of operations if you try the CLI.** It asks "unlock deployments for production
context?" *before* discovering it cannot deploy, so answering yes flips the switch and the deploy
then fails — protection off, nothing gained. That happened on 2026-08-05 and was put back the same
day; published deploy `6a7339eae2563300083c8e35` (`304ecf4`) is **LOCKED** again, verified by
reading the deploy list rather than trusting the call:

```
npx netlify api lockDeploy   --data '{"deploy_id":"6a7339eae2563300083c8e35"}'
npx netlify api listSiteDeploys --data '{"site_id":"2a0e7031-4e97-4b9b-9709-1d2086c2797b"}'
```

So **both** protections are on: builds Stopped *and* the published deploy locked. Either alone
would hold today; together they mean re-enabling builds later cannot silently resume
auto-publish-on-push, which is what consumed August's credits in four days.

All of this is dashboard state, recorded here only — which is precisely why it drifted within a day
of being written down, and why the two commands above exist as the way to check rather than
remember.

Also observed 2026-08-04/05: routine bot probes against the live domain — `POST /xmlrpc.php`,
`GET /wp-admin/install.php` from rotating IPs with WordPress-scanner user agents — all 404ing
harmlessly. A static bundle has no server code to exploit; these are background noise, not
incidents. The boundaries that matter remain Supabase RLS and the CSP in `public/_headers`.

Everything the host does is config-as-code in the repo:

- **`netlify.toml`** — build command, publish dir (`dist/trippy/browser`), and the one thing the
  UI cannot express: deploy previews and branch deploys build `--configuration development`, so
  preview URLs talk to the **dev** Supabase project, never production. Node version comes from
  `.nvmrc`.
- **`public/_headers`** — CSP (inline theme script allowed by sha256 hash; regeneration
  instructions in the file), nosniff, frame denial, referrer/permissions policies, HSTS
  (`max-age` only — deliberately no `includeSubDomains`), and the
  `/.well-known/apple-app-site-association` content-type rule for future universal links. The
  Angular build copies `public/` into the output verbatim, so these deploy with every build.
- **`public/_redirects`** — the SPA fallback. Never add `!` to it; a forced rewrite would serve
  HTML in place of the AASA file.

DNS at Squarespace: apex A → Netlify's load balancer, `www` CNAME → `itrippy.netlify.app`,
Resend records untouched. All of it verified live 2026-08-04: CSP byte-identical on the real
domain, deep routes 200, cert valid, our HSTS winning on the custom domain (Netlify's stricter
variant applies only on `*.netlify.app`). Two lessons from the setup worth keeping: a typo'd
CNAME **still resolves** because `*.netlify.app` wildcard-resolves — resolution proves nothing,
`dig` the authoritative servers (`nsc1-4.squarespacedns.com`) instead; and headers can only be
verified on a deployed URL, never locally.

One production-only trap, found live 2026-08-04: Angular's critical-CSS inliner (Beasties, prod
builds only) rewrites the stylesheet link to `media="print" onload="this.media='all'"` — an
inline event handler the CSP rightly blocks, leaving the full stylesheet stuck on `media="print"`
and the app unstyled. `inlineCritical` is therefore **off** in `angular.json`'s production
optimization block; don't re-enable it while the CSP stands. The dev configuration skips the
inliner, which is why no local check caught it — verify CSP interactions against the *production*
build's `index.html`, not dev's.

**Netlify's splat only matches at the end of a pattern.** `/*.js` matches *nothing* — the splat
consumes the rest of the path, so any suffix after it can never match. A rule written that way
deploys without complaint and silently does nothing, which is how F-181's first fix reached
production looking correct and changing no behaviour. Asset rules must use trailing-splat
prefixes (`/main-*`, `/chunk-*`, `/polyfills-*`, `/styles-*` — the four hashed prefixes the
production build emits). Same lesson as the inliner above, one layer out: **a config file that
parses is not a config file that works.**

**A local `npm run build` is not byte-identical to Netlify's**, and the difference is load-bearing
for exactly the manual deploy path above. The CSP allows `index.html`'s inline theme script by
sha256, and a hash is over bytes: git checks the file out CRLF on Windows, so a build here produced
a script the CSP rejects, while Netlify's Linux build (LF) matched. CI and auto-deploys were never
affected — `netlify deploy --prod` from this machine would have been (F-216). `.gitattributes` now
pins `eol=lf` on `src/index.html`, `public/_headers` and `public/_redirects`; `check:deploy` is what
caught it. **Run `npm run verify:deploy` before any manual deploy**, and treat a line-ending
difference as a real disagreement rather than local noise.

Both of those are now checked, so neither has to be remembered:

```
npm run check:deploy       # against an existing dist/; also runs in CI after build
npm run verify:deploy      # build, then check
```

`scripts/check-deploy-config.mjs` compares the **built output** against the config that will serve
it: every inline `<script>` has a matching `sha256-` in `script-src`, the built HTML contains no
inline event handlers at all, every hashed filename prefix the build emits has a `_redirects` rule
(and no rule uses the dead `/*.ext` shape), the SPA fallback is present and unforced, and every
external origin in the source is allowed by some CSP fetch directive. Each check was verified by
reintroducing the real defect and watching it fail.

It reads only repo files, so it proves the build and the config agree — **not** that Netlify
honours them. That still needs a deployed URL, which is the standing lesson from all three of the
launch-day defects.

**Branch deploys are on, and they are the way to test any of this.** Push a branch and it builds
at `https://<branch>--itrippy.netlify.app`, on the *dev* Supabase project per `netlify.toml`.
Two gotchas that cost time on 2026-08-04: deleting the branch tears the deploy down (don't delete
until you've finished measuring), and enabling branch deploys does not retroactively build
branches pushed before — push again. Note preview builds use the development configuration, so
their filenames are **unhashed** (`main.js`, not `main-ABC12345.js`); a check that greps for
hashed names silently measures nothing there.

What this section does *not* cover: the Netlify dashboard state (build image, deploy
notifications, member list) lives in no file here — same class of unrecorded config as the
Supabase dashboard, same drift risk.

Monitoring (F-171), as of 2026-08-04, cadence re-measured 2026-08-05:
`.github/workflows/uptime.yml` checks that the apex serves `<app-root>`, the CSP header is present,
production Supabase auth is healthy (catches the free-tier week-of-inactivity pause), and a deep
route survives the SPA fallback. Alerting is GitHub's failed-workflow email to the repo owner.

**It is scheduled every 15 minutes and does not run every 15 minutes.** Measured over its first
16.4 hours: **9 runs where the cron implies 66** — 14% — with gaps of 45 to 158 minutes, median
138. GitHub deprioritises scheduled workflows on free accounts. So the honest promise is *an
outage is noticed in about two hours*, not fifteen minutes, and the worst observed blind window
was over two and a half hours. Tightening the cron would not help; the schedule is already four
times what gets delivered. This file said "probes every 15 minutes" until it was measured — the
kind of claim that reads as a fact and is really a request.

The other standing limit: **scheduled workflows die silently after 60 days without repo activity**.
Both together are why the real 5-minute checks below exist.

**UptimeRobot (5-minute checks) — `scripts/setup-uptimerobot.mjs`.** Defined as code, not clicked,
because dashboard-only configuration is the drift this file complains about everywhere else:

```
npm run monitors:setup:dry   # print the monitors, call nothing, no key needed
npm run monitors:setup       # create whatever is missing, then read back and verify
```

Three URLs at the free plan's 300s floor: the apex, a deep route through the SPA fallback, and
production Supabase auth (with the `apikey` request header — that endpoint answers 401 without it).
The page checks are **keyword** monitors asserting `<app-root>`, not plain HTTP checks: the failure
worth catching is a 200 serving the wrong thing, which is exactly what F-181's superseded chunks and
a broken SPA fallback both look like. It refuses to run if no alert contact is Active — a monitor
that watches in silence is indistinguishable from never having set one up.

**Idempotent by URL, not by name.** The apex had been monitored by hand as `itrippy.net`, and name
matching would have created a second monitor on the same URL rather than noticing. It is gone now
(deleted 2026-08-05 and replaced by the keyword version), so **all three monitors are the ones this
script defines** and the account holds nothing that only exists in the dashboard — which was the
point. The URL matching stays: it is what makes a hand-made monitor visible to the script instead
of silently duplicated, and what lets this file remain the record of what is watched.

Needs `UPTIMEROBOT_API_KEY` in `.env.audit` (the account's **main** key).

Three things learned setting it up, all of which would otherwise be rediscovered the hard way:

- **The legacy v2 API is unusable here.** It reports the account's own email contact as
  `status: 1` — "paused" in every client library's enum — while v3 and the dashboard say Active,
  and *every* v2 `newMonitor` call fails with "You are not allowed to use some settings with your
  current plan", including a bare HTTP monitor with no optional settings. Bisected: not the keyword
  type, the custom headers, or the alert-contact syntax. The script is v3-only for both reads and
  writes.
- **v3's create schema is not published** (no OpenAPI document is served). The shape in the script
  was derived by driving the endpoint and reading its validation errors — required fields are
  `friendlyName`, `url`, `type`, `interval`, `timeout`, plus `keywordCaseType` whenever
  `keywordType` is set, and `assignedAlertContacts` as `[{alertContactId, threshold, recurrence}]`.
- **10 requests/minute on the free plan**, and this script spends two or three per run. Re-running
  while iterating trips it; the script says so and exits without changing anything rather than
  showing a stack trace. Wait a minute rather than retrying in a loop — each retry spends a request
  and keeps the limit tripped.

**The GitHub workflow stays.** UptimeRobot's "custom headers" are custom *request* headers — it
cannot assert that a *response* carries one, so **the CSP check has no equivalent there** and lives
only in `uptime.yml`. The workflow is also the free fallback if the UptimeRobot account ever
lapses. The two overlap on purpose; only the CSP check is unique to one of them.

The Supabase step needs the publishable key — `/auth/v1/health` answers **401** without an `apikey`
header, on both projects, so the original keyless version failed every run from the moment it
shipped until `9b9ff56` fixed it on 2026-08-05 at 03:14 UTC. Every run since has passed. Anyone
reading a red run from before that time is looking at the workflow being wrong, not production.

Both alert channels confirmed 2026-08-04: GitHub failed-workflow email and Netlify deploy-failure
email (dashboard toggles both — recorded here only, drift unwatched).

**Client-side error monitoring shipped 2026-08-07 (F-180, closing the F-044 remainder).** Browser
errors and CSP violations now leave the device: `AppErrorHandler` and a `securitypolicyviolation`
listener report through `src/app/core/error-reporter.ts` (deduped, 10-per-session cap, pathname
only — never query or fragment) into the write-only `client_reports` table, which purges itself
at 30 days. The read path is `recent_client_report_count()`, a definer RPC callable by anon — the
one deliberate exception to the no-anon-EXECUTE rule, returning a bare integer so `uptime.yml`
can alert (threshold 25/24h) with only the publishable key. Probe suite:
`npm run audit:probe:client-reports` (10/10 on dev, 2026-08-07). The migration is on **both**
projects; the client half reaches production with the first deploy after the freeze lifts, so
until then production's count is honestly zero — nothing reports yet, which is the pre-F-180
state, not a healthy signal. CSP violations are captured by the in-page listener rather than a
`report-uri` (Supabase can't accept header-less report POSTs); the one blind spot is a CSP so
broken the app's own JS never runs — that case still needs the uptime workflow's header check.

## Supabase auth configuration (dashboard-only)

Per project, under Authentication. Recorded here because it exists nowhere else in the repo, it can
drift with no CI check noticing, and **the Site URL alone can be the whole vulnerability** — which
is exactly what F-118 was.

| | Site URL | Redirect URLs | new signups | confirm email | SMTP |
|---|---|---|---|---|---|
| production `mbbgexgpxcljjukjkgav` | `https://itrippy.net` | `https://itrippy.net/**` | **on** | on | **Resend** (`no-reply@itrippy.net`) |
| dev `iyajwrexifaeqqnkepvy` | `http://localhost:4200` | `http://localhost:4200/` | on | **off** | built-in (shared) |

Production row is the **F-118 rollout, executed 2026-08-04**: Site URL flipped from the deliberate
`https://sign-in-disabled.invalid` placeholder to the live domain, the `/**` entry added, and
signups re-enabled — the first time production sign-in has been functional *on purpose*. The Site
URL and the whole redirect boundary were **measured** the same day (13-candidate probe, see below);
the Redirect URLs list was entered by the owner. Note the dashboard change took a few minutes to
reach GoTrue: the first probe after saving still measured the old Site URL, so probe after a delay
before concluding anything. Dev row unchanged, verified 2026-08-03. Production runs custom SMTP
through Resend (`itrippy.net` verified), which lifted the built-in 2-emails/hour cap (F-166).
F-168 (confirmation emails landing in spam) got its first live data point 2026-08-04: the first
real production signup's confirmation arrived in the **inbox** (Gmail). One recipient at one
provider — encouraging, not closing; F-168 should stay open until a couple more providers
(Outlook is the usual offender) have been seen, but the DMARC/SPF work is no longer urgent.

**The rule GoTrue actually applies**, measured rather than assumed:

1. Any *path* on the Site URL's **exact scheme+host+port** is accepted, regardless of the Redirect
   URLs list. Same host on another port, or the same origin on another scheme, is rejected.
2. The Redirect URLs list governs *other* origins.
3. **Any loopback IP literal is accepted regardless of either** — the whole of `127.0.0.0/8` and
   `::1` in any spelling, on **any scheme, any port, any path**, on both projects
   (`net.IP.IsLoopback()` semantics: `127.255.255.254` is in, `128.0.0.1` is out, `127.1` is out).
   So an allow-list does not mean "Site URL only"; it means "Site URL plus all of loopback".
   Non-loopback lookalikes (`http://evil.localhost:4200/x`, `http://127.0.0.1.attacker.example/x`)
   are correctly rejected. **This is F-134, re-graded HIGH on 2026-08-04** now that production has
   real users and a working sender: the publishable key is in the shipped bundle, so anyone can
   `POST /auth/v1/recover` for a known address with a loopback `redirect_to`. Nothing in this repo
   can change it — **accepted 2026-08-07**, see below and `audit/ACCEPTED.md`.
4. **`localhost` by name** is admitted at any port *only* when the Site URL's host is `localhost`,
   and only on the Site URL's scheme.

Rules 3 and 4 replace what this section long described as one unstable "loopback" rule. The auth
lane characterised the real behaviour on 2026-08-04 with 60 measurements across both projects
(`audit/reports/auth/2026-08-04-auth.md`, F-134): **the boundary is deterministic**, and the
dev/production difference is rule 4, not drift. There has been exactly **one** drift event
(round 8 → round 9 on dev), not one per round — an earlier note here claiming "three
measurements, three shapes" was wrong, and that belief is part of why the setting went
unmonitored. Re-measure it, but expect stability and treat a change as an event worth filing.

**Rules 3 and 4 are one branch of upstream source, read 2026-08-07 rather than inferred.**
`IsRedirectURLValid` (`supabase/auth`, `internal/utilities/request.go`) checks the Site URL origin
first — skipping the *port* comparison when the host is localhost, which is rule 4 exactly — then
short-circuits on any IP-literal host:

```go
} else if ip := net.ParseIP(refurl.Hostname()); ip != nil {
    return ip.IsLoopback()
}
```

That `return` is before the allow-list loop, so loopback is admitted and every *other* bare IP is
refused without the allow-list ever being consulted. The adjacent comment gives the intent (RFC 8252
§7.3: native apps need variable loopback ports) and **no configuration field gates it**, in
v2.195.0 or in current master. Three consequences worth not rediscovering:

- Asking Supabase to disable it per project — the 2026-08-04 fix sketch's first step — has its
  answer already: there is no such setting. A feature request is fair; expect "working as intended".
- **`flowType: 'pkce'` is not a fix**, and must not be mistaken for one. `getFlowFromChallenge()`
  picks the flow from whether the *caller* sent `code_challenge`; an attacker POSTing
  `/auth/v1/recover` omits it and gets an implicit-flow link regardless of how our client is
  configured. (We are on the auth-js default, `implicit`.)
- Tokens ride the **fragment** — `Location: http://127.0.0.1:8080/x#error=…`, confirmed live — and
  fragments never reach a server. So exploitation needs a loopback service serving JavaScript that
  reads `location.hash`, i.e. code execution on the victim's machine or a local account on a machine
  they share; a port that merely logs requests captures nothing.

Re-measure with `node audit/probes/archive/auth/2026-08-04-redirect-boundary.mjs` (read-only —
an invalid token consumes nothing and sends no mail). Last run 2026-08-07: unchanged on both
projects, GoTrue still v2.195.0.

`localhost` *by name* is admitted only when the Site URL's host is `localhost` (dev qualifies;
production rejects even `http://localhost:3000`, its own former default) — which is why the two
projects look like they run different rules. Integer/hex hosts (`http://2130706433:8080`),
IPv4-mapped `[::ffff:127.0.0.1]` and `169.254.169.254` never reach GoTrue at all: Supabase's edge
WAF answers 403 with no `Location`, which is a different thing from acceptance and easy to
misclassify.

The 2026-08-04 run also confirmed the boundary that matters: `itrippy.net` deep paths and query
strings accepted; `www.`, `evil.itrippy.net`, `itrippy.net.attacker.example`,
`itrippy.netlify.app`, wrong scheme and wrong port all fall back to the Site URL. Note the
`https://itrippy.net/**` allow-list entry is **entirely redundant** with rule 1 — harmless, but
it admits nothing rule 1 did not.

A redirect GoTrue declines falls back to the Site URL — which is how the Site URL can be measured
without dashboard access:

```
GET https://<ref>.supabase.co/auth/v1/verify?token=<bogus>&type=magiclink&redirect_to=<candidate>
```

The landing URL is the allow-list's answer. Read-only: an invalid token consumes nothing and sends
no mail.

Consequences of the current state:

- **Production sign-in is live as of 2026-08-04.** The history matters for reading old findings:
  Supabase's default Site URL `http://localhost:3000` was delivering auth tokens to whatever a user
  ran on their own port 3000 (F-118, CRITICAL); it was parked on `https://sign-in-disabled.invalid`
  2026-08-03, then flipped to the real domain when hosting shipped. Real user data starts
  accumulating from the first signup — the "neither project holds real user data" line in the
  Supabase projects section is now false for production.
- **Deep links after sign-in work on production and dev**, dev via the exact-origin rule, production
  via both that rule and the explicit `/**` entry. `CLAUDE.md` asserted the opposite for weeks; it
  was wrong (F-125).
- **Dev has email confirmations off**, so signup completes with no inbox. Production keeps them on;
  `signUpWithPassword`'s "check your inbox" branch ran against a live production signup for the
  first time on 2026-08-04 (owner test signup) and worked end to end: email delivered to the
  inbox (Gmail — F-168's first live data point), confirmation link landed back on
  `https://itrippy.net` correctly.

The rule when adding entries: **exact origin plus a path wildcard** — `https://example.com/**`. Never a
bare wildcard, and never a wildcard in the host. A too-broad entry is what would make
`safeReturnUrl` (`src/app/auth/return-url.ts`) the only thing standing between a crafted
`/login?returnUrl=…` link and a leaked auth token.

## Database migrations

The Supabase CLI is a devDependency. Schema/RLS changes go through versioned migrations in
`supabase/migrations/`, **not** by pasting SQL into the dashboard:

```
npm run db:new -- <name>   # create supabase/migrations/<timestamp>_<name>.sql
npm run db:which           # which project is currently linked
npm run db:status          # local vs remote migration history
npm run db:push            # apply pending migrations to the linked project
npm run db:push:dry        # preview what db:push would apply, without applying it
npm run db:seed            # seed dev with test data (refuses anything that isn't dev)
npm run db:seed:dry        # preview the seed
npm run db:link:dev        # switch the link to dev
npm run db:link:prod       # switch the link to production
npm run db:gen-types       # regenerate database.types.ts — after any table change
npm run db:check-live      # does the LINKED project's real schema match schema.sql? (F-178)
```

**The link is global state** in `supabase/.temp/project-ref` — there is no per-command target. So
`db:push` applies to whatever was linked last, which is the one genuinely dangerous thing about this
setup. `db:status` and `db:push` print the linked ref first for that reason. Apply to dev, verify,
then switch and apply to production.

Confirm with the user before pushing to production. `npm run db:push:dry` shows what would be
applied without applying it — a real dry run prints a `DRY RUN: migrations will *not* be pushed`
banner and `"dryRun": true`. If you don't see both, it wasn't one.

**Never dry-run by forwarding the flag** (`npm run db:push -- --dry-run`). In PowerShell the `--`
separator doesn't survive, and because `--dry-run` is also a valid *npm* flag, npm silently swallows
it instead of erroring — which once pushed a production migration for real (2026-08-03) in the
belief it was a preview. The wrapper now detects the swallowed flag via `npm_config_dry_run` and
**refuses with exit 1** instead of pushing, but treat that as a tripwire, not a workflow. The same
trap does not affect `db:new -- <name>`, whose argument is positional rather than a flag npm
recognises. `db:push` itself is a wrapper (`scripts/db-push.mjs`) that forwards flags explicitly, so
invoking it directly — `node scripts/db-push.mjs --dry-run` — works from any shell.

`db:seed` and `db:seed:dry` route through the same wrapper for the same reason, behind
`scripts/seed-guard.mjs`, which refuses to seed anything that isn't dev.

**After editing `seed.sql`, `db:seed` silently does nothing.** The CLI hashes each seed file into
the remote's `supabase_migrations.seed_files` and executes only files it has never recorded; an
edited file gets a "hash update" and its SQL never runs, while the command still says "Finished".
To re-seed after an edit, first run `delete from supabase_migrations.seed_files;` in the **dev**
project's SQL editor, then `npm run db:seed` — and trust it only if the output contains
"Seeding data from supabase/seed.sql...". Full instructions live at the top of `seed.sql`.

Docker is **not** installed here. `db:new`, `db:push`, `db:status` and `migration repair` all connect
straight to the remote and work fine. `db pull`, `db diff` and `db dump` need a shadow database and
will fail — don't reach for them.

`supabase/schema.sql` is no longer the source of truth. It's the annotated reference: one readable
file with the reasoning behind every table and policy, which migrations don't preserve. Keep it in
sync **in the same commit as the migration** — the migrations are what's real.

That sync is enforced, not remembered:

```
npm run db:check-sync      # also runs in CI
```

It compares the objects each side declares — policies, functions, named constraints, extensions,
tables, **indexes**, and grant/revoke atoms (per privilege, object and role) — and fails naming exactly what's
missing from which side. It does **not** compare either file against the live database; only the
probes do that, and they test *behaviour*, not shape. Constraints in `schema.sql` must be
**named** (`constraint foo_length check (...)`) or the check can't see them. This exists because the
hand-sync promise lasted exactly one migration before the file went stale.

**That caveat is not theoretical, and it cost real time on 2026-08-04.** Both databases were carrying
an object no migration declared — dev a `media.thumb_path` column, production a `default auth.uid()`
on `itinerary_item_attendees.invited_by` — with `db:check-sync`, `tsc`, `db:status` and CI all green
throughout. The dev one surfaced only because a new migration adding the same column failed with
`42701`; the production one only because that prompted a manual `gen types` diff of the two projects.
Both are reconciled (F-176, F-177), and the check that would have caught them now exists:

```
npm run db:check-live     # compares the LINKED project's real schema to schema.sql
```

It reads `information_schema.columns`, `pg_policies` and `pg_indexes` from the linked project and
diffs them against what `schema.sql` declares — columns (type, nullability, default), policy names,
index names. Since `db:check-sync` already proves `schema.sql` and the migrations agree, matching the
live database against `schema.sql` gives live-vs-migrations transitively, without replaying SQL.

Three things to know before relying on it:

- **It checks whatever is linked**, and prints the ref first for the same reason `db:push` does. To
  cover both projects you run it twice, either side of a link switch.
- **It needs a database password**, in `.env.audit` as `SUPABASE_DB_PASSWORD_DEV` /
  `SUPABASE_DB_PASSWORD_PROD` (Project Settings → Database → Database password). The pooler URL
  `supabase link` writes carries only the user and host; the CLI keeps the password in the OS
  credential store, which this script deliberately does not read.
- **It cannot run in CI**, for that reason — so F-178 is *reduced, not closed*. Getting it into CI
  means database credentials in repo secrets, a decision nobody has made. `npm run test:scripts`
  (its unit tests) does run in CI; the live check does not.

Scope is columns, policies and indexes. Constraints, functions, grants and extensions are not
compared — each normalises badly (Postgres rewrites check expressions and reformats function bodies)
and a noisy check gets ignored, which is worse than no check. Both projects were verified clean by it
on 2026-08-04: **124 columns, 53 policies, 14 indexes**, identical on each.

Why this matters: before migrations existed, changes were hand-applied with no record. A block of
policy fixes was handed over as SQL, believed applied, and silently wasn't — leaving the client
calling an RPC that didn't exist. Nothing could have detected that. Don't go back to that workflow.

**A migration that changes a table also changes the TypeScript.** Regenerate in the same commit:

```
npm run db:gen-types       # rewrites src/app/core/database.types.ts from the linked project
```

`src/app/core/database.types.ts` is generated — never hand-edit it — and the Supabase client is
typed with it (`SupabaseClient<Database>`), so a renamed or dropped column becomes a **build
failure** instead of a runtime one. Before this existed, every `.from().select()` returned
effectively `any` and each store asserted its own hand-copied row shape through `as unknown as`,
which meant `npm run typecheck` stayed green while the app broke (F-152). Verified by simulation: a
renamed column produces 8 type errors.

Two consequences worth knowing:

- **`schema.sql` and `database.types.ts` are guarded by different things.** `db:check-sync` compares
  the reference against the migrations; `tsc` compares the *client code* against the generated
  types. Neither checks the other, and neither reads the live database — only the probes do.
- **Columns constrained by `check (x in (…))` rather than a Postgres enum arrive as `string`.** The
  narrowing lives in `src/app/core/db-enums.ts` and `theme-preference.ts`, one function per column,
  each falling back to the column's default. Add a value to a check constraint and that is the file
  to update.

If you ever do need the user to run SQL directly (something migrations can't express, or a one-off
inspection query):

- Give the SQL as a plain markdown code block in the chat response — never via the Bash tool (e.g. `cat <<'EOF' ... EOF`), since the tool-call wrapper can get copy-pasted along with the actual command and produce a confusing syntax error.
- Present the complete statement in its own fenced block, not interleaved with explanation or split across multiple partial snippets, and only ask the user to run it after that block.
- Every time you ask the user to run a migration — including a repeat ask later in the same conversation — reprint the full SQL again. Never say "run the SQL above" or "the command I gave earlier."

## Backups and restore (F-169)

Two commands, built and first exercised 2026-08-05:

```
npm run db:backup             # verified pg_dump of production + storage-file mirror
npm run db:backup -- --db-only   # skip the storage mirror, explicitly
npm run db:restore:rehearse   # prove the newest dump restores, end to end, into dev
```

`db:backup` dumps production's `public`, `auth` and `storage` schemas (custom format, privileges
kept — schema.sql declares explicit grant/revoke atoms and a restore must not resurrect a table
more exposed than the one that was lost), verifies the archive with `pg_restore --list`, writes a
row-count manifest alongside it, mirrors the `avatars` and `media` buckets incrementally, and
prunes old dumps (everything ≤14 days, newest per ISO week to 8 weeks, newest 3 unconditionally).
The mirror **never deletes local files**: a remote wipe is the disaster this exists for, and it
must not propagate into the last copy. **Supabase's own database backups exclude storage files on
every plan** — the mirror is not an optimization, it is the only copy of the photos.

Both scripts are **link-independent and hard-targeted**: backup connects to production by
constant, the rehearsal restores into dev by constant, and no flag can retarget either. The two
projects live on different poolers (dev `aws-0-ca-central-1`, production `aws-1-us-west-2`, both
Postgres 17.6 via the session pooler on 5432 — pg_dump cannot use the transaction pooler on 6543).
Needs the PostgreSQL 17 client tools (installed 2026-08-05, command-line tools only; `PG_BIN`
overrides the location) and, beyond the existing `.env.audit` keys, `SUPABASE_SERVICE_ROLE_PROD`
for the mirror. Everything lands in `~\trippy-backups\`, which holds real user emails, bcrypt
hashes and photos — **treat that folder like production itself**, and it is the thing to copy
offsite, encrypted, when an offsite destination is chosen (still open).

The rehearsal dumps dev first, restores the production dump into dev, verifies **every table's
row count** against the manifest, then restores dev from its own dump and verifies the round-trip
— two full restores per run, dev ends byte-identical (`db:check-live` green afterwards). Restore
order is load-bearing and documented in `scripts/db-restore-rehearse.mjs`; the real-restore
procedure for a dead production project is the same sequence into a fresh project. Three lessons
the first rehearsal (2026-08-05) actually caught, which is the point of rehearsing:

- **A combined `-t users -t identities` data-only restore loses every identity row** — pg_restore
  emits tables in TOC order, identities landed before users, and the FK discarded them silently
  (exit 0, "1 error ignored"). One invocation per table, in FK order. Row counts were the arbiter,
  not the exit code.
- `ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin` statements in the dump fail as non-superuser
  (11 ignored errors per restore). The *failures* are harmless — the target already has those
  defaults — but do not read that as "privileges are fine after a restore". Those very defaults are
  what re-grants ALL on every re-created object; see the next bullet.
- **pg_dump with `--schema` filters never dumps publications**, so a restore silently detaches
  every table from `supabase_realtime` and realtime stops. The rehearsal snapshots and re-adds
  membership; a real restore must do the same (the script's `restorePublication` is the reference).
- **A restore cannot narrow a privilege, so it silently un-hardens the database** (F-215, found
  2026-08-05 and the reason the security probes finally ran). `--clean` re-CREATEs every object,
  Supabase's default privileges grant ALL on it to `anon`/`authenticated`, and pg_dump's ACL output
  is **purely additive** — verified in the dumps: not one `REVOKE` for any public table. So a
  revoke the migrations made can come back. Measured, not assumed, and **not uniform**: `profiles`
  regained SELECT and `comments` regained UPDATE, while `media`'s revoked UPDATE survived — no
  mechanism examined explains that mix, so treat the blast radius of any given restore as unknown
  and *verify* rather than reason about it. On dev this re-exposed the payment handles (undoing
  F-186) and gave `anon` EXECUTE on eight definer functions (F-057), while the rehearsal printed
  PASSED — row counts were the only thing verified, and **counts cannot see a permission**. The
  rehearsal now re-applies `schema.sql`'s grant/revoke atoms after each restore and *verifies* them
  (`applyDeclaredGrants` / `verifyPrivileges`); **a real restore must run that step too**, or it
  rebuilds production with its hardening removed. Contrast the publication defect above: that one
  fails closed and visibly, this one fails open and silently.

Still open after 2026-08-05: no offsite copy, no automation (runs when run — by decision, after
meaningful data or schema changes), and restores log every user out (sessions are deliberately not
restored). F-169 is reduced, not closed.

## Auditing

Ten read-only audit agents in `.claude/agents/`, each owning one lane. Invoke the one that matches
the question; `trippy-security-auditor` and `trippy-auditor` together are the closest thing to "the
audit", since they own the probe-backed core between them.

All run on Opus except **`trippy-security-auditor`, which is pinned to Fable 5** (`model: fable` in
its frontmatter) — deliberate, because that lane is the deepest and most adversarial of the ten.
Don't "fix" that line to match the others.

| agent | owns |
|---|---|
| `trippy-security-auditor` | **all security** — RLS, definer functions, storage, tokens, client trust boundary, headers/CSP, secrets, egress, supply chain, future vulnerability classes |
| `trippy-auditor` | correctness, money & data integrity |
| `trippy-code-auditor` | Angular practice, architecture, database craft, test quality |
| `trippy-feature-auditor` | built vs designed vs promised; product gaps |
| `trippy-production-auditor` | hosting, monitoring, backups, release, legal surface |
| `trippy-ux-auditor` | visual design, layout, copy, mobile ergonomics (drives a browser) |
| `trippy-collab-auditor` | two-client races, realtime, permissions in practice |
| `trippy-scale-auditor` | cost, quotas, growth curves, performance at volume |
| `trippy-auth-auditor` | password sign-in/signup/reset, sessions, tokens, redirect config |
| `trippy-docs-auditor` | whether this file and the other prose match executable truth |

Four files support them — `audit/README.md` is the entry point and maps the rest:

- **`audit/AUDITOR-CONVENTIONS.md`** — the shared contract: the roster, operating rules, confidence
  labels, severity scale, and the report format. Agent files own *what* to look for; this owns
  *how*, so a convention changes in one place.
- **`audit/ACCEPTED.md`** — deliberate tradeoffs no auditor may re-report. Each entry's `Scope:` line
  matters: an entry can accept an *omission* without accepting its *consequence*.
- **`audit/FINDINGS.md`** — the cross-round ledger, shared by all ten with one `F-nnn` space. Every
  finding ever reported, with a stable id and a status. Reports are snapshots; this is the memory,
  and every run updates it.

The split happened 2026-08-03; rounds 1–4 were a single eight-dimension agent, which is why their
rows carry no auditor attribution.

```
npm run audit:probe            # baseline RLS suite — dev only, always
npm run audit:probe:security   # the 2026-08-05 security fixes (F-185/186/187)
npm run audit:probe:edit       # update_experience — the edit-experience RPC (F-142)
npm run audit:probe:itinerary-edit  # itinerary item edit: pinned columns + chat rewrite (F-145)
npm run audit:e2e:edit-permissions  # 3 accounts: a member who is not the creator cannot edit
npm run audit:e2e:notifications # 2 accounts: notification triggers, and the cascade guard
npm run audit:e2e:member-removal # 3 accounts: removal is recorded and blocks the token rejoin (F-190)
npm run monitors:setup:dry     # UptimeRobot monitors, printed without calling anything
npm run audit:check-ledger     # validates audit/FINDINGS.md against itself; also in CI
```

Probes sign in to the **dev** project as a normal user and attempt writes that policies should
refuse, because reading a policy is not enough to know what it permits: a `FOR ALL` policy with no
`WITH CHECK` reads like it restricts writes and pins nothing, and an unqualified `name` inside a
policy subquery silently resolves to the wrong table's column. Both shipped here; both were only
caught by attempting the write.

**Probed 2026-08-05 (round 19): baseline 41/41, `security-fixes.mjs` 15/15.** This paragraph
previously said nothing had been probed since 2026-08-04 "because `.env.audit` is absent from the
working copy" — **that was false**, and the file was present and complete the whole time. The cost
of believing it was a day in which F-185, F-186 and F-187 were closed on a reading of the SQL plus a
green toolchain, and the suite written to settle them sat unrun. Running it took one command and it
failed 5 of 15 — not because those fixes were wrong (they were correct, and are now measured) but
because the morning's restore rehearsal had silently stripped the privileges they depend on
(**F-215**; see "Backups and restore"). Before recording that a tool cannot run, try running it.

**Probed 2026-08-06 (F-190 fix): baseline 38 passed / 3 skipped, `security-fixes.mjs` 15/15,
`member-removal-e2e.mjs` 17/17.** The three baseline skips are missing *seed data*, not policy
drift: the probe user currently sees zero `experience_invites` and zero foreign comments on dev
(measured directly), so `invite-expiry-update-ineffective` and the two comment probes have nothing
to attempt. Plausibly fallout from the 2026-08-05 restore rehearsals. Re-seeding requires the dev
SQL editor (`delete from supabase_migrations.seed_files`, see Database migrations) and so is
pending; until then "38/41 with 3 data skips" is the honest baseline number.

**Eight dev test accounts exist**, so multi-user behaviour can actually be exercised: the probe user
(`SUPABASE_AUDIT_*` in `.env.audit`, gitignored), a second account whose credentials live only in
the Supabase dashboard, **`dev1@trippy.local`, `dev2` and `dev3`** (added 2026-08-05), and
**`dev4`–`dev6@trippy.local`** (added 2026-08-06). `seed.sql` adds
every other dev auth user to `[seed] Kyoto Autumn 2026`, so they are members of the seeded
experience. `trippy-collab-auditor` needs at least two and is instructed to stop if it can only get
one.

**`.env.audit` is per-machine, and the machines differ.** The copy on this Mac held only the
`SUPABASE_AUDIT_*` pair on 2026-08-06 — no `DEV_USER_*`, no `SUPABASE_DB_PASSWORD_*`, no service
role, no UptimeRobot key — while the paragraph above (written on another machine) described a
complete file. That is why dev4–6 exist: dev1–3's passwords weren't available here, and dev signups
are open with confirmation off, so minting fresh accounts was cheaper than recovering. This Mac's
copy now maps `DEV_USER_{1,2,3}_*` to **dev4/dev5/dev6**. Anything needing the DB passwords
(`db:check-live`) or the service role (`db:backup`'s mirror) still cannot run from this machine
until those keys are added here.

Three accounts is the threshold that matters: two can prove "a friend may, a stranger may not", but
only a third can prove a *non-member who is a friend* still cannot reach in — which is a different
policy clause. `audit/probes/suites/invite-flow-e2e.mjs` (22 assertions, standalone) is the first
suite to use all three.

**`.env.audit` must stay LF-terminated.** Appending a CRLF line to it makes that line invisible to
`scripts/check-live-schema.mjs`, whose `/(.*)$/` cannot match before a `\r` — the key parses as
absent and the script reports a *missing* credential for one that is plainly in the file. Cost an
otherwise inexplicable debugging detour on 2026-08-05; `audit-probe.mjs` and the e2e suite tolerate
both, `check-live-schema.mjs` does not.

The dev-only rule is enforced in `scripts/audit-probe.mjs`, not by convention — the URL and key are
hard-coded and a `SUPABASE_URL` pointing elsewhere aborts the run. Probes authenticate with the
publishable key as a real user, never a service-role key, since RLS is the thing being tested.
Credentials live in `.env.audit` (gitignored); the dev test user needs a password set in the
dashboard.

Note that PostgREST returns 204 for an `update` that RLS filtered to zero rows, so a probe asserting
"this is denied" must re-read the row to tell denial apart from a silent overwrite.
