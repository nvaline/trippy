# Monitoring

What trippy can detect about itself, and — the part that matters — what it still cannot.

Written 2026-08-05 alongside the F-180 fix. Date any change to this file; an undated "we have
monitoring" claim is the same failure mode as an undated "it works" claim.

## The three channels

| channel | watches | alerts | gap |
|---|---|---|---|
| `.github/workflows/uptime.yml` | apex serves the app, CSP header present, Supabase auth health, deep route through the SPA fallback | GitHub failed-workflow email | 15-min cron, best-effort; dies silently after 60 days of repo inactivity |
| Netlify deploy notifications | a build/deploy that fails | Netlify email | dashboard-only config, drift unwatched |
| `/api/report` (**new, F-180**) | CSP violations and unhandled client errors | **none** | log-only; nobody is told |

The first two were F-171. The third is F-180 and is described below.

## `/api/report`

`netlify/functions/report.mjs`, routed by `public/_redirects` and named by the CSP's `report-uri`
and `report-to` in `public/_headers`. Two kinds of thing arrive:

- **CSP violations**, posted by the browser with no credentials. Logged as `[trippy][csp-violation]`.
- **Unhandled client errors**, posted by `AppErrorHandler` via `src/app/core/error-reporter.ts`.
  Logged as `[trippy][client-error]`.

Read them in the Netlify dashboard under **Logs → Functions → report**.

### Why this exists

Launch day (2026-08-04) shipped a production-only Beasties transform that the CSP blocked. The live
site served **unstyled for roughly an hour**, with real signups happening. Every page load emitted a
CSP violation — into the user's own console, where nobody could see it. No JavaScript threw, so an
exception reporter alone would also have said nothing. Detection was a person looking at the site.

### What it deliberately does not collect

The endpoint is public and unauthenticated by necessity: a browser posts CSP reports without
credentials, so nothing can be required of the caller. That makes "what gets sent" the whole safety
question, and the answer is enforced on the client in `error-reporter.ts`:

- **URL fragments are stripped.** Supabase delivers access and recovery tokens in the fragment
  (`/reset-password#access_token=…`). Posting `location.href` on an unhandled error would hand a
  live session token to a public log — a worse bug than the one being fixed. Guarded by
  `error-reporter.spec.ts`, which serialises a report and asserts the token is not in the bytes.
- **Query strings are stripped**, for the same reason one layer out (`?token=`, `?returnUrl=`).
- **No user id, email or session** is attached. A report says *what broke and on which route*, never
  *to whom*. This costs real debugging power and is the right trade for a public endpoint.
- **Volume is capped** — 10 reports per page session on the client, 16 kB per body on the server —
  so neither a crash loop nor a hostile poster can run up function invocations.

The function re-truncates and re-sanitises everything rather than trusting the client, because
anyone can post to it.

### The limits, stated plainly

**Nothing alerts.** Reports land in a log with no notification, no threshold, and no retention
guarantee. This answers *"what happened?"* during an incident. It does not answer *"is something
happening right now?"* — that still requires a person to go and look.

**It is not an error-monitoring product.** No grouping, no deduplication across sessions, no release
tracking beyond a `production`/`development` string, no source maps, no user impact count.

**It cannot see what it cannot receive.** A failure that prevents the app from booting at all, or a
CSP so broken the browser cannot reach `/api/report`, produces nothing.

So F-180 is **reduced, not closed**. The remaining half is a real service (Sentry or equivalent) with
alerting, which is a decision about cost and an account nobody has made yet. When it happens, the
change is small: point `Reporting-Endpoints` at the service's ingest URL, add its origin to
`connect-src`, and swap the body of `ErrorReporter.report`.

## Verification

`npm run check:deploy` (also in CI after the build) asserts the reporting endpoint is real and not
merely declared: that the CSP names one at all, that something actually serves the path ahead of the
SPA fallback, and that a `report-to` group has a matching `Reporting-Endpoints` header. Both branches
were verified by reintroducing the defect and watching the check fail.

That check reads repo files only. It proves the build and the config agree — **not** that Netlify
honours them, and **not** that a report ever arrives. Only a deployed URL shows that, which is the
standing lesson from all three launch-day defects (F-182).

**Not yet verified live:** no CSP violation or client error has been observed arriving in the
function log on the real domain. Do that on the next deploy — the cheap way is to open the deployed
site with a `report-only` violation, or simply to check the log after the first error. Until then
this file describes a mechanism that is checked but not witnessed.
