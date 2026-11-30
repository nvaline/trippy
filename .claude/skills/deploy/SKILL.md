---
name: deploy
description: Deploying trippy to production and monitoring it — Netlify hosting and the paused-deploy state, netlify.toml, public/_headers (CSP) and public/_redirects, DNS at Squarespace, the check:deploy/verify:deploy guards, branch deploys, and the uptime/UptimeRobot monitoring. Use when deploying, changing headers or CSP, debugging a live-site difference, or working on monitoring and alerting.
---

# Hosting, deploys and monitoring (Netlify)

Safety-critical rules from this runbook are ALSO kept resident in CLAUDE.md ("Deploy and database
tripwires"); this file is the full detail.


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

**Update 2026-08-09 — the freeze is lifted, and auto-publish-on-push is active again.** The two
switches came off separately, days apart: builds resumed by 2026-08-07 (four `ready` production
deploys built 08-07/08-08 — the credit allowance evidently replenished), but the **lock held**, so
they built into the deploy list unpublished — including the owner's manually-triggered deploy on
2026-08-09 (`6a78d66bffc8a65a47c5b911`, `main@12b04eb`), which is what "I deployed but production
didn't change" looks like under a lock. Unwound deliberately, in order:

```
npx netlify api unlockDeploy     --data '{"deploy_id":"6a7339eae2563300083c8e35"}'
npx netlify api restoreSiteDeploy --data '{"site_id":"2a0e7031-4e97-4b9b-9709-1d2086c2797b","deploy_id":"6a78d66bffc8a65a47c5b911"}'
```

then verified on the live origin, not the dashboard: index hashes byte-identical to a local build
at HEAD (`main-CHKJXCA4.js` / `styles-Y77VEAVE.css`), CSP inline-script hash matches the served
script, `/main-DEADBEEF.js` 404s, `/privacy` and `/terms` answer 200, AASA serves
`application/json`. **What guards the credits now is cadence, not a switch**: unlocking resumed
auto-publish, so every push to `main` builds *and* publishes at ~15 credits against 300/month —
batch pushes, and treat a deploy that builds but does not publish as the lock pattern returning.
CLI auth on this Mac since 2026-08-09 (`npx netlify status` → nickvaline@gmail.com).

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

The origin check **strips comments before matching**, since 2026-08-10. It has to: removing
`picsum.photos` and `fastly.picsum.photos` from `img-src` (F-086 — they existed solely to fetch a
placeholder cover) left five files *explaining* the removal, and the check read every explanation
as a live reference, demanding a CSP entry for the origin the change had just deleted. Its own
printed advice would have been to re-add the entry or to silence the host in `NOT_FETCHED`, and
**both undo the fix**. Their absence from `img-src` is now a guarded invariant —
`scripts/no-placeholder-origins.test.mjs` in `test:scripts` fails if a placeholder host returns to
either the source or the header, because the fix is a *deletion* and nothing breaks when a deletion
comes back.

It reads only repo files, so it proves the build and the config agree — **not** that Netlify
honours them. That still needs a deployed URL, which is the standing lesson from all three of the
launch-day defects.

**Branch deploys are on, and they are the way to test any of this.** Push a branch and it builds
at `https://<branch>--itrippy.netlify.app`, on the *dev* Supabase project per `netlify.toml`.
Two gotchas that cost time on 2026-08-04: deleting the branch tears the deploy down (don't delete
until you've finished measuring), and enabling branch deploys does not retroactively build
branches pushed before — push again.

**Preview builds hash *some* filenames, and the difference decides what you can test there.**
Measured 2026-08-07 (`ng build --configuration development`): `main.js`, `polyfills.js` and
`styles.css` come out **unhashed**, but the lazy chunks are **hashed** — `chunk-23EEEFGB.js`,
`chunk-2RRVD33L.js`, … — because the development configuration overrides `optimization` and
`sourceMap` but not `outputHashing`. So the `/main-*`, `/polyfills-*` and `/styles-*` asset rules
cannot be exercised on a branch preview, while **`/chunk-*` can** — and `/chunk-*` is the rule all
19 lazy routes depend on, i.e. the one launch-day defect class you *can* check before production.
This paragraph said "their filenames are unhashed" flatly until 2026-08-07 (**F-203**), which sent
you to skip the only pre-production check available.

What this section does *not* cover: the Netlify dashboard state (build image, deploy
notifications, member list) lives in no file here — same class of unrecorded config as the
Supabase dashboard, same drift risk.

Monitoring (F-171). **Three layers, and they answer different questions** — this section described
only the first and described it as it was on 2026-08-04, which had been wrong since 2026-08-10.

**`.github/workflows/uptime.yml` — the deep, browser-free checks.** Eight of them, and every one is
a *content* check: it pulls the hashed `main-*.js` and `styles-*.css` out of the served
`index.html` and fetches them (status and content-type, not size); compares the served CSP
**byte-for-byte** against `public/_headers`; proves the redirect rules in both directions (a deep
route serves the app, a missing `/assets/` path 404s); and reads four database signals through
`anon`-executable RPCs — client error volume, backup freshness, push liveness, and migration
parity against this checkout. It said `<app-root>` and "the CSP header is present" until
2026-08-10; three of its five steps then could not fail while the origin resolved.
`scripts/uptime-checks.test.mjs` exists to stop that drift recurring.

**`.github/workflows/smoke.yml` — the browser (2026-08-28).** `scripts/smoke-production.mjs` runs
Chromium against production and asserts the four things a curl cannot: a rendered element that
only exists after Angular bootstraps; two computed properties of it, so an unstyled render fails
even when the stylesheet returns 200; console errors, uncaught exceptions and
`securitypolicyviolation` events; and `/login`, for a second lazy chunk through the SPA rewrite.
It **never signs in** — there is no production account that is not a real person's — so a green
run means the app boots and renders for a signed-out visitor, and nothing more. Every 12 hours
plus `gh workflow run smoke.yml`, which is the one to run by hand after a deploy that matters.
Playwright is installed in the job rather than added to `package.json`, because `package.json` is
a build input and this must not cost a deploy.

**UptimeRobot — the fast, shallow layer** (below). Five minutes, from outside GitHub.

**The cron is a request, not a promise, and the gap moves.** Measured from the runs API:
uptime.yml's mean gap between scheduled runs was **49 minutes over 2026-08-23..26** and **502
minutes, worst 685, over 2026-08-26..28** — a tenfold collapse that nothing reported, because a
workflow that does not run emits no signal. Its last step now measures this itself and says so
(warn above 3h, fail above 12h). Tightening the cron does not help; the schedule is already several
times what gets delivered. Re-measure rather than trusting any number here:

```
gh api "repos/nvaline/trippy/actions/workflows/uptime.yml/runs?per_page=100" \
  --jq '.workflow_runs[].run_started_at'
```

The other standing limit: **scheduled workflows die silently after 60 days without repo activity**.
Both together are why the 5-minute checks below exist — and why they are the availability layer
rather than the correctness one.

**UptimeRobot (5-minute checks) — `scripts/setup-uptimerobot.mjs`.** Defined as code, not clicked,
because dashboard-only configuration is the drift this file complains about everywhere else:

```
npm run monitors:setup:dry   # print the monitors, call nothing, no key needed
npm run monitors:setup       # create whatever is missing, then read back and verify
```

Five monitors at the free plan's 300s floor: the apex, a deep route through the SPA fallback,
production Supabase auth (with the `apikey` request header — that endpoint answers 401 without it),
and — since portfolio mode, 2026-11-30 — a **database keep-alive per project**:
`GET /rest/v1/rpc/hours_since_last_backup?apikey=<publishable key>`, a stable anon-callable function
that runs a real query. Supabase Free pauses a project after 7 days of low activity, GoTrue's
`/health` is not database activity, and **GitHub disables scheduled workflows in a public repo after
60 days without repository activity**, so neither the auth monitor nor `uptime.yml` can be the
keep-alive. The key rides in the query string because a plain HTTP monitor sends no headers.
The page checks are **keyword** monitors asserting `<app-root>`, not plain HTTP checks: the failure
worth catching is a 200 serving the wrong thing, which is exactly what F-181's superseded chunks and
a broken SPA fallback both look like. It refuses to run if no alert contact is Active — a monitor
that watches in silence is indistinguishable from never having set one up.

**Idempotent by URL, not by name.** The apex had been monitored by hand as `itrippy.net`, and name
matching would have created a second monitor on the same URL rather than noticing. It is gone now
(deleted 2026-08-05 and replaced by the keyword version), so **every monitor is one this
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


## The deploy budget (2026-08-12): 3 published production deploys per day

Owner policy, set after a day that published **eleven**. Three levers, in order of leverage:

1. **The build-ignore in `netlify.toml` was widened** — `supabase/`, `scripts/`, `.github/` and
   `.claude/` joined `audit/`, `docs/` and `*.md`, so merges touching only those never build.
   Measured before widening: 3 of the day's 11 published deploys changed zero served bytes, all
   through those paths. `check-deploy-config.mjs` pins the other direction — the exclusion list can
   never name a build input (`src`, `public`, `angular.json`, `package*.json`, `netlify.toml`,
   `.nvmrc`, `tsconfig*`, `tailwind.config`, `.gitattributes`), each pin mutation-verified. A build
   the rule cancels appears in the deploy API as state **`error`** with *"Canceled build due to no
   content change"* — usually the rule working, not a failure. **Not always:** when Netlify has no
   build cache to restore it passes `$CACHED_COMMIT_REF` equal to `$COMMIT_REF`, the diff is empty,
   and a commit that changed the app is skipped too — #131 (2026-11-30), three months after the
   last real build. #135 makes the rule build on equal refs and `check-deploy-config.mjs` require
   that; after any merge that should have built, still read the deploy API rather than assuming.
2. **Merge trains**: app-touching PRs merge in at most three windows a day; a fourth green PR waits
   or folds into an unmerged one. Database rollouts ride the same train as their client half
   (database first, as ever).
3. **`npm run deploys:today`** counts today's published production deploys (LOCAL day — the API's
   UTC timestamps would hand out fresh budget at dinner time) plus the month total, and exits 1
   when the budget is spent. It reads the CLI's stored token directly rather than shelling
   `npx netlify api`, because cmd.exe mangles a JSON `--data` argument — found by running it.
   Deliberately no CI enforcement: that would put a full-access Netlify PAT in GitHub secrets
   (F-191's posture), to gate an action only the person merging performs.

Measured facts that correct this file's own history: **branch/preview builds are not occurring**
as of 2026-08-12 (13 production builds that day, zero other contexts — the branch-deploys-are-on
paragraph above describes 2026-08-04 state), and the "~15 credits, 300/month" arithmetic was
**never stale** — August's 62 deploys ran on the paid Personal plan's 1,000 credits.

## On the Free plan (portfolio mode, from 2026-12-11)

The credits page for the cycle starting 2026-11-11 measured **15 credits per production deploy**
(3 deploys = 45), plus 10.1 for 50,529 web requests and 4.8 for bandwidth — so ~24 credits a cycle
before any deploy, against Free's 300. That leaves **about 18 deploys per billing cycle (11th to
10th)**, and **Free pauses the site when credits run out** — for a portfolio link, that is the
outage. The 3-a-day cap still applies; the per-cycle count is the one that can now take the site
down. `deploys:today` prints the calendar month's total, which is close enough to watch; the
credits page is the authority.

How to read the plan state without the dashboard: the account object from
`GET /api/v1/accounts` carries `type_slug` (`credit-personal` vs the free slug),
`scheduled_downgrade_date` (a pending downgrade, null otherwise), `auto_topup_enabled` and
`plan_credits`. Web requests are mostly the monitors below — the two page monitors at 5 minutes
plus `uptime.yml` — so adding page monitors spends credits; the database keep-alives hit Supabase,
not Netlify, and cost nothing here.
