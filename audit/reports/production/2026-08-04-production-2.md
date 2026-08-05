# trippy production audit — 2026-08-04 (delta)

**Auditor:** trippy-production-auditor · **Mode:** delta (`248009e..982bdfe`), scoped to the
2026-08-04 launch
**Commit:** `982bdfe` · **Verified by execution:** a production build at HEAD compared byte-for-byte
against the live `index.html`; a second production build of the **previous** deploy (`09316e9`, in a
throwaway worktree) to recover its chunk names, then fetched from the live site;
`audit/probes/archive/production/2026-08-04-launch-surface.mjs` (headers, cache policy, stale
chunks, SPA-fallback content types, both Supabase endpoints the uptime workflow does and doesn't
probe, the two extra origins, sender DNS); `npm audit --omit=dev`; `npm run db:check-sync`;
`npm run db:which` / `db:push:dry`; `GET /auth/v1/settings` and `/auth/v1/health` on production;
GitHub's own Actions billing and `schedule` documentation, fetched today.

## Summary

Hosting landed, and it landed well: `netlify.toml`, `public/_headers` and `public/_redirects` are
real config-as-code, the CSP is byte-identical on the live domain, `www` 301s to the apex, and the
build at HEAD reproduces the deployed `index.html` exactly. Three of F-044's four clauses are
genuinely closed. What the launch did was convert this lane's whole ledger from hypothetical to
live: **F-169 (no backups, no rehearsed restore, photos outside DB backups on any plan) is now
CRITICAL by the exact condition round 13 pre-committed to** — production holds real user data as of
today. Two new failure modes are launch-created and both are silent: a deploy breaks every
navigation for any session that was open across it (measured, with the real chunk name from this
morning's deploy), and nothing the browser experiences — unhandled exception or CSP violation —
leaves the device, which is why today's hour-long unstyled outage was found by a person looking
rather than by any instrument. The uptime workflow is a real improvement and its Supabase step is
now correctly fixed, but it cannot close F-171: three of its four steps cannot detect the failures
their names imply, and its only alert is a failed-run email, so every way it can stop running reads
exactly like health.

## Verification run

```
production build at HEAD (node 22.12.0)
  → dist/trippy/browser/index.html  diff  <live https://itrippy.net/>   → IDENTICAL
  → <link rel="stylesheet" href="styles-UCDLSUMH.css">  (plain link; no media="print" onload=…)
  → initial total 552.67 kB raw / 138.60 kB transfer, inside the 600/800 kB budgets
  → _headers and _redirects present in the publish dir
CSP script hash: src/index.html → sha256-L5ZnCHqv9WMUQQ9LMBnNvXy99c20lWnOTCxloV0ezyE=
                 live index.html → sha256-L5ZnCHqv9WMUQQ9LMBnNvXy99c20lWnOTCxloV0ezyE=  (matches _headers)

node audit/probes/archive/production/2026-08-04-launch-surface.mjs
  1. headers on apex: CSP / nosniff / DENY / strict-origin-when-cross-origin /
     Permissions-Policy / HSTS max-age=31536000  — all present
     csp names the dev Supabase project    true
     csp has report-uri / report-to        false
  2. styles-UCDLSUMH.css   200  cache-control: public,max-age=0,must-revalidate
     chunk-MKFMXNCU.js     200  cache-control: public,max-age=0,must-revalidate
     chunk-VJTY2A3C.js     200  cache-control: public,max-age=0,must-revalidate
  3. main-6V42CWBM.js      200  text/html; charset=UTF-8     ← previous deploy's real chunks
     chunk-FM3HJAJR.js     200  text/html; charset=UTF-8
  4. /robots.txt /sitemap.xml /nope-123.js /dashboard → 200 text/html each
  5. auth/v1/health with apikey     200 {"version":"v2.195.0","name":"GoTrue",…}
     auth/v1/health without apikey  401                      ← the bug fixed in 9b9ff56
     rest/v1 reachable              200 []                   ← never probed by the workflow
  6. https://www.itrippy.net       301 → https://itrippy.net/
     https://itrippy.netlify.app   200  serves the app
  7. DKIM present · SPF v=spf1 include:amazonses.com ~all · DMARC _dmarc.itrippy.net ENOTFOUND

GET /auth/v1/settings (production) → disable_signup: false, mailer_autoconfirm: false,
                                     every external provider false
npm audit --omit=dev  → found 0 vulnerabilities
npm run db:check-sync → matches (policies, functions, constraints, extensions, tables, indexes, grants)
npm run db:which      → Error: ENOENT … supabase/.temp/project-ref
npm run db:push:dry   → "db:push: no project is linked … Run npm run db:link:dev or db:link:prod first."
docs.github.com/…/about-billing-for-github-actions (fetched today):
  "GitHub Free … Minutes (per month) 2,000" for private repositories
docs.github.com/…/events-that-trigger-workflows (fetched today):
  "In a public repository, scheduled workflows are automatically disabled when no repository
   activity has occurred in 60 days."
  "The schedule event can be delayed during periods of high loads … High load times include the
   start of every hour … some queued jobs may be dropped."
api.github.com/repos/nvaline/trippy (unauthenticated) → 404  (repo is private)
```

**Could not be run, and it matters.** `supabase/.temp/` does not exist in this working copy and the
Supabase CLI has no access token (`supabase projects list` →
`LegacyPlatformAuthRequiredError`), so **production's migration state could not be measured this
round** — the instrument round 13 used is gone. `.env.audit` is also absent, so `npm run audit:probe`
and `npm run db:check-live` could not run either (same wall the auth lane hit). No browser was
available, so nothing was driven through the UI. Nothing below rests on any of these.

**Read-only against production**, per the run rules: two unauthenticated GETs to Supabase
(`/auth/v1/health`, `/auth/v1/settings`) and static fetches from `itrippy.net`. No rows written
anywhere, no mail sent, no dashboard touched. One throwaway git worktree at `09316e9` was created
outside the repo and removed; `dist/` was deleted after the build.

## Findings

### CRITICAL

#### C1. Real user data now exists and there is still nothing to restore it from  ·  F-169 (re-graded HIGH → CRITICAL)
- **Where:** still nowhere. `grep -ril backup` across `src`, `supabase`, `docs`, `scripts` and the
  root markdown returns exactly one hit: the auditor-roster line in `CLAUDE.md:482`. No
  `docs/backups.md`, no restore procedure, no bucket copy, no record of which Supabase plan
  production is on.
- **Evidence:** round 13 graded this HIGH and wrote the condition into the ledger verbatim: *"HIGH
  now, CRITICAL the day the first real user exists, because an unrecoverable loss has unbounded
  cost."* That day is today. Measured this run: production `GET /auth/v1/settings` returns
  `disable_signup: false`; `CLAUDE.md` records the F-118 rollout and the first real production
  signup's confirmation email arriving in a Gmail inbox. The platform facts round 13 quoted are
  unchanged — automatic daily backups exist for Pro and above, free-tier projects are told to
  `supabase db dump` themselves (which this machine cannot do: no Docker), and on *every* plan
  *"Database backups do not include objects you store via the Storage API."*
- **Why it matters:** the failure to work backwards from is not exotic. A user emails "my photos are
  gone." Today nobody can tell whether that is true, when it happened, or restore them: there is no
  backup to compare against, the free tier's server logs are gone after 24 hours, and the `media`
  bucket is outside database backups even after a Pro upgrade. The same is true of the whole
  database — the sweep at `experience.service.ts:273-301` deletes storage objects in bulk and is a
  live, tested code path. This is the one finding in the lane whose cost is unbounded, which is the
  entire reason the severity scale makes an exception for it.
- **Fix sketch:** unchanged from round 13 and none of it is blocked any more: (1) upgrade production
  to Pro, or schedule an off-machine `pg_dump`; (2) a `media`/`avatars` copy — a weekly scripted
  download beats nothing by an infinite margin; (3) `docs/backups.md` recording plan, frequency,
  retention and the restore steps; (4) **rehearse one restore into a scratch project and write down
  the date it worked** — an untested backup is a hypothesis, and (4) is the step that most often
  gets skipped.
- **Confidence:** CONFIRMED for the repo's silence (grep), for production accepting signups
  (measured), and for the platform behaviour (docs quoted round 13, unchanged). PLAUSIBLE for the
  free-plan assumption, which is still unrecorded anywhere — itself part of the finding.
- **Effort:** M

### HIGH

#### H1. A deploy silently breaks every navigation for anyone with the app already open  ·  F-181 (new)
- **Where:** `public/_redirects` (`/*  /index.html  200`) interacting with Netlify's atomic deploys
  and `src/app/app.routes.ts`, where **all 19 routes are `loadComponent`** — every single one lazy.
  `src/app/app.config.ts:12` provides the router with no navigation-error handling.
- **Evidence:** measured, not modelled. `09316e9` was live on `itrippy.net` earlier today; built in a
  throwaway worktree it produces `main-6V42CWBM.js` and `chunk-FM3HJAJR.js` (photo-detail). Fetched
  from the live site *now*:

  ```
  main-6V42CWBM.js   → 200  text/html; charset=UTF-8   (1666 bytes — the app shell)
  chunk-FM3HJAJR.js  → 200  text/html; charset=UTF-8   (1666 bytes — the app shell)
  ```

  The superseded deploy's files are gone, the SPA fallback answers for them, and it answers **200
  with HTML**. The same `_headers` file sets `X-Content-Type-Options: nosniff`, so the browser
  refuses to execute the module: *"Expected a JavaScript module script but the server responded with
  a MIME type of text/html."* Angular's router rejects the navigation, the error reaches
  `AppErrorHandler`, which `console.error`s it (F-180), and with the router's default deferred URL
  update the address bar never changes. The user clicks a nav link and **nothing happens at all**.
- **Why it matters:** the trigger is not a bug, it is the normal operation of this project — Netlify
  deploys `main` on push, and `main` took fifteen merges today. Anyone with a tab open across any of
  them is one click away from a dead app until they think to reload, and nothing tells them to.
  Content hashing limits the blast radius to chunks whose content changed, but `main-*.js` changes on
  every source commit and hash changes cascade to importers, so in practice a source deploy poisons
  most routes for existing sessions. It is also the reason a rollback is not as clean as "publish the
  previous deploy": doing that re-breaks every session that loaded the newer build.
- **Fix sketch:** reload once on a chunk-load failure, guarded against a loop:

  ```ts
  // app.config.ts
  provideRouter(
    routes,
    withNavigationErrorHandler(({ error }) => {
      const failedImport = /dynamically imported module|Importing a module script failed/i;
      if (!failedImport.test(String(error))) return;
      if (sessionStorage.getItem('trippy-chunk-reload') === location.pathname) return; // loop guard
      sessionStorage.setItem('trippy-chunk-reload', location.pathname);
      location.reload();
    }),
  ),
  ```

  Optional and separate: make the failure honest rather than silent by 404-ing asset extensions
  ahead of the SPA rule in `_redirects`, so a missing `.js` is a 404 instead of HTML. That does not
  fix the break; it stops it masquerading as a successful response, which also fixes `/robots.txt`
  and `/sitemap.xml` currently answering `200 text/html`.
- **Confidence:** CONFIRMED for the server behaviour (a real previous-deploy chunk name, fetched
  live, quoted above) and for every route being lazy. PLAUSIBLE for the exact browser-side symptom —
  no browser was available this session, so the `nosniff` refusal and the router's silence are read
  from the spec and the code rather than observed.
- **Effort:** S

#### H2. Nothing the browser experiences leaves the device — not exceptions, not CSP violations  ·  F-180 (new; the remainder of F-044)
- **Where:** `src/app/core/app-error-handler.ts:19-21` — still `console.error` and nothing else, its
  own doc comment still describing itself as "deliberately still console-only". And
  `public/_headers`: the CSP carries no `report-uri` or `report-to` (measured: `csp has report-uri /
  report-to  false`).
- **Evidence:** today's incident is the proof, and it is worth stating precisely because it defeats
  the obvious fix. Angular's critical-CSS inliner rewrote the stylesheet link to
  `media="print" onload="this.media='all'"`; the CSP blocked the inline handler; the real stylesheet
  stayed on `media="print"` and **the live site was unstyled for roughly the first hour after
  launch**, with real signups happening. No JavaScript threw, so an exception reporter would have
  said nothing either. The browser did emit a CSP violation for every page load, and with no
  `report-to` endpoint every one of them died in the user's own console. Detection was a human
  looking at the site.
- **Why it matters:** the uptime workflow (F-171) can tell you the origin is up; it cannot tell you
  the app is working, and it demonstrably did not. Between them, F-180's two silences cover the
  whole class of "the site is up and broken": a throw on one route for a subset of browsers, a
  failed Supabase write turned into a friendly message, a CSP directive that starts blocking
  something after a dependency bump. Every one of those is currently detected by a user emailing.
- **Fix sketch:** one sink covers both. Wire an error-reporting DSN into the single named place
  `AppErrorHandler` was built to be, then add `report-to`/`report-uri` to the CSP pointing at the
  same service's ingest URL — and remember the CSP must also gain that host in `connect-src`, or the
  reporter is blocked by the policy it is reporting on. Neither half needs anything that isn't
  already decided. This should be done before the CSP is ever edited again, since the CSP is now the
  one production control with no feedback channel.
- **Confidence:** CONFIRMED (source read; CSP measured; the incident is recorded in `CLAUDE.md` and
  in commit `f7b9f86`).
- **Effort:** S

#### H3. The client deploys itself; the schema does not — and nothing checks that both halves landed  ·  F-170 (re-graded MEDIUM → HIGH)
- **Where:** `netlify.toml` (`command = "npm run build"`, `main` on push) versus
  `CLAUDE.md`'s manual `db:link:prod` → `db:push:dry` → push ritual. No CI job, no script, and no
  deploy step compares the two.
- **Evidence:** round 13 filed this as parity drift that "nothing notices"; the live half was closed
  the same day and the row stayed open for its structural half. Hosting changed what that half
  costs. The repo now holds **22 migrations**; `CLAUDE.md`'s "Verified working" claim of
  "21 migrations, all 21 applied to both projects" is dated at `9a4a711`, which is *before*
  `20260805003250_reactions_delete_and_emoji_set.sql`. Meanwhile the client half of that same
  feature is unambiguously live in production — the deployed
  `https://itrippy.net/chunk-A5A34LZE.js` contains
  `from("reactions").delete().eq("media_id",…)`. Whether the DELETE policy that call needs exists on
  production **cannot be determined from this working copy** (no link, no access token, no
  `.env.audit`), and cannot be determined from CI either. If it is missing, un-reacting silently
  fails for every real user and no instrument in the project would say so.
- **Why it matters:** before today this was bookkeeping — nothing deployed, so drift was inert. Now
  the client ships within a couple of minutes of a push while the schema ships when someone
  remembers, in the opposite order from the one that is safe, with no enforcement anywhere. The
  asymmetry underneath makes it worse: a bad client is a one-click Netlify rollback, and a migration
  is forward-only and hand-written, so a `drop column` is not undone by reverting the commit that
  caused it. The ordering rule ("schema first, and never remove something the deployed client still
  uses") exists only as discipline, and is not written down anywhere.
- **Fix sketch:** two things, both small. (1) Write the ordering rule into `CLAUDE.md`'s migration
  section as a rule, not a habit: migrations land on production *before* the commit that needs them
  merges to `main`, and a removal waits a deploy behind the client that stopped using it. (2) Make
  parity a check: the cheapest version is a `SUPABASE_ACCESS_TOKEN` secret and a CI job running
  `supabase migration list` against **both** refs, failing on any local/remote mismatch — note
  F-176/F-177 proved that comparing migration *lists* is weaker than comparing schemas, so
  `db:check-live` per project remains the stronger check, blocked on the same credential decision.
  Immediately, and independent of both: relink and confirm migration 22 is on production.
- **Confidence:** CONFIRMED for the deploy asymmetry (config read), for the reactions client being
  live (fetched from production), and for the 22-vs-21 documentation gap. The production migration
  state itself is **unmeasured** this round, for the reason given above — which is the finding.
- **Effort:** S

#### H4. A real user's data is now held under no privacy policy, no terms, and no way to export or delete it  ·  F-172 (re-graded MEDIUM → HIGH)
- **Where:** absent everywhere, re-verified this run. `grep -rilE "privacy|terms of service|gdpr"`
  over `src/`, `docs/` and `supabase/` matches only schema comments and `docs/auth-roadmap.md`'s own
  note that a hosted policy is missing; no route, no template, no document. No export path and no
  deletion path in `src/app/profile` or anywhere else.
- **Evidence:** what production now holds for a real person: an email address (the account), display
  name, avatar, photos and thumbnails, free-text chat and comments, payment handles, expense amounts
  and typed location text. What leaves the app on that person's behalf: their typed location text
  plus our origin to Nominatim, and experience/expense names to Venmo, Cash App or PayPal — both on
  `ACCEPTED.md`, and this row is the *disclosure obligation* rather than a re-report of either. The
  signup form links to no policy of any kind.
- **Why it matters:** round 13 graded this MEDIUM against a project with zero users, where every
  obligation was prospective. They are now actual: a deletion request cannot be honoured by the
  application (that half is F-129/F-162 — `deleted_comments`' cascade makes it *possible*, but there
  is no UI, no RPC and no runbook), an access request has no path at all, and none of this can be
  produced retroactively in a hurry. It also gates other decisions: `ACCEPTED.md`'s deleted-comments
  retention entry explicitly defers its TTL question to "when the app gains a privacy policy."
- **Fix sketch:** drafting is blocked on nothing and hosting them is now trivial — two static routes
  under the app, linked from signup and the profile page. Then two runbooks, manual is fine at this
  size: an export (per-user SQL across the tables referencing `profiles`, plus their storage
  folders) and a deletion (dashboard auth-user delete plus the F-162 FK inventory, **walked once end
  to end** so the cascade is exercised rather than assumed). Self-serve versions of both are
  before-scale, not before-user.
- **Confidence:** CONFIRMED (absence re-verified by grep this run; the holdings list read from the
  schema and the live bundle).
- **Effort:** M

### MEDIUM

#### M1. The uptime workflow watches the wrong things and cannot report its own death  ·  F-171 (stays MEDIUM; text rewritten, does not close)
- **Where:** `.github/workflows/uptime.yml`.
- **Evidence, step by step.** The Supabase fix is correct: measured, `/auth/v1/health` returns
  **401 without** an `apikey` and **200 with** the publishable key, which is byte-identical to the
  one in `src/environments/environment.ts`. Inlining it is the right call — it is publishable by
  design, already in the shipped bundle, and a secret here would only make the workflow harder to
  read. But of the four steps:
  - *"itrippy.net serves the app"* greps for `<app-root>`, which is a literal string in `index.html`
    and is present whether or not the app boots. It would have passed, green, throughout today's
    hour of unstyled site — it cannot see a 404-ing bundle, a broken stylesheet, or a JS error.
  - *"security headers still served"* greps for the header's presence, not its content. A CSP that
    lost `script-src` would pass.
  - *"production Supabase is up"* now works, but GoTrue's `/health` returns a static version string
    and does not touch Postgres. The data path the app actually lives on is unprobed: measured this
    run, `GET /rest/v1/profiles?select=id&limit=1` with the same key returns `200 []` — one extra
    line would cover PostgREST *and* prove RLS still denies anonymous reads.
  - *"SPA fallback serves deep routes"* asserts `200` on `/dashboard` — but as H1 shows, **every**
    path on this site returns 200, including `/nope-123.js`. The assertion cannot fail while the
    site is up at all.
  - **And the alert channel is a failed-run email, so not-running is indistinguishable from
    healthy.** Three concrete ways it stops: the repo is private (confirmed: unauthenticated
    `api.github.com` → 404), GitHub Free includes **2,000 Actions minutes/month** for private repos,
    and `*/15 * * * *` is 2,880 runs/month before `ci.yml` — which itself runs two jobs on every
    push to every branch and on every PR. Exhausting the allowance stops both the monitor and CI,
    silently. GitHub also documents that scheduled runs "can be delayed during periods of high
    loads… some queued jobs may be dropped", and names the top of the hour as a high-load time,
    which is one of the four slots this cron uses. (The file's own header cites the 60-day
    auto-disable rule; GitHub documents that for *public* repositories, so it is the one named risk
    that does not apply here.)
- **Why it matters:** this is a real improvement over nothing and the header is admirably honest
  about being a floor. But as written, the workflow's green is close to unfalsifiable while the
  origin resolves, and its red cannot be distinguished from its silence — which is the property a
  monitor exists to not have.
- **Fix sketch:** cheapest meaningful hardening, all in the same file: assert on the *content* of
  the CSP (`grep -q "script-src 'self' 'sha256-"`), add the PostgREST line above, fetch the
  `main-*.js` filename out of the live `index.html` and assert it returns `200` with a
  `javascript` content-type (that one check would have caught H1's class *and* today's incident, by
  proving the shell's own asset references resolve), and drop the cadence to hourly or half-hourly
  to stay inside the minute allowance. The dead-man's-switch half is not fixable inside GitHub
  Actions: a free external pinger that alerts on *absence* is the answer, and the workflow header
  already anticipates that replacement.
- **Confidence:** CONFIRMED for every endpoint behaviour quoted (measured this run) and for the repo
  being private and GitHub's documented quota. PLAUSIBLE for the exact month in which minutes run
  out — per-job billing rounds up and actual usage is readable only from the owner's billing page.
- **Effort:** S

#### M2. The production build path is the one nobody verifies, and it is where today's outage came from  ·  F-182 (new)
- **Where:** `angular.json` → `projects.trippy.architect.build.configurations.production`
  (`optimization.styles.inlineCritical: false`, added today) versus the `development` configuration,
  which never ran the inliner at all. `.github/workflows/ci.yml` runs `npm run build` — the
  production configuration — and then asserts nothing whatsoever about its output.
- **Evidence:** the incident, stated as a class rather than a bug. Beasties runs on production builds
  only. It rewrote the stylesheet `<link>` to `media="print" onload="this.media='all'"`, an inline
  event handler that `public/_headers`' CSP correctly refuses, leaving the stylesheet stuck on
  `media="print"`. Every local check was green throughout: `ng serve` skips the inliner, `npm test`
  builds the development configuration, and CI's `npm run build` produced the broken `index.html`
  and never looked at it. The defect was only observable where the built HTML and the header file
  meet, and nothing in the repo puts those two things in the same room. The same seam holds the CSP
  script hash: `_headers` documents regenerating it from `src/index.html`, and the build's copy is
  the one the browser checks — they agree today (both
  `sha256-L5ZnCHqv9WMUQQ9LMBnNvXy99c20lWnOTCxloV0ezyE=`, verified) purely because nothing has edited
  the snippet since.
- **Why it matters:** CSP failures are silent by construction (see F-180), production-only build
  transforms are invisible to every dev-mode check, and the two combine into an outage nobody is
  alerted to. `inlineCritical: false` fixes the instance. The class is still open: the next Angular
  minor, the next `optimization` tweak, or an edit to the theme snippet reopens it identically.
- **Fix sketch:** a CI step after `npm run build`, ~15 lines of node, asserting three things against
  `dist/trippy/browser/index.html` and `public/_headers`: (1) no inline event-handler attribute
  (`/\son[a-z]+=/i`) appears in the built HTML; (2) the sha256 of the built file's inline script
  equals the hash in the CSP; (3) every `src`/`href` the built HTML references exists in the publish
  directory. All three are pure string work on files CI already produces, need no browser, and each
  maps to a way the CSP has already been broken or could be.
- **Confidence:** CONFIRMED (both `angular.json` configurations read; CI's steps read; hashes
  computed from source, from the build and from the live site; the incident recorded in `CLAUDE.md`
  and `f7b9f86`).
- **Effort:** S

#### M3. Deploys track `main` with nothing gating them, and the rollback is undocumented  ·  F-175 (re-graded INFO → MEDIUM)
- **Where:** `netlify.toml` (`[build] command = "npm run build"`, publishing `main` on push);
  `.github/workflows/ci.yml`; no `git tag`; no release or rollback runbook anywhere.
- **Evidence:** round 13 filed this INFO with an explicit trigger — *"the day a host exists and
  deploys track `main`, an unprotected `main` with advisory CI means a broken push deploys."* That
  day is today. Branch protection remains impossible on the plan (round 13's `gh api …/protection` →
  403 *"Upgrade to GitHub Pro or make this repository public"*; `gh` is not installed in this
  session, and the repo is still private — `api.github.com/repos/nvaline/trippy` returns 404
  unauthenticated). Netlify builds independently of GitHub Actions and its command is `npm run build`
  alone, so **lint, typecheck, `db:check-sync`, `audit:check-ledger`, `test:scripts` and the 218-spec
  suite are all advisory with respect to what reaches users** — only a compile error stops a deploy.
  Nothing is tagged, so no deployed build has a name.
- **Why it matters:** the failure isn't hypothetical shape, it's the operating model: a red CI run
  and a green production deploy can and now will coexist. Netlify's one-click "publish previous
  deploy" is a genuinely good rollback and is the strongest thing this lane has going for it — but
  it is written down nowhere, it is not the story for a migration (H3), and per H1 re-publishing an
  older deploy breaks the sessions that already loaded the newer one.
- **Fix sketch:** the plan constraint is real but sidesteppable — put the gate in the build instead
  of the branch. Change `netlify.toml`'s production command to run the verify suite first
  (`npm run lint && npm run typecheck && npm run test:ci && npm run build`, ChromeHeadless is
  available on Netlify's build image), so a failing check fails the deploy regardless of branch
  protection. Separately: a ten-line `docs/release.md` naming the deploy trigger, the rollback click
  path, the migration ordering rule from H3, and what to do about H1's open sessions; and start
  tagging `v0.x` at each production deploy so an incident can name a build.
- **Confidence:** CONFIRMED (config read; private repo confirmed; `git tag --list` still empty).
- **Effort:** S

#### M4. F-168 has one encouraging live data point and its measurable half is still missing  ·  F-168 (existing row, this lane's to verify — no re-grade)
- **Where:** DNS for `itrippy.net`; production SMTP is Resend, sender `no-reply@itrippy.net`.
- **Evidence:** re-measured this run, unchanged from round 13 — DKIM present and aligned at
  `resend._domainkey.itrippy.net`, SPF `v=spf1 include:amazonses.com ~all` on the Resend
  return-path, and **`_dmarc.itrippy.net` → ENOTFOUND**. Against that, the first live outcome:
  `CLAUDE.md` records the first real production signup's confirmation arriving in a **Gmail inbox**,
  not spam. One recipient at one provider on one day.
- **Why it matters:** the encouraging data point is worth exactly what it is. Gmail's post-2024
  bulk-sender rules treat a missing DMARC record as a negative signal, the domain is days old, and
  Outlook is the usual first place a cold domain lands in junk. Onboarding still has a single point
  of failure at "check your inbox" (F-135, auth lane), so the cost of being wrong here is a user who
  never gets in.
- **Fix sketch:** unchanged and still one DNS record —
  `_dmarc.itrippy.net TXT "v=DMARC1; p=none; rua=mailto:<owner-inbox>"`, which is monitoring mode and
  cannot reject legitimate mail. Then a seed-inbox test at a second and third provider (Outlook,
  Yahoo) and read `Authentication-Results`. Stays **open, MEDIUM** — no longer urgent, not yet
  closable.
- **Confidence:** CONFIRMED for the DNS state (probe output above); the inbox placement is
  owner-observed and single-sample.
- **Effort:** S

### LOW

#### L1. Every content-hashed asset is served `max-age=0, must-revalidate`  ·  F-183 (new)
- **Where:** Netlify's default cache policy; `public/_headers` sets security headers and no
  `Cache-Control` at all.
- **Evidence:** measured on three files whose names *are* their content hashes —
  `styles-UCDLSUMH.css`, `chunk-MKFMXNCU.js`, `chunk-VJTY2A3C.js` — all
  `cache-control: public,max-age=0,must-revalidate`. `assets/images/favicon-32.png` likewise.
  `outputHashing: "all"` is set in `angular.json`'s production configuration precisely so these files
  can be cached forever.
- **Why it matters:** every repeat visitor revalidates the stylesheet, the polyfills, main and seven
  preloaded chunks on every load. They come back 304, so the bandwidth cost is small, but the
  render-blocking stylesheet's revalidation sits on the critical path — a full round trip before
  first paint on every visit, on a product whose primary device is a phone. It is the cheapest
  available win on the whole launch surface.
- **Fix sketch:** long-cache the hashed filenames and leave `index.html` exactly as it is (its
  `must-revalidate` is correct and load-bearing — it is how a client discovers new chunk names at
  all, cf. H1). In `netlify.toml`, which unlike `_headers` can also vary by context:

  ```toml
  [[headers]]
    for = "/*.js"
    [headers.values]
      Cache-Control = "public, max-age=31536000, immutable"

  [[headers]]
    for = "/*.css"
    [headers.values]
      Cache-Control = "public, max-age=31536000, immutable"
  ```

  Verify the pattern on a deploy preview before trusting it — Netlify's matcher is a wildcard, not a
  glob, and an over-broad rule that caught `/index.html` would be much worse than the current state.
- **Confidence:** CONFIRMED (measured).
- **Effort:** S

#### L2. Production is not the only origin running the production app, and its CSP trusts the dev project  ·  F-184 (new)
- **Where:** `public/_headers` (`connect-src`, `img-src`, `media-src` all list
  `https://iyajwrexifaeqqnkepvy.supabase.co`, the dev project) and Netlify's default
  `itrippy.netlify.app` subdomain.
- **Evidence:** measured — `https://itrippy.netlify.app/` returns **200 and serves the production
  app** (it does not redirect the way `www` does, which 301s correctly), and the apex CSP names the
  dev Supabase origin. Both are consequences of one constraint the `_headers` comment states
  honestly: deploy previews build the dev configuration and `_headers` cannot vary per context, so
  both origins are listed everywhere.
- **Why it matters:** neither is dangerous today; together they widen production's blast radius for
  free. The CSP's job is to bound where a compromised page can send data, and the dev project is an
  origin where signups are open and email confirmation is off — anyone can hold an account there —
  so it is a slightly better exfiltration destination than an arbitrary third party would be. The
  `netlify.app` origin is a second live copy of the app that search engines can index and that
  nothing in `_redirects` canonicalises; auth is at least safe there by construction, since the auth
  lane measured GoTrue rejecting `itrippy.netlify.app` as a redirect target.
- **Fix sketch:** both are config-only. Netlify supports per-context headers in `netlify.toml`
  (`[[context.production.headers]]` / `[[context.deploy-preview.headers]]`), which is the tool the
  `_headers` comment says it doesn't have — moving the CSP there lets production name only the
  production project and previews name only dev. For the subdomain, either a 301 from
  `itrippy.netlify.app` to the apex, or a `<link rel="canonical">`; the first is cleaner and also
  removes a phishing-adjacent lookalike.
- **Confidence:** CONFIRMED (both measured).
- **Effort:** S

### Genuinely clean, stated positively rather than filed

- **The headers themselves are good work.** CSP, `nosniff`, `X-Frame-Options: DENY`,
  `Referrer-Policy`, `Permissions-Policy` and HSTS all present and byte-identical to the repo file.
  `object-src 'none'`, `base-uri 'self'`, `frame-ancestors 'none'`, `worker-src 'self'` — nothing
  loose, no `unsafe-eval`, and `style-src 'unsafe-inline'` is documented with the reason a nonce
  isn't available on static hosting. The single inline script is hash-pinned and the hash is
  verified correct against the live page.
- **Two `ACCEPTED.md` "watch this one" triggers fired today and both landed benign** — stated here
  because the entries ask for it. (a) *Payment deep-links*: the entry warned that a CSP's
  `form-action`/`navigate-to` could silently break them. The links are
  `<a [href] target="_blank" rel="noopener noreferrer">` (`expenses-tab.component.html:89,153`) —
  top-level navigations, which `form-action 'self'` does not govern, and no `navigate-to` directive
  is shipped. Unbroken. (b) *Nominatim*: the entry warned that a stricter referrer policy would
  remove the only identification sent. The shipped `strict-origin-when-cross-origin` is what modern
  browsers already default to, so `https://itrippy.net` still travels as the `Referer` origin, and
  `connect-src` explicitly lists `nominatim.openstreetmap.org`. Unbroken.
- **The deployed artifact is exactly the repo.** A production build at HEAD reproduces the live
  `index.html` byte for byte, `_headers` and `_redirects` are copied into the publish directory by
  the Angular assets rule as documented, and the auth lane independently confirmed the live bundle
  carries only the production Supabase ref.
- **Dependency and secret hygiene unchanged and clean:** `npm audit --omit=dev` → 0 vulnerabilities;
  the only committed keys remain the two publishable ones (`ACCEPTED.md`); the workflow's inlined key
  is that same publishable key and adds no new exposure; the Resend credential lives only in the
  dashboard. A public-repo event tomorrow would require rotating nothing — and would incidentally
  make Actions minutes free, which is worth weighing against M1.
- **Environment separation still fails safe.** With nothing linked, `db:push:dry` refuses with
  *"no project is linked"* rather than guessing, and `netlify.toml`'s preview contexts build the dev
  configuration so no preview URL can talk to production.
- **The payment surface has not drifted.** `payment-links.ts` is still a pure string builder; no
  funds, no credentials, no API call.

## The launch-blocker table (mandatory artifact)

The app has launched, so this is now a list of what is owed to the users already on it. **A =
owed before more real users; B = before scale.** Round 13's rows 1, 3, 6 and 7 are done or
superseded.

| # | blocker | why it blocks | smallest thing that unblocks it | blocked on |
|---|---|---|---|---|
| 1 | Backups + one rehearsed restore + a bucket copy (F-169) — **A** | real user data exists and is unrecoverable; the only unbounded cost on this list | Pro upgrade on production, `docs/backups.md`, one restore drill with the date written down, a scripted bucket pull | a $25/mo decision — nothing else |
| 2 | Confirm migration 22 reached production, then write the ordering rule down (F-170) — **A** | the reactions client is live in production; if its DELETE policy isn't, un-reacting fails silently for every user | relink, `db:status`, push if behind; then one paragraph in `CLAUDE.md` | 10 minutes |
| 3 | Chunk-reload on navigation failure (F-181) — **A** | every deploy leaves open sessions one click from a dead app, silently | `withNavigationErrorHandler` + loop guard in `app.config.ts` | nothing |
| 4 | An error sink and a CSP report endpoint (F-180) — **A** | today proved detection is "someone looks at the site"; the CSP is a live control with no feedback channel | a free-tier DSN in `AppErrorHandler`, `report-to` in the CSP, that host added to `connect-src` | nothing |
| 5 | Privacy policy + ToS live; export and deletion runbooks (F-172, with F-129/F-162) — **A** | obligations are actual now, not prospective; deletion cannot currently be honoured | two static routes linked from signup; two manual runbooks, the deletion one walked once end to end | drafting only |
| 6 | Gate the deploy on the verify suite; write `docs/release.md` (F-175) — **A** | a red CI run and a green deploy currently coexist, and the rollback exists only in the owner's head | put the checks in `netlify.toml`'s build command; ten lines of runbook | nothing |
| 7 | Make the monitor falsifiable, and cheaper than the quota (F-171) | its green is near-unfalsifiable and its silence looks like health | assert the CSP's content and the shell's own `main-*.js`; add the PostgREST line; drop to hourly | nothing |
| 8 | Build-output assertions in CI (F-182) — **A** | the production-only build path is where the outage came from and nothing looks at it | ~15 lines after `npm run build`: no inline handlers, hash matches, referenced assets exist | nothing |
| 9 | DMARC record + placement at two more providers (F-168) — **A** | one Gmail inbox is one data point; signup dies at step one if the next provider junks it | one `_dmarc` TXT at `p=none`, then two seed-inbox tests | DNS access only |
| 10 | Immutable caching for hashed assets (F-183) — **B** | a round trip before first paint on every repeat visit | two `[[headers]]` blocks in `netlify.toml`, verified on a preview | nothing |
| 11 | Per-context CSP; canonicalise `itrippy.netlify.app` (F-184) — **B** | production trusts the dev project and runs at a second origin | move the CSP into `netlify.toml` contexts; 301 the subdomain | nothing |
| 12 | Photo cost controls, storage abuse cap, orphan report (F-164/F-165 scale, F-173, F-174) — **B** | first bill shock is photos; one member or one retry loop can exhaust the shared quota | scale lane's sketches; a per-experience cap; an owner-run orphan diff | nothing |
| 13 | Log retention ≥ 7 days — **B** | anything reported a week late is uninvestigable at 1-day retention | rides #1's Pro upgrade | #1 |

Rows 1–6 and 8–9 are all **A**, which is more than round 13's list had, and that is the honest
picture: launching first has not made the pre-launch list shorter, it has made it overdue. Nothing on
it is blocked on a decision that hasn't been made — the largest is a $25/mo upgrade and the rest is
an afternoon.

## Regression pass

Rows in this lane whose subject matter today's change touches. `last verified` refreshed to
2026-08-04 for each.

| ID | Re-verified how | Result |
|---|---|---|
| F-044 (open, pre-split) | live headers, `_redirects`, `_headers`, build output vs live `index.html` | **fixed** for three of four clauses — host chosen, SPA rewrite live, CSP live and verified. The console-only-monitoring clause is split out as F-180 rather than left dangling under a title that is now mostly false |
| F-169 (open) | `grep -ril backup` → one roster line; production `disable_signup: false` measured | still present, **re-graded HIGH → CRITICAL** on the condition round 13 wrote into the ledger itself |
| F-170 (open) | 22 migrations locally vs `CLAUDE.md`'s 21/21 claim at `9a4a711`; reactions DELETE call fetched from the live bundle; no link and no access token to measure production | still present, **re-graded MEDIUM → HIGH** — the auto-deploying client changed what the structural half costs |
| F-171 (open) | every one of the workflow's four assertions re-derived against measured endpoint behaviour | still present, **stays MEDIUM**, text rewritten. Does not close: shallow assertions plus a self-silencing alert channel |
| F-172 (open) | grep across `src/`, `docs/`, `supabase/`; profile and signup routes walked in source | still present, **re-graded MEDIUM → HIGH** — real user data is now held |
| F-173 (open) | bucket ceilings unchanged in `schema.sql`; no quota, no rate limit anywhere | still present, LOW — but the quota it can exhaust now belongs to real users |
| F-174 (open) | upload/delete orderings unchanged; the thumbnail pipeline doubled the orphan surface as the ledger already records | still present, LOW |
| F-175 (open) | `netlify.toml` build command; CI steps; repo still private; `git tag --list` empty | still present, **re-graded INFO → MEDIUM** — the trigger it named has arrived |
| F-168 (open, this lane's to verify) | DNS re-measured (DMARC still ENOTFOUND); one inbox data point recorded by the owner | still present, MEDIUM, no re-grade |
| F-177 (fixed) | not re-verifiable — no link, no access token, no `.env.audit` | unverified this round; stated rather than assumed |

**Nothing regressed.** Two things worth naming that are not regressions: `CLAUDE.md`'s "Verified
working" migration count is stale again within a day (docs handoff), and this working copy has lost
both `supabase/.temp/` and `.env.audit`, which removes three of this lane's instruments at once.

## Handoffs

- **docs:** `CLAUDE.md` "Verified working" says "21 migrations, all 21 applied to both projects" and
  the repo holds 22 — same ritual failure as round 13's, one day later. Also `CLAUDE.md`'s
  Dependencies section says Node v22.16.0 "is not installed on this machine"; it is
  (`~/.nvm/versions/node/v22.16.0`).
- **auth:** F-179's point — that the whole "dashboard-only" auth configuration is publicly
  measurable — is directly actionable inside `.github/workflows/uptime.yml`, which already probes
  that host every 15 minutes. Adding `disable_signup`/Site-URL assertions there costs one step; my
  M1 argues the workflow needs hardening anyway, so the two changes are the same edit.
- **scale:** the private repo's 2,000 GitHub Actions minutes/month is a cost ceiling nobody has
  priced — `*/15` alone is ~2,880 runs/month before CI. I have taken the monitoring-reliability half
  (F-171); the bill itself is yours, alongside the Pro-upgrade re-baseline F-169 will force.
- **code:** F-181's fix lands in `app.config.ts`, which is your file; the `sessionStorage` loop guard
  is the part most worth a spec.
- **ux:** `/robots.txt` and `/sitemap.xml` currently return `200 text/html`, and
  `itrippy.netlify.app` serves an uncanonicalised second copy of the app — both matter for how the
  site presents to crawlers and link previews.

## Since the last report

Previous report in this lane: `audit/reports/production/2026-08-04-production.md` (round 13, at
`248009e`, earlier the same day).

**Resolved since:** F-044's host / SPA-rewrite / CSP clauses (Netlify, `itrippy.net`, verified live);
F-170's live half (round 13's two pending migrations were pushed, recorded in the ledger); round 13's
launch-blocker rows 1, 3 (partially — the monitor exists, the client-error sink does not), 6 and 7.

**Re-graded:** F-169 HIGH → CRITICAL; F-170 MEDIUM → HIGH; F-172 MEDIUM → HIGH; F-175 INFO → MEDIUM.
F-171 held at MEDIUM with its text rewritten, because what shipped answers a different question than
the one it asked.

**New:** F-180 (HIGH, the F-044 remainder plus CSP reporting), F-181 (HIGH, stale chunks after a
deploy), F-182 (MEDIUM, the unverified production build path), F-183 (LOW, cache policy), F-184
(LOW, context bleed).

**Still open and unchanged:** F-168, F-173, F-174.
