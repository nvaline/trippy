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

Deferred post-MVP: AI captions/search/highlights, face grouping, stories, memory books, trip
planning tools. **AI receipt scanning shipped 2026-08-17** — see the AI provider entry in Open
decisions and the `receipt-scan` Edge Function.

Built beyond the MVP list: a **map** view (`/map`, Leaflet + Nominatim geocoding — see
`audit/ACCEPTED.md`), a **calendar** view, a **friends** graph, and four **themes** including
"trippy". Maps used to sit in the deferred list above, which quietly told the feature auditor not
to look at a shipped feature with third-party network egress.

Cut from scope (2026-08-02): shared documents per experience (originally MVP item 5) — decided
against building it. The `documents` table and its policies were dropped by the `drop_documents`
migration; no storage bucket was ever created for it.

## Stack

Angular 20 + Tailwind on Supabase; `package.json` and `angular.json` carry the versions and the
build targets. The one thing they can't tell you is why:

- **Backend:** Supabase (Postgres, auth, storage, realtime) — chosen over a custom ASP.NET Core API to avoid standing up auth/storage/realtime infra solo before any product work exists. A thin custom service (Edge Functions or a small sidecar) can be layered in later for AI features (receipt OCR, embeddings/search).

## Common commands

```
npm start                # ng serve — dev server at http://localhost:4200
npm run build            # production build to dist/trippy
npm run watch            # dev build in watch mode
npm test                 # ng test (Karma/Jasmine) — WATCH MODE; hangs in automation
npm run test:ci          # ng test headless, single run — use this one in a script or agent
                         #   prints "Jasmine spec order seed: N" — the suite runs in RANDOM
                         #   order, so replay a red run with JASMINE_SEED=N npm run test:ci
npm run test:scripts     # node --test over scripts/*.test.mjs — the guards Karma can't reach
npm run lint             # ng lint
npm run typecheck        # tsc --noEmit; catches what the build tolerates
npm run check:deploy     # netlify.toml + _headers/_redirects parse and agree with angular.json
npm run verify:deploy    # check:deploy against a real build — run before ANY manual deploy
npm run check:auth       # the dashboard-only auth config, measured against both live projects
```

`test:scripts`, `check:deploy` and `verify:deploy` were missing from this list until 2026-08-07
(F-212). Two of the three are CI steps, and `check:deploy` is the single command that would have
caught two of the three launch-day defects — a list that omits the check nobody remembers is the
list failing at its one job. The full `db:*`, `audit:*` and `monitors:*` families live in the
**`db-migrations`**, **`db-backup`**, **`deploy`** skills and the Auditing section below;
`package.json` is the complete list.

## Dependencies

- **Node v22.16.0, npm 11.4.2** (measured 2026-08-11 by `node --version`, and independently by the
  Angular CLI, which prints the version it detects). This line said **v22.12.0 / npm 10.9.0** and
  asserted that 22.16.0 "is not installed on this machine" — that correction was itself wrong, and
  it stood from 2026-08-04 until the Angular 21 upgrade made the CLI announce the real number. Note
  **`.nvmrc` pins `22.12.0` and this shell is not honouring it**; `nvm use` is not automatic, so the
  pin describes an intention rather than a measurement.
- **Angular 22 is blocked on that number.** It requires Node `^22.22.3 || ^24.15.0 || >=26.0.0` plus
  TypeScript `>=6.0`, where **Angular 21 requires only `^20.19.0 || ^22.12.0 || >=24.0.0`** and runs
  here unchanged. So the next major is not a free hop: it drags a Node upgrade through `.nvmrc`,
  nvm's `default` alias (outside the repo, where no CI check can see it), `setup-node` in two
  workflows, and whatever Netlify reads. Decide it on its own terms.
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
- **`package.json` carries one `overrides` entry**, and it needs the explanation JSON cannot hold:
  `"@hono/node-server": "^2.0.5"`. Without it the tree carries a moderate path-traversal advisory
  (`<2.0.5`, Windows, `serve-static`) reachable only through the Angular CLI's MCP server, which
  nothing here runs. It is an override rather than an upgrade because **`@angular/cli` pins
  `@modelcontextprotocol/sdk` exactly** — `1.26.0` on CLI 20 and 21, `1.29.0` on CLI 22 — and every
  one of those requires `@hono/node-server: ^1.19.9`. Only sdk **1.30.0** widened the range, so no
  Angular version available today clears it. Forcing a major into a package declaring `^1` is the
  risk being taken; it was accepted only after lint, both typechecks, 92 script tests, 754 specs and
  `verify:deploy` all passed with it. **Drop the override** once a CLI ships pinning sdk ≥ 1.30.0,
  and confirm `npm audit` stays at 0 when you do.
- **Check a dependency change with `npm audit --audit-level=moderate`, never `npm audit
  --omit=dev`.** CI's `verify` job runs the former — dev deps included — and a moderate advisory
  anywhere in the tree fails the build before a single test runs. `--omit=dev` excludes exactly
  the devDependency advisories that gate enforces, so it can read a comforting **0** while CI is
  about to go red. That is precisely how the 2026-08-17 WP-A3 red happened: `@capacitor/cli` (a
  devDep) dragged a vulnerable transitive `uuid` (via `xcode`, GHSA-w5hq-g745-h8pq), `--omit=dev`
  said 0 locally, and the merge-blocking failure only surfaced in CI. Run the command CI runs.
- Angular CLI 20.3.x as a **devDependency**, so every `npm run` script and CI use the local copy;
  a global `npm install -g @angular/cli` is optional convenience. `npx ng version` → CLI 20.3.32,
  Angular 20.3.27. There is **no** global `ng`, which is why `~/.zshrc` guards its
  `source <(ng completion script)` line with `command -v ng` — unguarded, it printed
  `command not found: ng` in every new shell.

## The two machines

trippy is developed from **two machines** — a Windows desktop and a MacBook — and the assistant's
per-session memory, plans and scratchpad are **per-machine and do not travel**. This repo is the
only shared brain: anything both machines' sessions must know belongs in this file, never in
session memory. Expectations are identical on both — same gates, same dev-only probe rules, same
deploy rules, same verification standards; only the *mechanics* differ, and those differences are
this section's subject.

**Identify the machine** from the session's own environment header (`Platform: win32` vs `darwin`),
and measure the details with **`node scripts/whereami.mjs`** — deliberately not an npm script, so
adding it cost no deploy. It prints the machine, toolchain, `.env.audit` key names (values never;
dev-account emails yes, because the mapping differs per machine), and machine-bound duties. Its
own header records two Windows spawning traps it absorbs.

| | **Windows desktop** (measured 2026-08-15) | **MacBook** (recorded 2026-08-09/13 — re-run `whereami` there and refresh this column) |
|---|---|---|
| host / OS | `DESKTOP-MD20NM9`, Windows 11 Pro | macOS (version unrecorded; App Store work needs Sequoia 15.6+, see roadmap AS-02) |
| shell | PowerShell 5.1 primary + Git Bash (quirks throughout this file) | zsh (`~/.zshrc` guards `ng completion`) |
| node | v22.16.0 / npm 11.4.2 via **nvm-windows** (`C:\nvm4w`) | via **nvm** (`.nvmrc` pins 22.12.0; default alias fixed 2026-08-04) |
| gpg | Git for Windows copy, off PATH (`gpgTool()` resolves it) | works from PATH |
| Postgres tools | on PATH | Homebrew, **off PATH** — run `db:backup` with `PG_BIN=/usr/local/opt/postgresql@17/bin` |
| `.env.audit` | **full set**: both DB passwords, both service-role keys, `BACKUP_PASSPHRASE`, UptimeRobot; `DEV_USER_{1,2,3}` → **dev1/dev2/dev3**@trippy.local | last recorded: DB passwords + prod service role, **no dev service role**; `DEV_USER_{1,2,3}` → **dev4/dev5/dev6**@trippy.local |
| machine-bound duties | **the nightly backup** ("trippy nightly backup" Scheduled Task, 03:30, measured registered); Chrome + claude-in-chrome sessions to date | **App Store / Xcode work** (docs/app-store-roadmap.md), the historical audit runs |

Rules that follow, each learned rather than invented:

- **The same `DEV_USER_n` names mean different accounts on each machine** (dev1–3 here, dev4–6
  there). A probe transcript from one machine names accounts the other cannot sign in as; never
  reuse recorded credentials across machines without checking `whereami`.
- **Measurements in this file must name their machine** (standing convention, now written down):
  "verified on the Mac" and "measured on the desktop" age differently, and two sections of this
  file contradicted each other for days because each was true on its own machine.
- **Two known contradictions pending reconciliation** (2026-08-15, both from Mac-era notes that
  this desktop's measurements now contradict): the auditing section's "still absent: the dev
  service-role key" — present here, so the F-243 cascade probe CAN run from this machine; and the
  backup section's "`BACKUP_PASSPHRASE` absent from this machine, so offsite self-skips" —
  present here now, so the offsite half should be running: check `backup_runs.offsite` next
  backup review.
- **`.env.audit` is per-machine, gitignored, LF-only** on both (the CRLF trap is
  `check-live-schema.mjs`'s; `whereami` checks it).
- **Line endings:** the repo checks out CRLF on Windows and LF on the Mac; `verify:deploy` exists
  partly because a CRLF checkout silently breaks the CSP inline-script hash. Don't hand-fix
  ending-only diffs; let git's config own it.

## Git

Repo was initialized automatically by `ns create` with an initial commit; the project was later pivoted from a NativeScript mobile app (Android/iOS) to a plain Angular web app, dropping all NativeScript/native-platform scaffolding.

## Long-term production goals

- **Native Android/iOS apps** — a stated long-term goal, evaluated 2026-08-04 in
  `docs/mobile-evaluation.md`. Recommendation is a sequence, not a single decision: PWA first, then
  Capacitor once store presence is wanted, and **not** a NativeScript return or a React Native
  rewrite — 21 templates and 492 Tailwind attributes now exist that did not when this repo pivoted
  away from NativeScript on 2026-07-29, so that move is no longer cheap in reverse.

  **Each store road has its own tracked plan, deliberately OUTSIDE the audit ledger:**
  `docs/play-store-roadmap.md` (`PS-nn` ids) and `docs/app-store-roadmap.md` (`AS-nn` ids), both
  researched 2026-08-15 with every policy claim fetched that day. The two roads have opposite
  shapes — worth knowing without opening either:

  - **Play is calendar-dominated**: 12 testers opted in for 14 continuous days before production
    access, so recruiting starts before any build work matters; new apps must target API 36 from
    2026-08-31 while the TWA tooling still templates 35; and the TWA route needs a minimal service
    worker after all, designed against F-181's stale-chunk recovery rather than beside it.
  - **Apple is engineering-dominated**: no tester gate, but guideline 1.2 requires **user
    blocking** unconditionally for UGC apps (the iOS road's F-271), and guideline 4.2 rejects
    repackaged websites — the recommended answer is shipping push delivery in v1, which the
    notifications schema already half-builds. Capacitor is the only route, so `ACCEPTED.md`'s two
    measured blockers (auth origin, CSP-less WebView) become engineering items, and bundled
    clients break the client-deploys-with-the-database assumption (versioned-client tolerance is
    AS-23's subject).

  Four things follow from it that affect work happening now, listed here because they are easy to
  forget while doing something else:

  - The **hosting decision gated mobile too** — resolved 2026-08-04: `itrippy.net` now serves the
    app, and `public/_headers` already carries the `/.well-known/apple-app-site-association`
    content-type rule universal links need (inert until an app exists). Email confirmation/reset
    links land on the live domain, which is the deep-link entry point a future app will claim.
  - **Both of the mobile-blocking findings closed on 2026-08-10**: F-147 (HEIC) and F-140 (video).
    HEIC's client half had in fact been fixed since 2026-08-04 as a side effect of F-164 and was
    never credited — a fix arriving inside other work is the kind no round closes. What replaces
    them is **F-265**: an uploader-side decode gate cannot prove a viewer-side decode, so an iPhone
    HEVC `.mov` can upload cleanly and be a dead player for part of the group. This list said four until 2026-08-07: **F-151 and F-127 are fixed** (indexes
    2026-08-04 — `grep -c '^create index' supabase/schema.sql` returns 19, applied to both
    projects; session-storage hygiene 2026-08-03), and leaving them here made the two real items
    read as part of a backlog nobody had touched (F-202).
  - **Push notifications and offline** are the two large additions mobile actually requires. The
    `notifications` table is now read, dismissible and written by two triggers (F-143, 2026-08-05),
    so the in-app half exists; what mobile adds is *delivery* — push, when the app is closed —
    which is the reason an app stays installed.
  - **Retiring magic link removed a mobile blocker** without setting out to — email-link sign-in on
    mobile needs the universal-link machinery for *every sign-in*, not just recovery.

## Open decisions

- **Payment provider integrations** — deep-links shipped 2026-08-03 (`src/app/experiences/payment-links.ts`); still **no** direct payment API integration, since each provider's policies/APIs vary and trippy deliberately handles no funds and no credentials. See the payment-link entry in `audit/ACCEPTED.md` for what leaves the app.
- **AI provider** — **chosen 2026-08-17: OpenAI** (`gpt-4o-mini` vision) for the first AI feature,
  **receipt scanning**. The `receipt-scan` Edge Function (the third one) takes a downscaled receipt
  photo, extracts `{merchant, total, date}` with structured output, and returns a draft the
  add-expense form pre-fills — a suggestion the user edits, never an auto-save. Worth not
  rediscovering: it is USER-called, not service-role, so its caller check is the *inverse* of
  storage-sweep/push-sender — `auth.getUser(token)` admits any real signed-in user and rejects a
  bare publishable key; it is **rate-limited** per user via the `receipt_scans` table (a paid call
  reachable by any member is a cost-DoS — F-296/F-173), recording the attempt *before* the paid
  call so a failing loop burns the ceiling not the bill; and it **fails open to manual** everywhere
  (no key, rate limit, AI error → the form stays manual). `OPENAI_API_KEY` is a function secret
  (owner-set). The privacy policy names OpenAI, guarded by a biconditional. Search/highlights remain
  unchosen. `audit:e2e:receipt-scan` proves the boundary (auth/rate-limit/bad-image) without the key.
- **Auth migration** — **done for email/password** (`docs/auth-roadmap.md`, phases 0/1/4 shipped
  2026-08-03): magic link is gone, sign-in is email + password, with signup, password reset and
  change-password. **Google (its Phase 2) is planned but skipped**, so `handle_new_user` has no
  `full_name` handling yet; Facebook (Phase 3) is deferred. **Production sign-in was re-enabled
  2026-08-04** once hosting shipped: Site URL `https://itrippy.net`, redirect list
  `https://itrippy.net/**`, boundary re-measured (see the auth configuration section), signups
  turned back on the same day.
- **Hosting** — **decided 2026-08-04: Netlify**, live at `https://itrippy.net` the same day. See
  the **`deploy`** skill for what shipped and what the decision was actually weighed on.
  This was the most blocking open decision in the project; closing it unblocked the F-118 rollout
  (done, same day), the SPA-rewrite/CSP half of F-044 (shipped in `public/`), and the
  universal-link prerequisites `docs/mobile-evaluation.md` needs. From that cluster: client error
  reporting (**F-180**) shipped 2026-08-07 and is closed; **F-171 (uptime) is still open** —
  `.github/workflows/uptime.yml` runs a 15-minute cron, which is why this line used to read
  "shipped", but the row stays open because that workflow would have stayed green right through the
  unstyled-CSS outage it was written to catch. (F-168's deliverability outcome closed 2026-08-11.) Cite the
  ledger's status, not the existence of a file (F-209). **2026-08-09: the deploy freeze is
  lifted** — production publishes from `main` again; the credit arithmetic that caused the
  2026-08-05 freeze (15 credits/deploy, 300/month) still applies, so see the tripwires below
  before pushing per-commit.

## Verified working

**Verified 2026-08-08** (on `main` at `a559361` **plus the uncommitted F-181 fix** —
`src/app/core/stale-chunk-recovery.ts` and its wiring in `app.config.ts`; say so rather than cite a
commit that does not contain what was measured), every number below measured on that run:
`npm run lint`, `npm run typecheck`, **532 specs** via `npm run test:ci`, **35 script tests** via
`npm run test:scripts`, the production build (**560.82 kB raw / 140.42 kB transfer** initial),
`npm run check:deploy`, `npm run db:check-sync`, and `npm run audit:check-ledger` (**244 findings**,
one canonical row each, plus 9 narrative files carrying none). The repo holds **38 migrations** and
**19 indexes**.

**2026-08-09, later: 563 specs, 40 script tests, and dev is three migrations ahead of production.**
The day added F-245's interim, F-246, F-235/F-124, then a username — and then removed the username
again the same day, because it was not becoming a sign-in credential and was to play no role in the
app. `npm run test:ci` reports **563**, `test:scripts` **40**, `audit:check-ledger` **263 findings**.

Three migrations landed: `20260809211111` (display names are never addresses), `20260809215419`
(the username) and `20260809223233` (**first_name/last_name, required and private**; the username
dropped again; `search_users` back to matching an exact email). The middle one adds a column the
third removes — forward-only history working as intended.

**Both projects have all three, applied in that order on 2026-08-09**, after a verified production
backup (`trippy-production-20260809T225349Z.dump`, 324 kB, 652 TOC entries, 40 rows across 24
tables). `db:check-live` read **143 columns, 59 policies, 19 indexes** on *each* at that point, and
`db:status` showed 41/41 identical. The database went first and the client push followed —
deliberately, because the client requires `own_profile_names()` and would otherwise have blocked
Save on the profile form for anyone editing a display name or a payment handle. That ordering is
F-170's whole subject.

**Late the same day (UTC 2026-08-10), dev moved one ahead again**: `20260810011008_shopping_lists`
— two tables, seven policies, a column-grant pin on `shopping_items` (`checked_at`/`checked_by`
writable only through `set_shopping_item_checked()`), an assignment-notification trigger, and the
`audit:probe:shopping` suite (11/11 on dev, fail-first verified). **Production caught up the same
night** — backup first (`trippy-production-20260810T012523Z.dump`, 327 kB, 656 TOC entries, 49
rows — up from 40 that morning, so real users are active), then the push. Both projects verified at
**156 columns, 67 policies, 22 indexes**, `db:status` 42/42 identical. The database went first
again, and the client can now deploy whenever the owner says so.

**Then dev moved ahead once more**: `20260810021416_shopping_item_quantities` — `quantity`
numeric(8,2) and `unit` on `shopping_items`, three named check constraints, and
`grant update (quantity, unit)`. That grant is the whole reason this could not be a client-only
change: a column added after `revoke update … / grant update (name, assigned_to)` inherits the
revoke and gets **no** grant of its own, so without it every quantity edit fails with a permission
error that reads exactly like an RLS bug. `audit:probe:shopping` is **18/18** on dev (7 new,
fail-first verified — 6 failed on the missing columns before the migration), and each refusal is
asserted to name its own constraint, because "denied" alone would also be satisfied by a missing
grant. Dev measured at **158 columns, 67 policies, 22 indexes**; `db:check-sync` green.
**Production is NOT updated** — dev is one migration ahead as of this entry, and the client is not
deployed either, so the two stay in step.

Client numbers at that point: **691 specs** (`test:ci`), 46 script tests, `lint`, both typechecks,
`check-ledger` at **264 findings**, `verify:deploy` green. The jump from 563 covers the day's
client-only work as well — collapsible lists, the grocery suggestion strip, and quantities.

**Then F-263, and a new guard worth knowing about**: the brand mark was a single 1024px,
1,451,992-byte PNG rendered at 40 px in the header — 2.5× the whole JS bundle, before first paint.
Three 2× sizes replace it and the header now costs **5,666 bytes**. The generalisable part is why
it survived from the first commit: `angular.json` copies `public/` and `src/assets/` **wholesale**,
so a file in either ships whether or not anything references it — "is it used?" is the wrong
question. `scripts/asset-weight.test.mjs` (in `test:scripts`) therefore walks the filesystem, not
the reference graph: a 64 kB per-file ceiling, a 128 kB non-exempt total, and a check that the
master has not reappeared under `src/assets`. The 1024px master lives in `docs/brand/`;
regenerate with `scripts/brand-mark-sizes.ps1`. Now **693 specs / 50 script tests**.

**Video shipped the same day (F-140), and dev is now two migrations ahead of production.**
`20260810154907_media_video` is a bucket ROW update, not a table change — `media_type` had allowed
`'video'` since it was designed. `video/mp4` and `video/quicktime` in, **`image/heic` out** (which
closes F-147's server half), `file_size_limit` 15 MB → **25 MB**. The number is a storage decision:
free tier is 1 GB and a downscaled photo costs ~194 kB, so **25 MB × 40 videos is the entire
tier** — and egress bites first, at 5 GB/month = one 25 MB video watched 200 times.

Four things about this area that are cheaper to read than to rediscover:

- **The poster extractor is the decodability gate** (`src/app/experiences/video-poster.ts`). A
  video that cannot yield a frame cannot play, so it is refused before a byte uploads. It proves
  the file plays *here* and nothing more — Safari decodes HEVC `.mov` and Chrome largely does not,
  which is **F-265**, open, mitigated by warning the uploader.
- **The CSP needed `blob:` on `media-src`** — not for playback (both Supabase origins were already
  listed) but because the poster comes from `createObjectURL` on the local file. `ng serve` sends
  no CSP, so this could only fail in production. Run `verify:deploy`.
- **`npm run typecheck` does not check templates.** It passed while the production build failed on
  a template referencing a property `PhotoDetail` did not have. `tsc` green is not "the templates
  compile"; only a build says that.
- **`scripts/promised-capabilities.test.mjs` is a biconditional** — the media bucket accepts video
  *iff* the welcome screen promises it, plus the picker offers what the bucket takes and no query
  filters the stream. It exists because `social-meta.test.mjs` had forbidden the word "video" while
  video was unbuilt, and so inverted into a guard against telling the truth the moment it shipped.

Probed on dev: `audit:probe:media` **7/7** (fail-first at 5), baseline **41/41**, `db:check-live`
**158 columns, 67 policies, 22 indexes**. The bucket's allow-list is a row in `storage.buckets`, so
`db:check-live` cannot see it — that scope gap is why the probe suite exists.

**A member can leave an experience (F-236), and dev is now three migrations ahead of production.**
`20260810164515_member_self_leave` reorders one gate — `p_user_id <> auth.uid() and not
is_experience_admin(...)` — so removing *yourself* needs no admin rights while removing anyone else
still does. Two things were already built and merely unreachable: the removal-record insert has
always been guarded by `p_user_id <> auth.uid()`, so **leaving writes no record and the invite link
still works, while being removed blocks it** (F-190); and `remove_experience_member` had a working
RPC, 17 e2e assertions and **no caller anywhere**. The avatar stack now opens a **Members sheet**
carrying Leave and, for an owner, Remove. `ExperienceMember` gained `role`, which the select had
always fetched and the mapper discarded — F-228's shape again.

`audit:e2e:member-removal` is **23/23**, and its key assertion is that the leaver *rejoins with the
link they still hold*: `experience_member_removals` is unreadable by design, so a successful rejoin
is the only client-visible proof no record was written. **F-144 stays open**, reduced to one part —
the `admin` role is still unreachable, so two policies naming it remain dead code.

**718 specs / 55 script tests.**

**Account deletion shipped the same day (F-243), and dev is now four migrations ahead of
production.** `delete_my_account()` plus the one constraint that made it possible: **`profiles` no
longer has a foreign key to `auth.users`**. That absence IS the mechanism — deletion destroys the
auth user and leaves the profile as a scrubbed shell (`display_name = 'Deleted user'`, no avatar,
no handles, no real name), so the ~26 other FKs to `profiles(id)` that carry no `on delete` clause
never come into play. Do not restore that FK; `promised-capabilities.test.mjs` fails if anyone
does.

**Anonymise, not cascade**, and the reason is arithmetic: deleting an expense the departing user
paid rewrites what every other member owes with nothing left to explain it. So the e2e suite's
load-bearing assertion is *"the survivor still owes exactly what they owed"*, not "the account is
gone". Owned experiences pass to the earliest-joined member (**both** `created_by` and the `owner`
role — `isCreator` and `is_experience_admin` read different ones); one with nobody left to inherit
is deleted.

Three things worth knowing before touching this:

- **Storage is cleared by the CLIENT, before the RPC.** SQL cannot see storage objects, so
  `AccountDeletionService` empties solo-owned experiences via `deleteExperience` first. The gap
  between the two steps is **F-266**, open.
- **A `postgres`-owned definer function CAN delete from `auth.users`** — verified against dev
  before the feature was written, because if it could not, this was an Edge Function instead.
- **The `deleted_comments` archive now OUTLIVES the account.** The profile is scrubbed rather than
  removed, so nothing cascades it away. `ACCEPTED.md` was revisited and the privacy policy's
  claim to the contrary was corrected — it had become false.

`audit:e2e:account-deletion` is **12/12** against a throwaway account it signs up itself, since the
run destroys its subject. **728 specs / 57 script tests.**

**Production caught up the same day, and there is now a check that says so.**
`npm run db:check-parity` reads `supabase_migrations.schema_migrations` from **both** projects and
names exactly which migrations are missing where, in both directions — a version a database has and
the repo does not means SQL was applied by hand. It is link-independent and hard-targeted, because
`db:status` answers only for whatever was linked last, which is how production spent this session
four migrations behind while every local check stayed green. **It caught that on its first run.**

Rolled out after a verified backup (`trippy-production-20260810T175548Z.dump`, 343 kB, 692 TOC
entries, 50 rows across 26 tables): quantities, video, self-leave and account deletion applied to
production, and **both projects now read 158 columns, 67 policies, 22 indexes** with parity green
46/46. The link was switched back to dev afterwards — it is global state, and leaving it on
production is how the next `db:push` goes somewhere nobody intended.

**F-170 stays open**, reduced: the check needs database passwords so it cannot run in CI (F-178's
wall), and the client still deploys itself from `main` while migrations go by hand. The drift is
visible on demand, not enforced. **61 script tests.**

**`SIGNED_URL_TTL_SECONDS` is one hour, not twelve (F-189), and it is a revocation window rather
than a UX setting.** A signed URL is a bearer capability — it keeps working after sign-out, after
removal, after account deletion — so that constant answers "how long does someone who just lost
access keep working links to the group's photos", and there are now three one-tap ways to lose
access. It was 12h because an expired URL meant a broken thumbnail until a full reload; the render
sites repair on `(error)` now, so that reason is gone.

**F-165 was fixed by the cache, not the TTL** — path memoisation with a half-life re-sign is what
keeps `[src]` stable — and the ledger implied otherwise for weeks, which is precisely what kept
this stuck. `scripts/signed-url-ttl.test.mjs` pins the value with F-189 in the failure message.
Repairs allow **one attempt per path**: an expired URL and a revoked one are the same failure from
the client, and the revoked case must settle rather than loop. **733 specs / 64 script tests.**

## Edge Functions (added 2026-08-10)

There is now a **third deploy target** beside Netlify and migrations:
`supabase functions deploy <name> --use-api`. **`--use-api` bundles server-side and needs no
Docker**, which is what makes it usable here at all — Docker is not installed and already blocks
`db pull`/`db diff`. It follows the same global link as `db:push`, so check `db:which` first.

The first one is `supabase/functions/storage-sweep` (F-266). Four things it established that any
later function inherits:

- **The service-role key is injected by the platform** (`SUPABASE_SERVICE_ROLE_KEY`), so it never
  enters git, CI or a bundle. That was the deciding argument against a GitHub Actions cron, given
  F-191 (CI handed a token to dependency install scripts; both closed 2026-08-10/11) and F-175
  (`main` was unprotectable until the Pro upgrade).
- **JWT verification is not authorization.** It only proves a token is *valid*, and every signed-in
  member holds one — measured, an ordinary user reached the function body. A function that must not
  be user-triggerable needs its own caller check.
- **A migration runs on every project**, so anything project-specific inside one is a bug waiting
  for the second project. The cron schedule reads both its URL and its key from `vault`; a
  hard-coded ref would have had production calling dev's function.
- **`storage.objects` cannot be deleted from SQL** — the platform raises *"Use the Storage API
  instead"* — and an orphaned object is undeletable by any *client*, because the delete policy
  needs a `media` row the orphan lacks. Only the service role can remove one.

**The sweep is proven end to end** (F-266 closed): one aged orphan detected, swept, verified gone —
`candidates=1, deleted=1`, bucket 7 → 6, run recorded, with an ordinary signed-in user and the
publishable key both refused 403.

**The caller check took FOUR attempts, and the failures are the useful part.** Comparing against
`SUPABASE_SERVICE_ROLE_KEY` refused the dashboard's own service_role JWT — *the injected key is
never the string you are holding*. A random secret in the `Authorization` header was refused by the
platform before our code ran, because with `verify_jwt` on that header must be a credential the
gateway recognises. Reading the **`role` claim** then worked for exactly as long as the keys were
JWTs — and stopped on 2026-08-10, below.

**Both projects moved off legacy JWT keys to revocable `sb_secret_` keys the same day**, after one
leaked into a transcript. Four things worth knowing before touching credentials here:

- **The client is unaffected by any of it.** Both `src/environments/` files ship
  `sb_publishable_…`, which is not derived from the JWT secret — no rebuild, no redeploy. Rotating
  the *JWT secret* is the heavy option the dashboard warns about (it drops every session); rotating
  a *secret key* is a revocation and drops nothing. Prefer the latter, and on production treat the
  former as an incident.
- **The sweeper 403'd on its own credentials afterwards.** An `sb_secret_` key is opaque — no
  payload, no claims — so a claim-reading check refuses the one caller it exists to admit. The
  check is now **membership in `SUPABASE_SECRET_KEYS`**, which the platform injects as a JSON
  object mapping key *name* to value. Admin credentials by definition, so publishable keys and user
  tokens are excluded by construction rather than by enumeration; it fails closed if the variable
  is missing, and revocation stays the gateway's job.
- **`SUPABASE_SERVICE_ROLE_KEY` is now itself an `sb_secret_` key**, swapped by the platform, still
  good against the storage API — and still not equal to the key in `.env.audit`. A project has
  several.
- **`db:backup`'s storage mirror authenticates with `SUPABASE_SERVICE_ROLE_PROD`** and is the only
  copy of users' photos, since Supabase's own backups exclude storage on every plan. Verify it
  first after any credential change, before anything else.

`.env.audit` holds `SUPABASE_SERVICE_ROLE_DEV` and `SUPABASE_SERVICE_ROLE_PROD`, so the sweep can
be run from here. **Verify the cron path, not just the function**: fire the migration's own
`net.http_post` body from SQL so it reads `storage_sweep_key` out of `vault.decrypted_secrets`, then
read `net._http_response`. Calling the function with a key from `.env.audit` proves the function;
only the vault version proves the thing that runs at 04:23, and the vault secret is what silently
rotted.

**The invite link names what it invites you to (F-245 closed).** `/join/:token` is
**deliberately unguarded** — that one line of routing config *was* the finding, since `authGuard`
rewrote every stranger to `/login` before the page rendered. `scripts/invite-route.test.mjs` fails
if a guard returns, and exists because re-adding it breaks nothing any other test would notice: the
app keeps working for everyone who already has an account.

`preview_experience_invite` is the **fifth anon-executable RPC** (F-195's set), and it is safe for
a reason worth not re-deriving: the token is 128 bits, and anyone holding a valid one can already
join and read everything — so a trip name and an inviter's display name are *strictly less* than
the link already grants. Expired tokens return status and nulls only. See `ACCEPTED.md`.

**740 specs / 74 script tests.**

**Everything above is live as of 2026-08-10.** `main@32aece7` serves `main-W65563YC.js`, both
projects read **164 columns, 67 policies, 23 indexes**, `db:check-parity` is green **48/48** both
ways, and the storage sweeper is deployed to production with its vault secrets and a daily cron —
its first production run reported `candidates=0, deleted=0`.

Two things were verified on the live origin because nowhere else can verify them: a missing path
under `/assets/` now **404s** where it returned the app shell with a 200 (F-267 — the reason it
mattered was `og:image`, not the app), and `preview_experience_invite` answers an anonymous caller
correctly for a bogus token.

**The invite funnel is counted, and the privacy policy was corrected to match (F-247, reduced).**
`funnel_counters` holds a **daily tally per event and nothing else** — no user id, no session, no
IP, no experience id, not even a row per event. Nothing to correlate, because nothing to correlate
*with*. Counted inside the RPCs that already run, and `bump_funnel_counter` is revoked from every
client role, so inflating a count needs the ability to call the real RPC. Read with
`npm run funnel` (joins over **live** previews — an expired link never had a chance).

Two things to know before touching it. **`preview_experience_invite` is no longer `stable`** — a
STABLE function cannot write, and that marker had to go for it to count at all. And the policy's
"no analytics" line is now **guarded by a biconditional** in `promised-capabilities.test.mjs`:
counters without the disclosure is a policy that lies, the disclosure without counters is a policy
that over-claims, and the table gaining a `user_id` fails CI. **77 script tests.**

**The uptime workflow's checks can now fail (F-171, reduced) — and one correction: the UptimeRobot
monitors already existed**, all three, at a 300s interval, alerting the owner. The cadence half was
never the open part. What was broken: three of five steps were green whenever the origin resolved.
`<app-root>` is in `index.html` whether or not the app boots; the CSP step grepped the header's
*name*; the deep route asserted a 200 that every path returns.

The app check now pulls the hashed `main-*.js` and `styles-*.css` out of the served `index.html` and
fetches them — **an index referencing assets that do not exist is a broken deploy**, and it is the
only browser-free proxy that would have caught both real outages. It keys on status and
**content type, not size**: the SPA 404 body is 4,330 bytes, *larger* than the real `main-*.js` at
6,861 compressed. The CSP step byte-compares against `public/_headers`, which is why this workflow
now carries its first `actions/checkout`. Every check was run against a broken input before being
written in. **82 script tests.**

**Backups have a second copy (F-169, reduced).** `npm run db:backup:offsite` tars the backup root,
encrypts it with **gpg AES-256 before it leaves this machine**, and writes the ciphertext into the
OneDrive folder already syncing here — the sync service only ever holds ciphertext, so no vendor is
trusted with users' data. Verified by **round trip**: decrypt, extract, `pg_restore --list` (695 TOC
entries), and it refuses rather than reporting an unverified copy as a backup.

**`BACKUP_PASSPHRASE` must also live somewhere that is not this machine.** A key that dies with the
laptop leaves an unreadable archive and a false sense of safety — worse than knowing you had none.

Two Windows traps encoded in the script: GNU tar reads a drive colon as a remote host spec
(*"Cannot connect to C: resolve failed"*) and `--force-local` is absent from the bsdtar Windows also
ships, so nothing hands tar a path with a colon; and the passphrase goes to gpg on **stdin**, never
as an argument. Still open: no automation, and restores log every user out.

**A trip's cover is now one of its own photos (F-086 fixed), and dev is two migrations ahead of
production.** `20260810221500_experience_cover` adds `cover_media_id` with `on delete set null`
plus `set_experience_cover()`, which checks the creator **and** that the media belongs to that
experience — the second clause is the one that matters, since without it the cover column is a way
to read across an experience boundary. Probe 7/7 on dev, fail-first. **754 specs / 85 script
tests**, build 568.13 kB raw / 141.60 kB transfer, `db:check-live` on dev 168 columns / 67 policies
/ 23 indexes, `check-ledger` 267 findings.

**Production caught up the same night.** Backup first
(`trippy-production-20260810T213931Z.dump`, 354 kB, 705 TOC entries, 51 rows across 27 tables),
then `funnel_counters` and `experience_cover` applied. Both projects now read **168 columns, 67
policies, 23 indexes**, `db:check-parity` green **50/50 both ways**, and production's
`experiences_cover_media_id_fkey` was verified by generating types from it and diffing against the
committed ones — the constraint name is load-bearing for the client's embed, and the migration
names it explicitly precisely so both projects cannot disagree. The link was switched back to dev
afterwards. **The client is not deployed**, so it now trails the database rather than leading it,
which is the safe direction (F-170).

Four things from it worth not rediscovering:

- **The empty state renders no `<img>` at all.** That is the finding, not a detail: pointing the
  same tag at a bundled default asset would look identical in a screenshot and would still be
  wrong, because the point is that nothing is fetched. A CSS gradient from the experience id, hue
  only — saturation and lightness are constants, so no id can produce white-on-invisible.
- **Adding a second FK to `media` silently re-shaped an existing embed.** PostgREST turned the
  dashboard's `media ( count )` from a to-many count into a to-one join the moment `cover_media_id`
  appeared. `db:gen-types` caught it; nothing in the SQL failed. Both embeds are disambiguated by
  constraint name now, and the migration **names the constraint explicitly** — the name is
  load-bearing for the client, so a future migration recreating that FK under a different name
  would break photo counts with nothing failing at build time.
- **F-238 closed from the other end.** Its leak was a member-written `cover_photo_url` bound into
  `[src]`, with the production CSP the only thing stopping it. The read is gone rather than the
  column pinned; the column is now dead and `schema.sql` says so where it is declared.
- **`check:deploy` read prose as code** — five files *explaining* the picsum removal made it demand
  a CSP entry for the origin just deleted, and its own printed advice would have undone the fix. It
  strips comments now. Fifth script today needing the same change; treat it as a house rule: **a
  guard that reads source must strip prose first.**

Two things about that reversal are worth knowing before touching this area. **Real names are not in
the `profiles` select grant** — F-186's pattern, so other members see `display_name` and the owner
reads their own through `own_profile_names()`. And returning `search_users` to an email match
**reopened** `ACCEPTED.md`'s oracle residual; that entry records the whole round trip rather than
just the current state.

**trippy is installable (F-249), and the service worker is deliberately NOT part of it.**
`public/manifest.webmanifest` plus a `<link rel="manifest">` and a light/dark `theme-color` pair in
`src/index.html`. The criterion that decided the scope, measured rather than recalled: **Chrome
dropped the service-worker requirement for *menu* installation** in v108 mobile / v112 desktop, so a
manifest alone earns "Add to Home screen" and Bubblewrap needs no worker. What a worker still gates
is the **automatic** install prompt and offline — and `ngsw` would put its own versioned app-shell
cache on top of **F-181**'s stale-chunk recovery, two mechanisms deciding independently what to do
about a chunk that no longer exists. Separate change, on purpose.

Four things worth not rediscovering:

- **The master is not edge-to-edge art.** Measured by alpha bounding box, the pin occupies x 24-76%,
  y 13.5-79% and sits high, so insetting the canvas to the maskable safe zone stacks margin on margin
  and parks a small mark above centre. `scripts/brand-mark-sizes.ps1` locates the art on each run,
  crops to it, and scales so its **diagonal** is 80% of the canvas — fitting the longest side leaves
  the corners outside the safe circle. The ground is opaque (A=255, read from a pixel; a preview
  renders transparency as white and would look identical either way).
- **Exempt used to mean unbounded.** The three icons are EXEMPT from `asset-weight.test.mjs` with
  og-card's reason — install-time, never on the render path — so `MAX_TOTAL_BYTES` keeps meaning
  "first-paint weight". That left the exempt set with no ceiling at all, which had been true since
  og-card landed, so there is now a second budget: **`MAX_SHIPPED_BYTES` (768 kB) covers everything
  including exemptions**, set just above the measured 637,442. F-273's alternative — a home outside
  the walked directories — was rejected: it ships an asset while hiding it from the only thing that
  measures it.
- **`scripts/manifest.test.mjs` compares the manifest's `sizes` to the PNG IHDR.** A 512 entry
  pointing at a 256 file installs a blurred icon with every other check green, and nothing else here
  compares a number in a JSON file to the pixels in an image. It also pins `theme_color` to
  `styles.css`'s `html` background, since a mismatch is a visible seam nobody developing the app
  would ever see. All 12 assertions mutation-verified red first.
- **A manifest is JSON, so it holds no reasoning** — that is why the test file carries it, and why
  `index.html`'s link is commented.

Full gate green by exit code: **796 specs, 103 script tests**, lint, both typechecks, `check:deploy`,
and `verify:deploy` against a real build. Proven in a real browser against that build — manifest 200
`application/manifest+json`, all three icons decoded at their declared sizes, no Chrome manifest
warning. **Verified on the live origin the same day**, which is the only place the `_headers`
content-type rule is real: `/manifest.webmanifest` answers **200 `application/manifest+json`, 915
bytes** where it used to return the 1,666-byte app shell, and all three icons serve as `image/png` at
their exact byte sizes. `check-ledger` **273 findings**. No database or dashboard state touched or
measured.

**A video this browser can't play now says so — and the repair underneath it was looping (F-265,
F-274).** The finding asked for a viewer-side warning; building it found that `(error)` on a media
element re-signed the URL, rebound `[src]`, reloaded, failed and re-signed again, **unbounded**.
`SignedUrlCache.refresh` guards only the case where *signing* fails, and an unplayable codec signs
perfectly. Measured before changing anything: **ten `error` events, ten signed-URL requests**
(`Expected 10 to be 1`). `timeline-photo.store.ts` documented the opposite guarantee, which held for
a revoked URL and nothing else.

Four things worth not rediscovering:

- **The bound goes where the retry is triggered**, per media row, keyed on *we already tried* rather
  than on *why* — so it covers a dead codec, an object deleted under a valid signature (F-174), and
  whatever fails next. It is reset on navigating to another photo and when the grid reloads.
- **The bound IS the detection.** `MediaError.code` reports `SRC_NOT_SUPPORTED` both for a missing
  decoder and for a source that would not load, so the codes cannot separate them — but the sequence
  can: an error that survives a freshly re-signed URL was never about the URL.
- **The codec string matters more than the API, measured in Chrome 151:** `hvc1.1.6.L93.B0` answers
  `true`/"probably" while the bare `hvc1` answers `false`/"". A probe written the obvious way reports
  "no HEVC" on a browser that has it. The same run showed **this Chrome decodes HEVC**, so "Chrome
  can't play HEVC" is per-device (hardware-dependent), not general — which is why the app asks the
  browser in front of it rather than inferring from a user agent.
- **`MediaSource.isTypeSupported` words the message, it never raises it.** `.mov` alone would be a
  false alarm: iOS "Most Compatible" records H.264 in a `.mov` that plays everywhere. The poster
  stays on screen under the message, and nothing promises a retry or a conversion — there is no
  transcode until a server-side tier exists.

**809 specs**, 103 script tests, full gate green by exit code.

**The origin serves its own files now (F-194, F-250, F-183).** `robots.txt`, `sitemap.xml` and
everything under `/.well-known/` answered **200 with 5,603 bytes of app shell** — absent and
indistinguishable from present — and the worst instance was the one with a header rule:
`_headers` relabelled that HTML as `application/json` for the AASA path, so a file that did not exist
was served as HTML pretending to be JSON, under a comment claiming the rule "only fires if the file
does". Four things worth not rediscovering:

- **The fix for absence is a 404, not a placeholder.** `/.well-known/*  /index.html  404` — F-267's
  mechanism one prefix over — works because a 200 rewrite without `!` never shadows a real file, so
  dropping one in still wins. **`assetlinks.json` is deliberately NOT written**: it must carry a real
  Play App Signing fingerprint, and a Digital Asset Links file with a placeholder fails *exactly*
  like a missing one while looking finished. F-273's gate row stays unmet, with the blocker correctly
  named as a certificate rather than a file.
- **`Disallow: /join/` is a security line.** An invite token is a bearer capability, those links get
  pasted into group chats, and an HTML `robots.txt` contains no directives at all — so the site was
  "allow everything" by accident rather than by decision.
- **`scripts/origin-contract.test.mjs` compares three files that have no reason to agree**:
  `robots.txt` forbids paths, `sitemap.xml` advertises them, `app.routes.ts` decides which exist. A
  sitemap URL its own robots file disallows, or one with no route behind it, is caught by nothing
  else here.
- **Immutable caching must not reach three things**, each recorded in `_headers`: `index.html` (a
  cached index naming deleted chunks is **F-181 rebuilt from the cache side**, and the recovery
  handler cannot help because the browser never re-fetches the index), `/assets/*` (not
  content-hashed — stable filenames, so `immutable` pins a changed icon for a year), and
  `manifest.webmanifest`. The guard is a biconditional **derived from the build**:
  `check-deploy-config.mjs` requires both a `_redirects` 404 rule and an immutable cache rule for
  every prefix `dist/` actually emits.

**809 specs, 112 script tests**, full gate green by exit code. Ten mutations red first, and
**verified on the live origin**: `robots.txt` `text/plain` 1,484 bytes, `sitemap.xml`
`application/xml`, all three `.well-known` paths 404, `immutable` on the hashed bundles and
`max-age=0` on `index.html`, the manifest and `/assets/`. One measured fact worth keeping:
**`_headers` applies regardless of status** — the AASA path answers `404 application/json`,
since the rule matches by path and a `_redirects` status does not suppress it.

A process note from the same run: the first verification measured the **old** deploy and
reported the pre-fix state as the result. The detector waited for the served `main-*.js` to
match a local build, and a `public/`-only change never moves the bundle hash, so it matched
instantly. **A deploy detector keyed on a bundle hash silently succeeds for exactly the class
of change whose only verification is live.** Poll for something only the new deploy can
produce.

**The write boundaries stopped leaning on PostgREST (F-237, F-193), and dev is one migration ahead
of production.** `20260812011407_write_boundaries` — a column grant plus five DELETE policies and two
definer helpers. Four things worth not rediscovering:

- **F-237 was reproducible and is now refused for the right reason.** `itinerary_item_attendees` was
  the one updatable table with no column-level UPDATE grant, and its policy requires only
  `invited_by <> auth.uid()` — which anyone but the caller satisfies. The forge moved `invited_by` to
  a member who had done nothing; it now fails with **42501**, asserted specifically, because a
  *policy* denial would satisfy a naive test while leaving the grant absent.
- **A `revoke` breaking the feature is the likelier failure than the hole staying open.** Two
  assertions cover it: accepting an invitation normally still works, and still leaves `invited_by`
  pointing at the real inviter. Same shape as the five positive "a current member CAN still delete
  their own row" assertions added for F-193.
- **F-193's suite cannot prove F-193's fix, and its header says so.** The five DELETE assertions
  passed before and pass after — a removed member was refused only because PostgREST emits
  `RETURNING`, and no client can choose that. The fix's real evidence is a new **policy-body** check
  in `db:check-live`: five named policies and the predicate each USING clause must contain,
  deliberately not a general body diff (Postgres reformats expressions; a noisy check gets ignored).
  Reason it mattered: dev runs PostgREST 14.15 and production 14.5, so a dev measurement never
  transferred.
- **A subquery inside a policy is subject to the referenced table's RLS**, so `exists (select 1 from
  ideas …)` would rebuild the dependency being removed, one level down. `idea_votes` and
  `itinerary_item_attendees` get security-definer helpers shaped after `is_list_experience_member`.

**`ACCEPTED.md` was missing an entry F-064's migration claimed it had made** — *"Recorded in
audit/ACCEPTED.md"*, and it was not, for nine days, in the one file ten lanes are told to read before
reporting. Now covers all nine objects.

`audit:e2e:write-boundaries` **23/23** (4 failing first), baseline 41/41, dev at **176 columns / 68
policies / 24 indexes**. 809 specs, 112 script tests, full gate green by exit code.

**A chat message can be taken back (F-146), and dev is three migrations ahead of production.**
`chat_messages` had no UPDATE and no DELETE policy at all — the only permanent-by-accident content in
the app. `delete_chat_message()` is now the only write path: soft, archived, tombstoned, author **or
trip creator**, and system messages resist both (`author_id is null`). Five things worth not
rediscovering:

- **`body` is nullable rather than blanked to `''`, as a testing decision.** `db:gen-types` turns it
  into `string | null`, so every render site became a compile error; blanking would have compiled
  everywhere and shipped an empty bubble. A second migration adds
  `chat_messages_body_present_unless_deleted` so `body is null` means *exactly* "deleted" and the
  thread renders off one column instead of two that could disagree.
- **The client half would have shipped broken.** The store already subscribed to realtime UPDATE, but
  its handler copied only the itinerary-tombstone columns — correct while a trigger was the only
  thing that ever updated a chat message. A delete would have arrived on that channel and been
  dropped: every *other* tab keeping the text until reload, invisibly to whoever deleted it.
- **F-275, found not reported: there is no organiser moderation right anywhere in the schema.**
  "creator can delete their own idea" means the row's author, not the trip's, and the migration whose
  filename suggests otherwise grants delete on `storage.objects` for the deletion sweep. So F-271's
  notification (*"You can remove content or members"*) was false for everything the organiser had not
  written. Both it and the report sheet are kind-aware now; the capability gap for photos, comments
  and ideas stays open as a product decision nobody has made.
- **A sixth guard read prose.** `modal-dismiss.test.mjs` counted a comment *explaining* `appModal` as
  a modal and failed at a line number inside an English paragraph. It strips comments now, replacing
  them with newlines so line numbers still land. House rule, restated: **a guard that reads source
  must strip prose first.**
- **A probe reported a product defect that was not there.** The realtime assertion timed out on first
  run, which reads exactly like the feature being broken for other viewers; a two-minute standalone
  showed INSERT and UPDATE arriving fine. The probe was racing its own subscription. **Verify the
  harness before believing what it says about the product.**

`audit:e2e:chat-deletion` **16/16**, baseline 41/41, dev at **186 columns / 68 policies / 24
indexes**. **820 specs**, 112 script tests, full gate green by exit code.

**Every policyless table now revokes as well as denies (F-276), and a guard enforces the rule.**
"RLS on, zero policies" is the design for anything only definer functions touch — and four such
tables still carried `select/insert/update/delete` for the client roles, because no revoke was ever
declared. As a signed-in user they answered `SUCCEEDED rows=0` where `deleted_chat_messages`,
written hours earlier with the revoke, answered **42501**. No live exposure; the cost was **F-215** —
a restore re-grants ALL and only a *declared* revoke comes back.

- **The finding undercounted and the guard said so.** It named three tables; `storage_sweep_runs` is
  a fourth. `scripts/policyless-tables.test.mjs` derives the set from `schema.sql` (RLS-enabled minus
  has-policies) rather than from a list somebody remembered.
- **Its first draft was wrong in the dangerous direction.** A single-line `create policy` pattern
  missed every policy written with `on <table>` on the next line — most of them — and reported
  fourteen policyless tables including `experiences`. It now carries a guard-the-guard test: the
  parse must find policies where they obviously exist, and fewer than half the RLS tables may look
  policyless, since a parse broken the other way demands nothing and passes forever.
- **A revoke that over-reaches breaks things silently**, so every writer was verified `security
  definer` first, and `npm run funnel` was checked to read `funnel_counters` as `postgres.<ref>` over
  a direct connection rather than as `authenticated`.
- **`audit:e2e:chat-deletion` flaked at 13/16 under load** — the realtime assertions timing out at a
  15s ceiling, a false alarm indistinguishable from the true one it exists to catch. Raised to 30s.

820 specs, **115 script tests**, full gate green by exit code.

**Stored bytes are counted and bounded (F-258, F-173), and dev is one migration ahead of
production.** Three definer functions over `storage.objects` plus a 500 MB per-experience ceiling.
Five things worth not rediscovering:

- **Production was 2.1 MB, and 1.58 MB of it was one avatar** predating the 2026-08-11 downscale.
  78% of everything stored, in a file nobody knew was there — the argument for counting, measured.
- **The trip-level counter checks membership inside itself.** A definer function never passes
  through an RLS policy, so that predicate is the entire boundary (F-193); without it any signed-in
  user could size any trip. The two functions that list across experiences are `service_role` only.
- **The cap fires after the bytes are spent, and that is a compromise, not an oversight.**
  `uploadPhotos` writes storage first and inserts rows in one batch at the end (F-167), so a refusal
  aborts the statement and orphans the batch — acceptable only because the sweeper (F-266) collects
  aged orphans daily. A check inside a `storage.objects` INSERT policy would stop the bytes earlier
  and was rejected: once per object rather than once per batch, on the most bug-prone surface here.
  The client checks first and **fails open**; `scripts/storage-cap.test.mjs` pins the two copies of
  the number, since a client limit *above* the server's is the silent direction.
- **Testing a 500 MB cap does not need 500 MB.** The probe inserts a `storage.objects` row
  *declaring* a large size — the trigger's actual input. Two platform facts found by hitting them:
  such a row can be inserted from SQL but **not deleted** from SQL (`storage.protect_delete()` raises
  42501), and a `Blob` with no `type` is refused as `application/octet-stream` whatever
  `contentType` says.
- **The project-wide total is measured and nothing acts on it**, deliberately: a global ceiling would
  deny honest users because of someone else's usage, unattended.

`audit:e2e:storage-metering` **13/13**, baseline 41/41. **828 specs, 117 script tests**, full gate
green by exit code. **The migration must reach production before the client** — the pre-flight calls
`experience_storage_bytes`, which is the opposite ordering from F-146's.

**2026-08-12: every trigger function revokes EXECUTE from the client roles (F-277), on both
projects.** Grant-only, no client half, so no ordering constraint either way. Both projects read
**186 columns, 68 policies, 24 indexes**; `db:check-parity` **58/58 both ways**; production rolled
out after a verified backup (`trippy-production-20260812T180627Z.dump`, 384 kB, 753 TOC entries,
**63 rows across 30 tables** — up from 51/27 two days earlier, so real users are active).

Two things worth carrying forward from it:

- **Revoking EXECUTE does not stop a trigger firing** — Postgres checks that privilege when the
  trigger is CREATED, not each time it fires. Documented, and still verified by firing all of them,
  because `handle_new_user` runs on `auth.users` insert and being wrong means nobody can sign up.
  `audit:e2e:account-deletion` is the proof that matters: it signs up a throwaway account and later
  asserts on its scrubbed profile shell, so a profile existing at all is that trigger firing.
- **`db:check-live` cannot see grants** — its scope is columns, policies and indexes. So "the
  migration applied" was not accepted as "the grant is gone": both projects were read directly with
  `has_function_privilege` over `pg_proc`, 15/15 revoked on each. Any future grant work needs the
  same direct read; nothing in the standard checks covers it.

**2026-08-14: one restore rehearsal, four dormant defects — and then it passed.** The first
`db:restore:rehearse` since 2026-08-05 (~20 migrations of drift) failed four different ways, each
defect dormant since its trigger landed and each one a live grenade for a REAL production restore.
The four, one line each (full story: `audit/fixes/2026-08-14.md`, and the **`db-backup`** skill):
**F-279** — the F-215 re-hardening extractor matched `revoke` inside the policy name `"members can
revoke invites"` and crashed the restore mid-flight (identifiers are prose too); **F-280** — the
privilege verify false-alarmed on every guarded object added since it was written (a verifier that
cries wolf on correct state is how the real recurrence gets waved through); **F-281** — `DROP TABLE
media` silently fails in every `-n public` restore (a storage policy pins it), the survivor loses
its PK, and restored data ACCUMULATED 6→36→66; **F-282, HIGH** — the auth restore depended on the
profiles→users FK that F-243 deliberately removed, so `handle_new_user` collided with surviving
rows and the COPY died wholesale: **zero users, reported as "1 error ignored"**. Run 4 passed all
four verifications (31/31 counts both directions, privileges precise-clean). Two lessons that
outrank the fixes: **a recovery path exercises couplings nothing else exercises and decays at the
speed of everyone else's fixes** — F-243 was correct, probed, and still broke the restore, because
no probe restores; and **when a rehearsal dies mid-restore, the crashed run's own safety dump is
the only healthy snapshot** — a fresh run snapshots the corruption. 152 script tests.

**2026-08-14: the roster re-reads itself, and the one injectable without a stub factory cost 92
specs (F-285).** `ExperienceService` is `providedIn: 'root'` and loaded once per signed-in user,
then again only for whoever *caused* a roster change — so another member joining, leaving or being
promoted never reached this client until a full page reload. It now has a `RefreshGate` like every
other dataset, driven from the experience shell's `ngOnInit` and each NavigationEnd inside it, from
`onVisibilityChange`, and from the dashboard. Four things worth not rediscovering:

- **F-113 gave six datasets a gate and skipped the only one that is about other people** — the one
  a single client can never keep current by itself. Stale, it excluded a real member from an expense
  and printed "(no longer a member)" beside their live debt, because `ExpensesStore` *does* refresh
  and the roster it renders against did not.
- **Realtime is the obvious mechanism and is a trap here.** `experience_members` is not in the
  `supabase_realtime` publication, and per **F-286** one binding on an unpublished table silences
  the *entire* channel while `subscribe()` still reports `SUBSCRIBED` — so a live roster costs a
  migration and risks chat. Rejected deliberately.
- **Refreshing both halves is not enough.** The roster and the expenses referencing it are two
  independent fetches, so the marker still landed on a live member whenever the expenses query won.
  `isDeparted` now withholds its verdict while a load is in flight; the cost is that a genuinely
  departed member's marker blinks off for one round-trip, which is **accepted and pinned by a spec**
  so nobody retires the guard by "fixing" the flicker.
- **`store-stubs.ts` had seven factories and a header claiming five, and `ExperienceService` — the
  widest injectable in the app — had none.** 24 spec files hand-wrote a `useValue` for it, so adding
  one method broke 92 specs across 12 files with `refresh is not a function`, in suites about
  clipboards and focus traps. It is the eighth factory now, and its typed surface immediately caught
  a `getById` fixture the untyped stub had been accepting. That is the file working as designed:
  **the breakage belongs at the moment the service changes, not scattered across unrelated suites.**

Fail-first verified by mutating all four call sites in one run: exactly the five predicted specs
red, nothing else. **934 specs / 152 script tests**, lint, both typechecks, `check:deploy`,
`check-ledger` (292 findings) and the build (580.89 kB raw / 144.57 kB transfer) green by exit code.
Client-only — no migration, so no dev/production ordering constraint.

**Verified in a real browser with two live clients the same day**, which is the only place this bug
was ever visible. A signed-in owner sat on a one-member trip; `dev1` joined through the real invite
link from a second client and paid a $50 expense split two ways. With the tab never reloaded, the
owner's roster read **1 while the server read 2** — then an in-trip tab switch took it to **2**, with
`dev1` named in the balances and **no "(no longer a member)"** anywhere. Both halves of the finding,
measured rather than argued.

Two things that run only in a real browser and are worth knowing:

- **The visibility trigger could not be exercised from here.** A minimised or occluded Chrome window
  keeps `document.visibilityState === 'hidden'` no matter what the automation does — a CDP click
  gives the page focus without making it visible, and `Page.captureScreenshot` times out because
  nothing is painting. That trigger rests on its spec and its mutation run; the NavigationEnd one
  was exercised live.
- **It immediately exposed F-293**, which is the more interesting result. `ExpensesStore.load()`
  freezes `this.member(row.paid_by)` into the row at map time while `balances` re-resolves in a
  `computed()`, so with the roster arriving second the same person rendered as **"paid by Unknown
  user"** on the expense and **"dev1"** in the balances directly above it, and never self-corrected.
  A reload fixes it, which is the proof it is eager capture plus fetch ordering rather than missing
  data. Pre-existing — before this fix the roster never refreshed, so both surfaces were consistently
  wrong and the disagreement could not appear. **Fixing a staleness bug makes every eager snapshot
  taken from that stale data newly visible**; expect more of this shape.

**F-293 fixed the same day: an expense carries ids, and its people are resolved where they are
rendered.** `paidBy` → `paidById`, `splits[].member` → `memberId`, with the name, initials and colour
resolved in the template through `context.resolveAuthor`, hoisted once per block with `@let`. Four
things worth not rediscovering:

- **This is not a new pattern — `ShoppingStore` has always done it** (`assignedTo` is a raw id,
  resolved in a template-called method). Four other stores still do the eager thing and are filed as
  **F-294**: chat is the worst of them (no reactive counterpart at all, and the store outlives tab
  switches), and `ItineraryStore.otherNames()` is a *different* bug in the same clothes — it composes
  a chat message BODY from resolved names, so a placeholder can be written into permanent data, and
  eager resolution there is arguably correct.
- **`resolveAuthor` was built to be called from a template** and says so: synchronous in all three
  branches, its only side effect wrapped in `queueMicrotask` so the signal write lands after the
  render pass, and `departedLookups` caps it at one network call per id ever. It converges in one
  extra change-detection pass and cannot loop.
- **Renaming rather than repurposing the fields was the point.** Every call site became a compile
  error, so the compiler enumerated all five TS sites and all four spec suites instead of leaving
  silent survivors. `balances` came out *simpler*: it had been unwrapping objects back to ids to feed
  `netBalances`, which takes raw strings.
- **`MemberBalance.member` deliberately still holds the object** — it comes from a `computed()` that
  re-resolves each evaluation, which is the half that always worked.

**No expenses spec could have caught this**, because every one of them stubbed a roster that already
contained everyone, so the placeholder branch never ran. `expenses-late-roster.spec.ts` starts with
the payer absent and adds them. Mutation-verified with a memoising `frozenAuthor()` reproducing the
old capture: exactly the two intended specs red. **Re-verified live with two clients** — avatar `DE`
and "paid by dev1" where the pre-fix run showed `?` and "paid by Unknown user", on a router
navigation with no reload. **938 specs / 152 script tests**, lint, both typechecks, build and
`check-ledger` (294 findings) green by exit code.

**A failed write now explains itself AND reconciles what it left on screen (F-287).** Twenty
handlers across the experience stores set `"… Try again."` without reading the error and returned
without re-reading, so the user got advice that could not work beside state showing the opposite of
the truth. Reachable with one tab: somebody invites you to an event while your page still shows
**Join**, the insert collides on `(itinerary_item_id, user_id)`, and every retry says the same thing
for ever. Five things worth not rediscovering:

- **The message half was already solved and simply not applied** — seven neighbours in the same
  directory used `describeWriteError` (F-155/F-156). The *reconcile* half was solved nowhere:
  **zero of the twenty re-read, and neither did the seven that got the message right.**
  `isStaleStateError(error)` is the new predicate that decides, and it answers on what the error says
  about *our* copy — `23505` we are behind, `23503`/`42501` we are ahead, `P0001` our own RPC refused
  on current state. Not a dead session (the wrapper redirects; the re-read would 401 too), not a
  check violation (the input was wrong, our rows are fine), not a network failure.
- **Re-read BEFORE setting the message.** The loaders clear the same signal, so a message set first
  is wiped by the very refresh that makes it true. The first draft got this wrong and two existing
  upload specs caught it — `loadPhotos()` erasing a partial-batch outcome.
- **A `23505` rule must name its constraints.** `supabase-error.spec.ts` deliberately pins that a
  bare 23505 falls back, because a duplicate friend request and a duplicate invite want the caller's
  own wording. Two named `(parent, user)` keys get "you've already done that"; everything else is
  unchanged.
- **Four handlers had a `try` straddling their re-read**, so a failed refresh after a *successful*
  write was reported as a failed write — a role that did change, reported as "Couldn't change that
  member's role." Splitting them was not optional: adding an error-path re-read is incoherent while
  the success re-read shares the same `catch`.
- **`markSplitPaid` closes F-116's remaining half.** Its `settling` guard only ever covered a
  double-click inside one session; settle the same share from another device and this client got the
  right message beside a share still rendered unsettled.

`scripts/write-error-policy.test.mjs` is the finding's own grep inverted into a guard — comments
stripped first, since the *fixed* handlers explain what they were fixed from — and it carries a
guard-the-guard test plus an assertion that its read-path exemptions still exist. Read paths keep
"Try again" deliberately: a failed read usually is transient, and the shopping tab puts a real Retry
button behind exactly that state.

**Verified live with two clients, running the finding's own sequence**: the browser loaded an
itinerary showing **Join**, dev1 then invited that user, and pressing Join with no refresh produced
*"You've already done that — this page was out of date."* and re-rendered the item as **Accept
invite / Decline** — no duplicate row written. **950 specs / 155 script tests**, lint, both
typechecks and the build green by exit code.

**Creating a trip now starts the group (2026-08-14): friend chips on the create form, the dates
explained before submit, and the location pick confirmed.** Three owner-picked enhancements to
`/experiences/new`, all client-only — the server side already existed. Four things worth not
rediscovering:

- **The creator can invite the instant the insert lands** — `handle_new_experience` makes them a
  member, so `experience_member_invites` inserts pass the members-can-invite policy immediately,
  and picking chips from the friends list satisfies the friends-only clause by construction. A
  failed invite therefore means "the network went away", and it is NOT navigated past silently:
  the form is replaced by a "Trip created, but N invitations couldn't be sent" panel with a Go to
  trip link, because the one thing that must not survive that state is a still-pressable Create
  button over a trip that already exists.
- **With nobody invited in-app, the trip page opens its own invite modal on arrival** (router
  state `openInvite`, cleared via `history.replaceState` because history.state survives a reload
  in some browsers). The chips only cover people already on trippy; for everyone else the share
  link is the invite path, and this hands it over at the moment it matters. No friends on the
  app → the chips section does not render at all, on purpose — an "add friends" detour would
  abandon the half-typed form.
- **`describeTripLength` (dashboard/experience.ts) says what a blank end date means** — both forms
  submit `endDate || startDate`, and that interpretation existed only in the submit handlers. It
  re-derives the UTC-day-number arithmetic rather than importing `daysBetween`, because
  calendar-months imports from experience.ts and the cycle is not worth three lines. Rendered
  `aria-live="polite"` (F-240: recomputed guidance, not a refusal), and it yields `null` for an
  inverted range so it never competes with the validator's error. Same line in the edit dialog,
  where it matters more than it looks: a one-day trip reopens with a BLANK end field.
- **The pin confirmation lives in the parent, not the autocomplete** — the component cannot know
  whether the trip already has coordinates from an earlier session (the edit case), so a
  component-owned line would claim "not pinned" falsely. The parent's line only confirms a fresh
  pick; its absence claims nothing. `editPickedCoords` became a signal for it.

Mutation-verified (all three behaviours knocked out in one run: exactly the six intended specs
red), and **verified live on dev end to end**: the summary line moved through one-day → "6 days ·
Aug 20 – 25" while typing, the pin line appeared on a real Photon pick and withdrew on the next
keystroke, a chip-selected create sent a real invite (row confirmed in
`experience_member_invites`, modal shows "Invited · awaiting response"), a solo create landed with
the invite modal auto-opened and the share link ready, and a refresh did NOT re-open it. **970
specs / 155 script tests**, lint, both typechecks and the build green by exit code.

**2026-08-15: the delete confirm re-reads before it speaks (F-290), and the realtime binding trap
is enforced (F-286).** The week's staleness theme closed out at its most expensive site: F-220's
settled-expense warning was computed from a snapshot nothing refreshed, so a share settled on your
phone was deleted on your laptop under a plain "Confirm delete" — destroying `is_paid`, the only
record anywhere that a debt was repaid. The Delete press now awaits `expenses.load()` and only then
reveals the confirm (a disabled "Checking…" for the round trip). Three decisions worth keeping:
**load(), not refresh()** — the gate would swallow a re-read inside its 2s window; **reveal after
the read** — opening instantly and correcting later would flash the unwarned confirm exactly long
enough to press it; **fail open on a failed load** — blocking deletion on a network blip would be
the worse bug, and the residual (stale warning when the re-read itself fails) is recorded in the
ledger row. Verified live in the finding's own two-device scenario, the second device being a raw
REST call with the browser's own session token.

F-286's guard (`scripts/realtime-publication.test.mjs`) enforces what `ACCEPTED.md`'s publication
entry now records: one `postgres_changes` binding on an unpublished table silences the ENTIRE
channel while `subscribe()` reports `SUBSCRIBED`, so every binding's table must appear in an
`alter publication` in `schema.sql`. Comment stripping is load-bearing there, not hygiene — the
second chat binding has a comment between `.on(` and the literal, so the naive regex undercounts
today's bindings. **973 specs / 158 script tests.**

**Locations autocomplete as you type (2026-08-13), and a picked place carries its exact
coordinates.** `src/app/shared/location-autocomplete.component.ts` (a ControlValueAccessor, so both
forms kept `formControlName="location"`) + `location-search.service.ts`, in the create form and the
edit dialog. Four things worth not rediscovering:

- **Nominatim's usage policy forbids autocomplete** — "you must not implement such a service on the
  client side using the API" — which is why this is **Photon** (`photon.komoot.io`, komoot's OSM
  geocoder, keyless, built for search-as-you-type, in the CSP's `connect-src` and the privacy
  policy's third-party list; ACCEPTED.md entry). Nominatim keeps the map's one-shot geocode of
  free-typed locations. Photon is best-effort, so every failure path renders nothing and the field
  stays the plain input it replaced.
- **Coordinates only mean something while the text is the picked text.** Picking emits them; any
  keystroke after emits null — the same stale-cache rule `update_experience` applies server-side
  when it clears lat/lng on a location change. They persist through the existing
  `set_experience_coordinates` AFTER create/save (best-effort: a trip must never fail over an
  enhancement), so **no database change at all**, and a picked POI pins exactly on the map
  (verified live on dev: "Fushimi Inari" → the actual shrine at 34.9675, 135.7797 on the row).
- **The store injecting a new root service broke a distant suite**: `GeocodingService` reaches
  `SupabaseService`, and a real Supabase client's timers make every `whenStable` time out —
  `experience-delete-confirmation.spec` failed 9/9 with anonymous 5s timeouts. Its own comment
  documents the disease for `SignedUrlCache`; any service added to `ExperienceDetailStore` needs a
  stub in every real-store suite.
- **A wrapping `<label>` cannot label a control inside a child component**
  (`label-has-associated-control`); the edit dialog uses an explicit `for`/`id` pair, and the
  component forwards `data-modal-initial-focus` onto its inner input because appModal's
  querySelector must find the focusable element itself.

**907 specs / 146 script tests**, lint, both typechecks, build 580.45 kB / 144.45 kB,
`check:deploy` (10 origins reconciled). Verified end to end in a real browser against dev,
including the edit dialog's modal focus landing on the combobox.

**F-144 closed 2026-08-13: the `admin` role is assignable, and an owner can hand a trip over and
leave — and dev is one migration ahead of production.** `20260813154043_role_management` adds
`set_experience_member_role` (owner-only, member↔admin, refuses the owner row by name) and
`transfer_experience_ownership` (moves `experiences.created_by` AND the owner role atomically —
F-243's split — with the old owner dropping to admin), and migrates `delete_chat_message`'s
organiser branch from `created_by` to `is_experience_admin`, so all four reportable content kinds
now moderate identically. Four things worth not rediscovering:

- **F-275's bet paid in full**: every moderation surface and the Remove button lit up for a
  promoted admin with zero client rewrites, because `isExperienceOrganiser()` and the policies
  already read the role. The only new client surface is the Members sheet's role controls —
  `canManageRoles` is owner-only where `canRemoveOthers` is organiser-wide, mirroring the server's
  refusal of an admin who mints peers.
- **"Refuses to move the last owner" is enforced by construction, not by counting.** Single owner:
  the role RPC can neither write `'owner'` nor touch an owner row, and the transfer RPC is the only
  path that moves the value and always leaves exactly one.
- **The e2e suite's fail-first run leaked its own probe experience** — cleanup ran as a user whose
  DELETE was RLS-filtered to zero rows and "passed" on `!error`: the probes directory's founding
  lesson, violated by the harness written to enforce it. Cleanup verifies by re-read now. Third
  instance of the pattern: *a probe whose setup step failed will often still satisfy its own
  assertion.*
- **Trip editing and deletion stay with `created_by`, re-affirmed deliberately** — an admin
  moderates content and the roster; they do not own the trip.

`audit:e2e:role-management` **26/26** across three real accounts (fail-first: 14/26 red
pre-migration, the chat assertion failing on the old `created_by` gate specifically), baseline
41/41, `chat-deletion` 16/16 (one 13/16 run was the documented realtime-trio flake; every
authorization assertion passed both times). **881 specs / 146 script tests**, lint, both
typechecks, build, `check:deploy`, `check-ledger` (278 findings) — green by exit code.
**The migration must reach production before the client deploys** — the Members sheet calls RPCs
production does not have yet (F-146's ordering, not F-258's).

**F-144 reached production the same day** — backup first
(`trippy-production-20260813T164553Z.dump`, 386 kB, 92 rows across 30 tables), push, then direct
verification (grants via `has_function_privilege`, the `delete_chat_message` body via prosrc read),
parity **60/60 both ways**, client published as deploy 2 of 3 and verified live. **Then F-155,
F-156 and an F-269 reduction rode the third slot as one train.** All ten write-path call sites now
go through the error policy — `describeRpcWriteError` surfaces our own RPCs' P0001 text (so
`mark_split_paid`'s "No unsettled share to mark paid" reaches users, the message F-116 watched
being discarded) — and a failed idea post restores the typed text instead of eating it, chat's
pattern exactly. Three things worth not rediscovering:

- **NgModel writes a changed bound value to the DOM on a microtask AFTER the change-detection pass
  that noticed it.** A spec asserting the input's value one drain too early reads `''` and looks
  exactly like the feature not working. Chat's own restore spec never hit this — no change
  detection runs between its clear and restore, so the DOM never showed the cleared state.
- **The avatar spec no longer encodes its fixture at runtime** (`src/testing/avatar-fixture.ts`,
  regenerable with `scripts/gen-avatar-fixture.ps1`, decode-verified every run) — the video half's
  F-269 medicine applied to its sibling before it recurred. The row stays open: the 2026-08-11
  flake's mechanism is still unnamed, but the fixture-encode class is out of the suspect list by
  construction. `image-downscale.spec.ts` still encodes per-case fixtures, deliberately.
- **Two encode-adjacent traps**: ESLint's parser overflows on thousands of chained `+` string
  terms (commit large fixtures as an array joined at runtime — flat AST), and PowerShell 5.1 reads
  a BOM-less UTF-8 `.ps1` as ANSI, so generator scripts stay ASCII-only.

**886 specs / 146 script tests**, build 580.10 kB raw / 144.43 kB transfer, full gate green by
exit code.

**The backup runs itself now (F-169, reduced again 2026-08-13), and a stopped backup pages.** A
Windows Scheduled Task (daily 03:30, registered by `npm run backup:task:setup` — config-as-code,
idempotent, `backup:task:dry` to preview) runs `db:backup` nightly plus the offsite half when
`BACKUP_PASSPHRASE` is present. The dead-man's switch is the real feature: every healthy run
records a row in `backup_runs` (F-276 pattern), `hours_since_last_backup()` answers anon with a
bare integer — the **second** deliberate anon-EXECUTE exception, ACCEPTED.md entry added — and
`uptime.yml` fails past 48h, so a dead machine, dead task, wrong password and broken script all
trip the same alarm. Empty table reads 999999: "never backed up" alarms rather than coalescing.
Proven through the real scheduler path on both projects (parity 61/61; production answers 0h to an
anonymous caller). Three measured traps: S4U registration needs elevation (default is Interactive —
locked screen counts as logged on), an Interactive task's visible console gets closed (first run
died 0xC000013A; `-WindowStyle Hidden` now), and gpg comes from Git for Windows via `gpgTool()`.
**Still open:** `BACKUP_PASSPHRASE` absent from this machine, so offsite self-skips
(`offsite=false` on every row, visible not silent); passphrase escrow unverified; restores log
users out. See the **`db-backup`** skill.

**A member can block another member (2026-08-15, store roadmap AS-10 / Apple guideline 1.2), and
dev is one migration ahead of production.** `20260815083000_user_blocks` — a directed
blocker→blocked table, silent by design (the blocked party's view is unchanged), filtered
**client-side at the stores' computed seams**, deliberately not an RLS rewrite; the schema comment
records the tradeoff and the e2e suite pins it (`audit:e2e:blocks`, 11/11 — blocked-author content
is *asserted* to stay server-readable, so a future security pass finds a decision, not a
surprise). Hidden: chat, photos, comments, ideas, friend requests, experience invites. Visible on
purpose: itinerary, shopping, the roster, and above all expenses — hiding a blocked member's
splits would corrupt what everyone else owes. Blocking also pre-closes Play's public-UGC blocking
tripwire. Five things worth not rediscovering:

- **The migration must reach production before the client deploys** (F-146's ordering):
  `BlocksService` selects `user_blocks` on construction, and `list_my_experience_invites` was
  dropped and recreated to also return `invited_by uuid` — the client maps it. `delete_my_account`
  now clears `user_blocks` in both directions.
- **The seam is a private signal plus a public computed.** Each content store keeps its raw rows
  (`allMessages`, `allPhotos`) and exposes a filtered `computed()` — so a block lands mid-session
  with no reload, and a realtime arrival from a blocked author is *stored but never rendered*,
  which the live two-account walk proved: the message posted while blocked appeared only after
  the unblock, proving the channel delivered it silently.
- **BlocksService throws the RAW Supabase error**, not a prose wrapper — the F-287 guard flagged
  the first version's wrapped strings in its own week, and the fix is the policy, not an
  exemption: callers route through `describeWriteError`/`isStaleStateError`, which need the code
  a wrapper strips. A failed refresh keeps the previous block list; emptying it on a network blip
  would unhide everything the service exists to hide.
- **The first e2e draft leaked its probe messages into the seeded chat** — cleanup used a raw
  `.delete()` on `chat_messages`, a table with **no delete policy** (F-146: the RPC is the only
  write path), so RLS filtered it to zero rows and it "succeeded". Fourth instance of the probes
  directory's founding lesson; cleanup now goes through `delete_chat_message` and verifies the
  tombstone by re-read.
- **Block is offered on every non-me row of the members sheet** (outside the role `@else if`
  chain — Report renders only for non-organisers, and an owner must still be able to block), plus
  "Block them too" on a sent member report, plus a Blocked list with Unblock on the profile. The
  live walk covered members-sheet block → content vanishing without reload → profile unblock →
  everything returning; the report→block flow is spec-covered only, because the browser session
  is the trip owner and an owner is deliberately offered Remove, not Report.

**986 specs / 160 script tests**, lint, both typechecks, build, `verify:deploy`, `db:check-sync`,
`check-ledger` (294 findings), baseline 41/41, `account-deletion` 12/12 (it now exercises the
`user_blocks` line in `delete_my_account`).

**Push delivery, web channel (2026-08-15, store roadmap AS-11 / WP-A2 phase 1), and dev is one
migration ahead of production.** `20260815230000_push_delivery` + the `push-sender` Edge Function
+ the app's FIRST service worker. Notifications now leave the app: a `notifications` insert
webhooks the sender through pg_net (URL and key from vault, per project), which encrypts the body
end-to-end (aes128gcm — the browser vendors' push services relay ciphertext) and fans out to
`device_push_tokens`. The privacy policy names push delivery, guarded by a biconditional. Six
things worth not rediscovering:

- **The webhook trigger FAILS OPEN, whole body** — it fires inside shopping assignment, itinerary
  deletion, experience deletion, report submission and invite creation, so an exception over
  broken vault config would break THOSE, not push. Broken config means silently-no-push, which
  `push_send_runs` going quiet makes visible (the storage_sweep_runs pattern exactly).
- **`notifications.actor_id` exists because suppression was impossible without it** — rows
  carried only recipient and body. The blocked-actor rule now runs in BOTH halves: the sender
  records `suppressed_block` (proven through the real trigger path, mutation-verified against the
  no-block scenario), and the in-app list filters at the standard computed seam. The report
  writer deliberately stays actor-less: an actor on that row would deanonymize the reporter.
- **`device_push_tokens` is written only through `register_push_token`, a steal-on-conflict
  definer RPC** — a browser endpoint is per-profile, so when a second account signs in on the
  same browser the row must MOVE, which no owner-scoped policy can express. Sign-out hygiene
  deletes best-effort; the steal is the load-bearing guarantee. Sender prunes on 404/410; boot
  reconciliation re-registers (never trust `pushsubscriptionchange` — it barely fires).
  **The RPC validates the endpoint HOST against the web-push vendor allowlist (F-295) — keep
  that check on any edit.** Without it the RPC was a blind SSRF: push-sender is service-role and
  POSTs to whatever endpoint the row holds, so an unvalidated URL let a member drive outbound
  requests from Supabase's network. Found and fixed the same day it shipped (never on prod); the
  webhook also throttles the outbound send per actor→recipient (F-296, spam/quota), coalescing
  the push while still writing the in-app row.
- **`public/sw.js` has push handlers and NO fetch handler, and a guard pins the absence**
  (`scripts/service-worker.test.mjs`): no request ever passes through worker code, so F-181 and
  every caching invariant hold by construction — which is what let F-249's deliberate
  no-service-worker abstention end. WP-1 (Android) later ADDS the offline handler to this file
  and replaces those assertions in the same PR. The worker suppresses the OS banner when a tab is
  focused and messages clients instead — which forced `NotificationsService` onto a RefreshGate,
  closing a pre-existing load-once-per-session staleness the lock screen would have exposed.
- **`npm:web-push` runs in the Edge runtime** — proven by a deployed spike before anything was
  built (VAPID ES256 + aes128gcm via `generateRequestDetails`, no network). VAPID keys are per
  project: public halves in `src/environments/` (the bundle, by design — `subscribe()` runs from
  the page), private halves in function secrets and `.env.audit`.
- **The gateway only forwards credentials it recognises**, so the vault's `push_sender_key` must
  be a real project secret key — storage-sweep's wrong turn #2, avoided by inheritance. A new
  notification writer landed with the feature: "X invited you to <trip>" on
  `experience_member_invites` insert — the highest-value push, and the D-A4 demo story.

`audit:e2e:push-tokens` 10/10 (registry boundary by re-read, the steal, both sender refusal
branches through trigger→vault→gateway→function; suppression mutation-verified red). Forced
re-runs green: `e2e:notifications` 15/15, `account-deletion` 12/12, baseline 41/41. **1003 specs
/ 168 script tests**, build 587.85 kB raw / 147.16 kB transfer, `verify:deploy` green. **The
migration must reach production before the client deploys** (F-146's ordering), and production
rollout also needs: the function deployed to prod, VAPID + vault secrets set there, and
`push_sender_url`/`push_sender_key` created in prod's vault — the per-project state no migration
carries.

**The dashboard is design 6a (2026-08-19), and the change is client-only.** The signed-in home
screen was rebuilt to the owner's Claude-web handoff (`design/dashboard/README.md`, committed
beside the code): brand + avatar in a slim header, search on its own row, pending invitations as
a one-card-tall scroll-snap carousel (count badge, "N of M", dots — all three derived from one
clamped index signal, so a handled invite leaving the list can never strand the position), the
next upcoming trip promoted to an "Up next" hero (cover + scrim + `describeCountdown` chip +
ringed identity-color avatar stack), every other trip a compact row, create moved to a 56px FAB,
and Calendar/Map/Friends from launcher circles into a fixed bottom nav. One centered column
(`max-w-2xl`) at every width — the multi-column grid is gone. Five things worth not
rediscovering:

- **The hero/rows ordering lives in dashboard computeds, never the service.** The handoff
  claimed "the same ordering the dashboard uses today"; it was not — the service sorts plain
  ascending and calendar/map consume that, so `heroExperience`/`restExperiences` re-order a
  copy (upcoming soonest-first, then past most-recent-first). Search filters the hero exactly
  like the rows: both derive from the filtered list.
- **Every new accent surface is a literal repainted class** (`bg-indigo-600`,
  `text-indigo-600 dark:text-indigo-400`), so trippy/light/dark all worked with zero theme-layer
  changes — verified live in all three. The Friends badge stays `bg-rose-600` (semantic red),
  and the hero's avatar stack rings `ring-black/50` because it sits on photos, where the usual
  white ring vanishes.
- **`ExperienceCoverComponent` gained `showName`** (default true, other call sites untouched):
  the hero prints the name over its own scrim, and the gradient fallback's centred label
  rendered it twice. Found only in the live walk — invisible to every spec, because each half
  was individually correct.
- **`env(safe-area-inset-bottom)` reads 0 until the viewport meta carries `viewport-fit=cover`**
  — added to `src/index.html` for the bottom nav's padding; first safe-area usage in the app.
- **A seventh guard read prose**: `form-contract.test.mjs` counted a template comment
  *mentioning* `<form>` as a form. It strips HTML comments now (newline-preserving, so reported
  line numbers stay true), with a guard-the-guard test.

`dashboard-header-fit.spec.ts` was rewritten, not patched — its breakpoint probe dereferenced
the deleted header button (`getComputedStyle(null)` throws), and the 6a layout has no
breakpoints left to probe, so the harness tell is now fixed positioning: the nav must span the
390px iframe exactly, which no narrowed element can fake. Three new spec files pin the hero
pick (in-progress beats future; all-past falls back to most recent with no chip), row ordering,
the carousel's indicator/dots/clamp via programmatic scroll, and the bottom nav — whose `<a>`
items the button-only tap-target spec cannot see, so the 44px floor is asserted there.
Mutation-verified in one run: three breaks, exactly the five predicted specs red.

**1039 specs / 175 script tests**, lint, both typechecks, build **592.22 kB raw / 148.76 kB
transfer** (under the 600 kB warning), `verify:deploy` — green by exit code. Verified live on
dev: FAB → create → the new trip as hero with "In 3 days", search filtering the hero and the
no-match state, both theme flips, and the two-step delete cleaning up the probe trip. **Not
live-verified: the carousel itself** — staging invites needed a direct database write this
session could not make, so its mechanics rest on the specs. No migration, no deploy-ordering
constraint; the client is not deployed.

**The experience screen is design 1d (2026-08-20), and it deleted more than it added.** The
second Claude-web handoff (`design/timeline/design_handoff_experience_1d/`, committed beside the
code): the tall collapsing hero became a fixed 120px banner (back, pencil, Invite, title,
avatar stack → members sheet), the member row and the top pill strip are gone, every tab now
navigates through a **bottom tab bar** (Chat, Timeline, Itinerary, Expenses, More — a sheet
holding Ideas and Shopping, still real routes), the timeline grid gained day-count headers, a
featured 2×2 first tile (days of ≥3), a six-tile cap with a "+N" expand-in-place button, and
upload moved to a camera FAB. The ~400-line collapse-on-scroll apparatus and the tab-scrub
machinery went with their spec files (`experience-header-collapse.spec.ts`,
`tab-scrub.spec.ts`), replaced by `experience-banner.spec.ts`, `experience-bottom-bar.spec.ts`
and `tabs/timeline-grid.spec.ts` — which also give the grid its first DOM coverage, and carry
the invariants worth keeping: the plain-tap-navigates contract, the 44px floor for this
screen's `<a>` items, and the F-093-class rule that the roster stays reachable (the banner
stack must call `openMembers`, which no other spec could see fail). Six things worth not
rediscovering:

- **The bar is an in-flow `shrink-0` flex child of the `h-screen` column, NOT `position:
  fixed`** — chat's bottom-anchored composer sits above it by construction. The camera FAB is
  the only fixed element and is rendered by the TIMELINE TAB, because
  `promised-capabilities.test.mjs` hard-codes that the `accept=` file input lives in
  `timeline-tab.component.html` — hoisting the FAB into the shell fails that guard by design.
- **Zero store-surface changes, deliberately**: `moreOpen` lives on the shell component,
  `expandedDays` on the tab component (expansion resets on tab switch — accepted). Seven shell
  suites hand-stub `TimelinePhotoStore` as `{ refresh }`, so the shell must never read anything
  new off it; the bar reads only `ExpensesStore.myBalanceCents()` (the signed emerald/rose dot
  moved over intact, aria-labels and all). `store-stubs.ts` untouched.
- **Every `<img>` site needs its own `(error)` repair binding** — the TTL guard is satisfied by
  ONE match per template, so a new tile variant missing it ships thumbnails that silently break
  at the one-hour TTL. `timeline-grid.spec.ts` dispatches `error` on every rendered img and
  counts the repair calls; the featured and "+N" tiles are the sites that would have slipped.
- **No video duration badge, and the cost of one is a schema change**: `media` has no duration
  column; `extractVideoPoster` computes `durationSeconds` at upload and `uploadOneVideo`
  discards it. The play glyph stays.
- **"+N" counts beyond the six shown** — the sixth photo is visible, dimmed under the overlay,
  and NOT counted (8 photos → "+2"). One helper (`timelineDayView`) owns the window, the ≥3
  featured threshold and the count wording; its spec is where to argue.
- **F-264's inert-on-fade invariant retired with the fade itself** — a fixed banner never hides
  chrome, so nothing is left to keep out of the tab order. Stated so it disappears
  deliberately, not silently. `moreActive` reads the URL's last segment, seeded at construction
  (deferred URL-update makes that safe) and refreshed by the existing NavigationEnd
  subscription, which also closes the sheet and resets scroll.

**1046 specs** (two seeds), **175 script tests** (the More sheet is the 15th `appModal`, built
to `modal-dismiss.test.mjs`'s exact backdrop/relative/dismiss contract), lint, both typechecks,
build **591.33 kB raw / 148.67 kB transfer** — smaller than before the redesign; the deletions
outweighed the bar — and `verify:deploy`, green by exit code. Mutation-verified in one run: four
breaks (featured threshold, overflow arithmetic, `moreActive` dropping shopping, dot sign),
exactly the six predicted specs red. Live on dev: banner, bar navigation across all tabs, More
sheet (open → Ideas → auto-close → active state), chat composer above the bar, **a real FAB
upload end-to-end** (canvas-made PNG through the real store — "Today · 1 photo" appeared, thumb
rendered, then deleted through the photo detail's two-step confirm), trippy and dark themes.
Client-only; not deployed. Not live-verified: the "+N" overflow tile (no dev day holds seven
photos) — it rests on the specs and the mutation run.
**The photo detail screen is an immersive viewer (design 1i, 2026-08-20), and swiping between
photos is a route change, not a second source of truth.** The third Claude-web handoff
(`design/timeline/photo viewer/`, committed beside the code) replaced the stacked page with a
full-bleed viewer: media edge to edge on black, all chrome floating in glass, a tap toggling it,
horizontal swipe paging between photos, the action buttons moved into an overflow menu, and
comments in a peeking sheet with two detents. Eight things worth not rediscovering:

- **The old `loadAdjacentPhotoIds` already fetched the entire ordered id list and threw away the
  index and the length**, keeping two neighbour ids. Widening its select by four narrow columns
  bought the position counter, the pager's slides, the block filter and the neighbour preload for
  **zero extra round trips**. It also fixed two latent defects: the sequence was **not
  block-filtered** (so Next could walk into a blocked uploader's photo and land on the privacy
  dead end) and had **no `.limit()`**, silently subject to PostgREST's 1000-row cap. The cap is
  now explicit and the counter says `1000+` rather than claiming a total it never measured.
- **The route is the single source of truth; the gesture is an input to it.** `activeIndex`
  derives from `photoId()`, which only the paramMap subscription writes. A parallel index signal
  owned by the scroll handler was rejected: it diverges the moment a resolver is slow, a browser
  Back arrives, or a block reshapes the sequence, and then "which photo am I looking at" has two
  answers.
- **`PAGER_SNAP_TOLERANCE_PX = 2` is the smallest and most important number here.** `Math.round`
  alone flips at the halfway point *mid-drag*, so a naive port of the dashboard carousel's handler
  fires a navigation and four requests while the finger is still moving. Gating on "parked on a
  snap point" fires exactly once, on settle — no timer, no debounce, no `scrollend` (Safari 18+).
- **The active slide renders a still whenever `photo()` has not caught up.** `showsStill` covers
  `activeIndex ± 1` *inclusive*, so between the route changing and `loadPhoto()` resolving the
  incoming slide shows the full-resolution still it was already displaying as a neighbour —
  byte-identical URL (F-165), so the swap is invisible. Narrowing that to `=== 1` blanks the
  screen for one round trip, which is exactly what the mutation run caught: the first four-way
  mutation pass turned six specs red and **left this one green**, so a spec was added that
  renders a single frame mid-navigation.
- **Two per-photo budgets replaced two per-visit booleans.** `repairAttempted` is a `Set<string>`
  and `unplayableVideoIds` a set: with three slides mounted, one shared budget lets the first
  slide to error spend every other slide's repair, and carries a video's "can't play" verdict to
  the next video the user swipes to.
- **`replaceUrl: true` on every in-sequence move** (swipes, arrows, both chevrons). Twenty swipes
  must not mean twenty presses of Back to leave a gallery; Back still means "leave the viewer".
  Verified live: `history.length` unchanged across navigations.
- **Three guards hardcode `photo-detail.component.html`**, which is why nothing was extracted into
  a sub-component: `signed-url-ttl` wants `(error)="…repair…"` in that exact file (so the handler
  must keep a name starting `repair`), `form-contract` registers that exact path **three times**
  (the file must keep exactly 3 `<form>` tags — fewer trips `overRegistered`, more trips the
  unregistered check), and a new `.store.ts` would drag four bare `"Try again."` strings into
  `write-error-policy`'s scope mid-refactor. The overflow menu and the reaction picker are the
  16th and 17th `appModal`; **the sheet deliberately is not one** — `ModalDirective` hard-sets
  `role="dialog" aria-modal="true"`, which on a permanently visible peek sheet would tell a screen
  reader the rest of the page is inert.
- **The reactions row reverses F-141 deliberately** — chips only for emoji someone used, plus a
  "+" opening all six. Six permanent chips floating over a photo is clutter; the spec says so, so
  a future restoration has to argue with it. And `coverError` had been set since F-086 and
  **rendered nowhere** — the one failure on this screen its author could not see. It renders now.

The 36px-glass-in-a-44px-hit-box pattern (`h-11 w-11 -m-1` wrapping an `h-9 w-9` disc) satisfies
the handoff's circles and F-227's floor at once, on all four circular controls. Five new spec
files plus `src/testing/photo-detail-harness.ts` close gaps that were at **zero coverage**: the
blocked-uploader dead end (a privacy boundary), Download, keyboard navigation, per-slide repair
(the static guard passes on one match, so only a behavioural test stops a neighbour rotting), and
focus-on-Cancel for the delete confirm.

**1098 specs / 175 script tests** measured on the merge of this work with design 1d above, lint,
both typechecks, `verify:deploy` green. Build **595.50 kB raw / 149.17 kB transfer**, against
1d's 591.33 — and the increase is **stylesheet, not JavaScript**: `photo-detail-component`
remains a 51 kB lazy chunk, while the viewer's new utilities land in Tailwind's single global
CSS, which ships eagerly no matter which component asked for them. Measured directly against the
pre-1d base, that comparison was +3.71 kB total with +3.66 kB of it in `styles.css`. Nothing
escaped the eager JS graph, but the 600 kB warning now has **~4.5 kB of headroom** — worth
knowing before the next screen, since a per-chunk budget does not exist and only this number
moves. Live-walked on dev: keyboard paging with the counter
tracking and history not growing, the overflow menu, the picker with a real reaction round-tripped
and removed, the sheet through both detents, and the chrome toggle. **Not walked**: the swipe
gesture itself (a synthetic touch cannot drive native scroll-snap), Download, and Delete.

**Zelle is a payment option now (2026-08-20), and it is the one with no link — dev is one
migration ahead of production.** `20260820201704_add_zelle_handle` adds `profiles.zelle_handle`,
recreates `payment_handles_for` around the wider row, and extends `delete_my_account`'s scrub.
Five things worth not rediscovering:

- **`zelle://` cannot carry a recipient or an amount.** The directory payload that could is minted
  server-side by Early Warning Services against a bank enrollment, and the scheme fails silently on
  desktop and on phones without the app. So Zelle deliberately does **not** join the
  `PaymentProvider` union — that type means "a provider we can build a payment URL for", and it
  drives `PROVIDER_LABELS`, `PASTED_PREFIXES`, `HANDLE_RULES` and an exhaustive `profileUrl` switch
  that Zelle has no truthful entry for. `PaymentHandles` gains the field instead, because "what did
  they publish" is a different question from "what can we deep-link". `paymentLinks()` and
  `PaymentLink.url` are untouched, which is what keeps `payment-link-contract.test.mjs` green by
  construction rather than by exemption.
- **The contact is personal information, unlike the three handles beside it.** Zelle pays an email
  address or a US mobile number, so printing it into the settle-up list would publish a phone number
  to everyone who opens the expenses tab. It renders **only behind a tap**, and the profile field
  warns at entry. That is the whole design, and it is invisible to every other spec in the suite —
  so `expenses-zelle-contact.spec.ts` asserts the contact is absent from `host.textContent` before
  the tap and after the panel closes. Mutation-verified: leaking it as a sibling of the chip turns
  exactly those two assertions red and nothing else.
- **The validator rejects only what is provably wrong.** An email shape, or 10 digits (11 with a
  leading 1) after stripping spaces, dashes, parens, dots and `+`. A validator stricter than the
  provider blocks a real person from being paid, which is worse than storing something odd.
- **`myHandlesMissing` enumerates nothing** — it is `Object.values(mine).every((h) => !h)`. A fifth
  option would otherwise have to remember to appear there, and forgetting leaves the nudge nagging
  someone who can already be paid. No spec would catch it: every expenses spec stubs that signal
  rather than the store, which a mutation run demonstrated before the rewrite.
- **The copy button is guarded where the invite-link copy it was modelled on is not.**
  `writeText` rejects in an insecure context or on a refused permission, and an unhandled rejection
  leaves the button silently reading "Copy". Confirmed live: automation cannot focus the tab, the
  write was refused, and the panel surfaced *"Couldn't copy it — select the contact above and copy
  it by hand."* rather than doing nothing.

Legal copy moved with it: the privacy policy's "usernames for Venmo, Cash App, or PayPal" became
false the moment an email or phone could be stored, and both it and the terms now say what a Zelle
contact is and who can see it.

Full gate green by exit code: lint, both typechecks, **1116 specs** (twice, different random
orders), **179 script tests**, build **595.53 kB raw / 149.22 kB transfer**, `verify:deploy`,
`db:check-sync`. Live-walked on dev end to end: the profile field refused `nickvaline`, accepted
both `+1 (555) 867-5309` and an address, and round-tripped through `payment_handles_for`; as the
payer the chip rendered with the contact **absent from the page**, the panel named the payee and
the amount, and Escape closed it and took the contact with it. **Not walked**: the clipboard
success path, for the reason above.

One process note. A `git checkout --` reverting a mutation **discarded the uncommitted template
half** of this feature, and the suite then failed in a way that read exactly like a product bug —
the accessor returned the contact while the DOM rendered the "no payment handles" fallback. Three
wrong theories (a stale Angular cache, a store-identity mismatch, a circular import) were tried
before reading the file on disk. **Mutate from a committed tree, or the revert is a deletion.**

**The migration must reach production before the client deploys** (F-146's ordering): the client
reads `zelle_handle` off `payment_handles_for`, and a client deployed first would call an RPC whose
row shape lacks the column.

**The itinerary tab is agenda + calendar (2026-08-20), and the member-filter dots are gone.**
`itinerary-tab.component.ts`/`.html` were rewritten in place (no split into child components,
matching the `photo-detail.component.ts` precedent — three guards elsewhere already hardcode exact
tab file paths, so splitting would mean updating them for no README-mandated benefit). A small
segmented toggle switches between a default **agenda list** (day chips, time-rail event cards with
inline RSVP) and a **calendar grid** (3-day-visible, hour-rail, chevron-paged), persisted per
experience the same versioned-localStorage way the member-filter dots it replaces used to be.
Adding an event moved from a per-day inline "+" to a single FAB, matching the camera FAB's real
fixed-position classes from the 1d timeline redesign verbatim rather than the mocks' own — both
mocks fake the FAB's position with a `position:relative` wrapper around a bottom nav that has no
equivalent in the real shell, which is genuinely in-flow. Client-only; no migration.

Five things worth not rediscovering:

- **The calendar's one-shot initial positioning is the one place a naive `effect()` would have
  been wrong.** Scrolling to "today's day, or the trip's first day" and to the earliest event in
  view only makes sense once, on entry — a plain `effect()` reading `itineraryDays()` directly
  would re-run on every background refresh (F-113's re-read-per-nav pattern) and silently snap a
  user's scroll position back after they had already paged or scrolled. Fixed with
  `afterRenderEffect` (first use in this codebase), a `hasPositionedCalendar` flag as the actual
  guard rather than the signals it reads, and `untracked()` around the reads that only compute the
  position. `itinerary-calendar-paging.spec.ts` pins this by mutation: the first version of the
  test itself was wrong — it asserted immediately after a background `itineraryDays()` re-emit
  without awaiting the effect's post-render flush, so it passed even with the guard deleted
  entirely. Awaiting `fixture.whenStable()` after the write was what made the mutation run
  actually catch the regression.
- **Nested `<button>`s aren't valid HTML, and an agenda card needs two independent tap targets.**
  The card as a whole can't be one big button, because Accept/Decline (or nothing, for a public
  event the user isn't part of) has to sit inside it too. The open-the-item-modal button wraps only
  the title and meta line — the RSVP row is a sibling, not a child — which is also exactly what the
  handoff's own wording says ("tapping a card, outside its buttons, opens...").
- **A public event the user isn't part of at all is a real fourth case the handoff doesn't name.**
  It named three third-row states (attending, invited, private); a member who is neither invited
  nor the owner still sees that event's block in today's grid and still needs Join reachable. The
  agenda card renders no third row for it rather than inventing a state — title and meta only, tap
  still opens the unchanged item-detail modal where Join lives.
- **`formatDateRange` already existed and did exactly what the calendar's week-range label
  needed** — same-month collapsing, single-date handling — caught only by testing live against a
  real one-day trip, where a first draft's own duplicate helper printed "Aug 1 – 1" instead of
  "Aug 1". Deleted the duplicate and the header now calls the existing, already-covered function
  instead of carrying a second copy of the same date logic.
- **`ROW_HEIGHT` changed from 48 to 56 for the calendar, and agenda doesn't use it at all** — the
  mock's explicit row height, with zero shared-value conflict since agenda flows as a plain list
  rather than absolutely-positioned blocks. The hour rail also narrowed to 36px with a new compact
  `calendarHourLabel()` ("8A", "12P"), replacing the wider `hourLabel()` ("8 AM") that nothing else
  used.

`itinerary-add-form.spec.ts` needed no changes — its `ExperienceContext` stub has no `days()`
method, which is what confirmed the day list should come from `itinerary.itineraryDays()` rather
than `context.days()`, and the FAB carries the same `aria-label="Add event"` the old per-day button
did. Four new spec files (`itinerary-view-toggle`, `itinerary-agenda-day-chips`,
`itinerary-agenda-card-states`, `itinerary-calendar-paging`) drive real scroll and layout — this
repo runs Karma against real ChromeHeadless, so `scrollIntoView`, `scrollBy` and scroll-position
math are genuinely exercised, not stubbed around, the same way `dashboard-invite-carousel.spec.ts`
already does for its own carousel.

**1111 specs** at the time this branch was written, against a `main` that did not yet have Zelle.
Merging onto `main` after Zelle landed (#83) brings the total to **1138 specs** — re-measured
here rather than left stale, twice in different random orders — **179 script tests**, lint, both
typechecks, build **597.85 kB raw / 149.76 kB transfer**, `verify:deploy`, `db:check-sync` — green
by exit code. Live-walked on dev against the seeded six-day Kyoto trip: agenda's default day,
chip selection, the calendar's
6-column grid with real chevron paging across the full window (Aug 8–10 → Aug 11–13, both
directions), the FAB pre-filling the leading visible day in calendar view and the selected day in
agenda view, the unchanged item-detail modal (edit/delete/who's-going/invite-picker) opening
correctly through the new agenda card, the trippy theme repainting the toggle's active segment
correctly (no hardcoded gradient), and toggle persistence surviving a real page reload.


**The profile screen is grouped, autosaved, and has real names now (2026-08-20), and it is
client-only.** A design handoff (`design/profile/README.md`) proposed three connected parts —
grouped identity card + payment handles (10b), a name-editor sheet (10a), a live-preview theme
picker (8b) — on a premise that turned out to be stale: it said first/last name needed a schema
change. They already existed (`20260809223233_real_names_replace_username`, this repo's own
history), already flowed through `own_profile_names()`, and were already two plain fields in the
old flat form. The whole task was UI/UX only. It also claimed the app has "profanity/URL
rejection rules" for names — no such validator exists anywhere in this codebase; the real one is
`nonBlankValidator` + `maxLength`, reused three times, not invented.

Six things worth not rediscovering:

- **`ProfileUpdate.display_name` is optional now, not required** — the one-line type change that
  made every autosave call in this redesign trivial. `updateProfile()` was already a genuine
  partial `.update()`; only the TypeScript interface pretended otherwise, and it had exactly one
  call site. A payment-handle row's save is `updateProfile({ venmo_handle: value })`, full stop —
  no need to re-read and resend the current display name just to satisfy a type that no longer
  requires it.
- **`first_name` is required, `last_name` is not — matching the database, not the mock.** The
  migration's own comment explains why: a pre-migration single-token name had no surname to give,
  so only `first_name` carries a not-blank check. The OLD flat form over-enforced both as
  required; the new sheet narrows `lastName` back to just `maxLength(50)`, which is a narrowing to
  what the column actually allows, not new laxity.
- **The auto-suggest effect has a bug class the first draft of its own tests didn't catch either.**
  `firstNameLive`/`lastNameLive` are `toSignal(control.valueChanges)` — invisible to
  `{emitEvent:false}` writes by design, which is what keeps the sheet's own seed from being
  mistaken for typing. But using those signals' *values* (not just their emissions) to compute the
  suggestion was wrong: reopening the sheet reseeds both fields via `{emitEvent:false}`, and if the
  user then types into only ONE of them, the other's `toSignal` had never seen a real emission and
  was still empty — "Ada" instead of "Ada Name". Fixed by reading `.value` directly for the
  computation and using the `toSignal`s only to decide *when* to recompute. A reopen-then-type-one-
  field spec is what surfaced it — the first version of that spec was itself wrong in a way that
  hid the bug (see below).
- **A "recomputes fresh on reopen" spec needs the display name to actually match its own
  suggestion at open, or the test is asserting something the component was never designed to do.**
  The first draft opened with a profile display name that didn't equal `suggestion(first, last)`,
  which makes the sheet correctly start dirty — then asserted the auto-suggest fires anyway. Fixed
  by seeding a scenario where display name and suggestion agree, so "still following" is the
  state under test rather than an artifact of mismatched fixture data.
- **Two ordering bugs in the specs themselves, both the same shape**: `updateProfile.and
  .rejectWith(...)` and a `namesResolve` reassignment were both set *before* calling `setup()`,
  which recreated the spy/closure they were arming — silently discarding the override. `setup()`
  now takes the names (and a display-name override) as parameters instead of closing over a
  mutable outer variable, which is what made the second instance of this bug visible instead of
  just quietly asserting the default case twice.
- **The Trippy theme swatch reuses `styles.css`'s own precedent, not a new mechanism.** Every real
  `html.trippy` repaint rule is anchored to the root element, so a preview swatch that isn't
  `<html>` can't pick them up — but `.trippy-gradient-text` already existed for exactly this
  ("previews itself, in any theme"), unscoped on purpose. Two sibling classes
  (`.trippy-preview-page`, `.trippy-preview-chip`) reuse its real 5-stop gradients (not the design
  mock's abbreviated 3-stop version) and the existing `trippy-drift` keyframe by name. Verified
  live: the chip renders its real gradient correctly while the *active* theme is Dark.

Payment handle rows moved from three-then-four always-editable inputs to Set/Not-set cards with
one row open at a time (`editingHandle`, same single-active-state shape as itinerary's
`editingItemId`), autosaving on blur, closing only on a truthy save — a rejected or invalid save
leaves the row open with the typed value and its error, never silently discards. `handleDraft` is
one reusable control, not four named ones, with its validator swapped per provider on open
(`handleValidator`/`zelleValidator`) rather than kept static — Zelle's rules are not the other
three's, and this keeps `handleProblem`/`zelleContactProblem` genuinely wired as Angular
validators instead of manually re-invoked (which is what an unused-import lint error caught in the
first draft).

Kept in one file, matching this session's own itinerary precedent — but with a sharper reason this
time: `report-sheet.component.ts` is its own file because *five* different parents open it; the
experience shell's inline members-sheet and shopping's inline quantity-edit sheet stay inline
because each has exactly one caller. The name sheet and theme sheet each have exactly one caller
here too. `form-contract.test.mjs`'s registered form count for this file stays at two — the old
single profile form is *replaced* by the name sheet's own form, not added alongside it, so the
first entry was renamed rather than a third one appended.

`profile-form-sync.spec.ts` and `profile-form-rejection.spec.ts` narrowed to what they still
own — avatar upload and identity-header late-arrival, and the password form's refusal contracts —
with the old flat-form contracts moving to three new per-surface files
(`profile-name-sheet.spec.ts`, `profile-handle-rows.spec.ts`, `profile-theme-sheet.spec.ts`) that
restate them scoped to whichever surface now actually owns the data: a rejected save on one
row/field must never touch another, which is a *stronger* guarantee in the new per-field-scoped
design than "the one shared submit didn't lose anything" ever was. One correctness gap found while
narrowing, not by a spec first: the name sheet had no guard against saving before
`own_profile_names()` resolves — unlike the old form's `namesLoaded()`-gated single submit, nothing
stopped the sheet from being opened and saved before names arrived, which would have sent blank
`first_name`/`last_name` over real ones. `saveNameSheet()` now re-checks `namesLoaded()` itself,
the same re-checked-in-the-method shape `deleteAccount()` already uses.

Mutation-verified both `{emitEvent:false}` writes that make the dirty-flag mechanism work (the
sheet's open-time seed and the auto-suggest effect) — dropping either turns exactly the tests
that assert "still following through the seed/suggestion" red, nothing else.

**1143 specs** at the time this branch was written, against a `zelle-payment-option` that did not
yet have the itinerary redesign. Merging onto `main` after both #83 and #84 landed brings the
total to **1156 specs** — re-measured, twice in different random orders. Full gate green by exit
code: lint, both typechecks, **179 script tests**, build **600.40 kB raw / 150.05 kB transfer**
(crossed the 600 kB warning by 401 bytes — a build-time warning, not a failure; worth a look on
the next screen but not blocking this merge), `verify:deploy`, `db:check-sync`.
Live-walked on dev: the identity header opening the real name sheet with real seeded data (first
"Nick", last "Valine", display "Nick" — already dirty since it didn't match the suggestion, so the
chip correctly showed), the chip filling and saving, a Cash App row autosaving on blur and
collapsing correctly, and the theme sheet applying Dark immediately (sheet staying open, the
Trippy swatch still showing its real gradient) before flipping back to Trippy. Branches off
`zelle-payment-option`, since that PR's fourth payment provider needed to already exist here
rather than going stale the moment it merges.

**The chat tab is design 11a/11b (2026-08-20): event cards, reactions, a real composer menu,
and a keyboard-docking bottom nav — and dev is one migration ahead of production.** The third
Claude-web handoff for this tab (`design/chat/README.md` + two mocks) asked for more than a
reskin: chat had zero reaction support, zero attachment actions, and no keyboard-aware layout at
all, confirmed by reading the code before building rather than assumed from the mock. All three
got built in full, per the owner's own choice at each decision point rather than deferred.
`20260821014633_add_chat_message_reactions.sql` adds `chat_message_reactions` — id, message_id,
user_id, emoji, a `unique(message_id, user_id, emoji)`, the same six-emoji check constraint
`reactions` already carries — with three RLS policies mirroring `reactions`' own (membership
redirected through `chat_messages.experience_id`) and, critically, an `alter publication
supabase_realtime add table` entry in the same migration: F-286's rule is that one binding on an
unpublished table silences the *entire* channel it joins, and reactions bind onto chat's existing
single channel.

Seven things worth not rediscovering:

- **"Share an event" needed zero schema change.** `chat_messages.itinerary_item_id` carries no FK
  and its INSERT policy places no constraint on the column, and the sync/tombstone triggers were
  already written expecting a member's own message to link an item —
  `sync_chat_with_itinerary_item()`'s own comment says so. The card's rendering key just widened
  from `authorId === null` (system-generated only) to `itineraryItemId !== null` (system or
  member-shared alike), and the card reads the title/time/actor line from the **resolved
  `ItineraryItem`**, never from `message.text` — the placeholder body a share writes is never
  displayed. Two new modal-free `ItineraryStore` methods carry this:
  `resolveItemForCard`/`joinItemById`, both built from the store's existing private
  `fetchItineraryItem()` and `findConflicts()`/`addAttendee()` so a card's Join button routes a
  conflict through the shell's *existing* `pendingConflict` dialog with no new UI.
- **The widened key broke something the mock never showed a picture of, and the live walk is what
  caught it.** A card ignores `message.text` by design — so once `delete_chat_message` tombstones a
  member's own share (`text` → null), the card kept rendering exactly as before: title, meta, a
  live Join button, forever. The confirm dialog's "everyone will see 'Message deleted'" was a lie.
  Two fixes, both mutation-verified and live-verified: the card branch first checks
  `message.text === null && message.itineraryItemId` and renders a dashed-border tombstone instead
  (system cards never reach it — `delete_chat_message` refuses a null-author row, so `text` can
  only go null on a share); and the card itself gained the same outside-bubble delete button the
  per-person bubbles already had, gated by the same `canDelete()` — which a system card never
  passes, since `!message.authorId` refuses it before the role check.
- **Reactions follow chat's own no-optimism convention, not the photo viewer's.** `toggleReaction`
  writes the insert/delete and stops; the badge updates only when the realtime INSERT/DELETE comes
  back over the channel, the same one-code-path reasoning `sendMessage()` already uses. Live
  cross-account proof: a raw REST insert as `dev1` (bypassing the UI entirely) put a 👍 badge on
  Nick's already-open tab with no reload, and the matching DELETE removed it the same way — both
  realtime bindings confirmed working, not just the fetch-then-render path.
- **The composer's "+" menu collapses to one photo action, matching Timeline's own precedent.**
  `TimelineTabComponent`'s existing upload input carries no `capture` attribute — the native picker
  already offers library-or-camera through one input — so "Add photos" reuses
  `TimelinePhotoStore.uploadPhotos()` verbatim (same store, same shell-level provider, zero new
  wiring) rather than the mock's three-way split. The chat announcement
  (`📷 Shared N photo(s)`) is posted only when `!photos.photoError()` after the upload resolves —
  a partial or failed batch says nothing happened, because claiming a share that didn't fully land
  is worse than staying silent.
- **`composerFocused` lives on `ExperienceChatStore`, not a new service**, because that store is
  already provided at the shell level for the realtime channel's sake — so the tab (which sets it
  on focus/blur) and the shell (which reads it to gate the bottom nav) share one instance for free.
  The nav is gated with `@if`, not a CSS class: an in-flow `shrink-0` flex child has to stop
  occupying layout space for the composer to actually dock down, not merely go invisible in place.
  A `visualViewport` resize listener — the first anywhere in this app — measures the real keyboard
  inset and pushes the composer up by exactly that gap, `DestroyRef`-scoped so navigating to
  another tab doesn't strand the nav hidden.
- **Eight specs broke on a store gaining a signal nothing new — F-285's exact shape, one release
  later.** `ExperienceChatStore` had no factory in `store-stubs.ts`; eight `ExperienceDetailComponent`
  suites hand-wrote `{ refresh: jasmine.createSpy('refresh') }` for it (a method it doesn't even
  have, copied from a sibling store's stub) and four `ChatTabComponent` suites hand-rolled a
  partial store inline. All twelve broke the moment the shell template started reading
  `composerFocused()`. `experienceChatStoreStub()` is the store's ninth factory now; the four
  direct-mount suites also gained `TimelinePhotoStore`/`ItineraryStore` stubs they'd never needed
  before, since the composer's new menu reads both.
- **A stub's channel matcher keyed on event type alone, and a second binding of the same type broke
  it silently.** `chat-message-order.spec.ts` and `user-blocking.spec.ts` both hand-roll a
  `channel.on()` stub that captured the chat_messages INSERT handler by `filter.event === 'INSERT'`
  — correct while only one INSERT binding existed. The new reactions INSERT binding, registered
  after it on the same channel, silently overwrote the captured reference in both suites. Fixed by
  matching on `filter.table` too, the same fix in both files.

Mutation-verified: the widened event-card key (a member-authored share rendering as a bubble
instead of a card turns exactly the one intended spec red) and the `composerFocused`-gates-the-nav
wiring (an unconditional `@if (true)` turns exactly the two nav-visibility specs red), each run,
confirmed, and reverted before the real fix landed.

Full gate green by exit code: lint, both typechecks, **1179 specs** (twice, different random
orders — up from 1156), **179 script tests**, build **600.99 kB raw / 150.09 kB transfer** (990
bytes over the 600 kB warning — a build-time warning, not a failure), `verify:deploy`,
`db:check-sync`. Live-walked on dev end to end: a real reaction round-tripped through the picker
and the per-emoji chip, the attach menu's "Share an event" picker posting a real card that
resolved with a live "Going ✓", the keyboard-docking nav hiding on composer focus and restoring on
blur, and the two bugs above caught and fixed inside the same walk rather than shipped and found
later. **Not live-verified**: the photo-upload half of the composer menu (rests on
`TimelinePhotoStore.uploadPhotos()`'s own prior live verification plus this feature's spec
coverage of the glue) and the real on-screen-keyboard `visualViewport` shrink (no physical keyboard
to drive from this automation surface — same limitation prior mobile-only checks have hit).

**The migration reached production the same day** — backup first
(`trippy-production-20260821T025822Z.dump`, 426 kB, 816 TOC entries, 176 rows across 36 tables),
dry-run confirmed (banner + `dryRun: true`, exactly the one migration), pushed, then verified:
`db:check-parity` **69/69 both ways**, `db:check-live` **221 columns, 77 policies, 29 indexes** on
production matching dev exactly. The link was switched back to dev afterward. **The client is not
deployed**, so it trails the database rather than leading it (F-146's safe direction) — the
`chat_message_reactions` select and the `itinerary_item_id`-carrying insert both need the migration
in place before a build reading them ships.

**The dashboard's "Up next" section now holds every upcoming trip, not just the hero
(2026-08-20), and "All experiences" is "Past Experiences" — client-only.** Owner-requested: the
hero stays exactly as it was, but the small cards for every OTHER upcoming trip now render inside
the same "Up next" section rather than a catch-all list mixed with past ones. What used to be
`restExperiences` (upcoming-then-past, one list) split into `upcomingRestExperiences` (soonest
first, rendered under the hero) and `pastExperiences` (most-recent-first, under the renamed
heading) — both still reading the service's own strictly-ascending order, so calendar and map stay
untouched. Three things worth not rediscovering:

- **The small cards gained a third row, and it needed its own helper.** Title / location / dates
  were two lines before (location and dates sharing one, separated by a middot); the owner asked
  for three, with the location line dropping a trailing "United States" — most of this dashboard's
  trips are domestic, so spelling the country out on every row was noise a domestic-only group
  never needed. `locationForCard()` (`dashboard/experience.ts`) strips exactly a trailing `,
  United States` (or the bare string, for a location that's just a country with nothing else),
  never a mid-string match — matching how `location-search.service.ts` builds the string as
  trailing comma-joined parts, so an actual place named "United States" mid-string (an embassy, a
  shop) survives untouched. **Deliberately scoped to the small cards only** — the hero's own
  location line was not asked to change and still shows the full string; a spec pins that split so
  a future "let's just always use this" pass doesn't quietly widen it back onto the hero.
- **A DOM query that reads a whole section, not a card, is a trap once a section holds two card
  shapes.** `dashboard-hero.spec.ts`'s row-name helper used to be `a p:first-child`, which was safe
  when a card's `<p>` was the only kind in the section — one it stopped being here, since the hero
  itself has a `<p>` (its location/date line) that is *also* the first child of its own parent.
  Scoped to `a .flex-1 > p:first-child` instead, which only the small card's name paragraph
  matches. Caught immediately by the rewrite, not silently: three specs failed with 'Aug 14 – 17'
  (the hero's own dateRange) leaking into what should have been small-card titles.
- **Splitting one list into two changed what "no section" means**, and the existing spec suite had
  to be re-derived rather than patched: "falls back to the most recent trip when nothing is
  upcoming" used to assert one row list under "All experiences"; now it asserts an EMPTY upcoming
  list under "Up next" (nothing else is upcoming) and the other past trips under "Past
  Experiences" — two assertions standing in for the one there used to be, because the two are now
  independently possible to get wrong.

**1163 specs** (twice, different random orders), **179 script tests**, lint, both typechecks,
build **600.49 kB raw / 150.10 kB transfer**, `verify:deploy`, `db:check-sync` — green by exit
code. Live-walked on dev: a second upcoming trip (created live, "Second Upcoming Trip" in Joshua
Tree) rendered as a small card directly under the hero inside "Up next", its location line reading
"Joshua Tree, California" with "United States" dropped while the hero above it kept "Citrus
Heights, California, United States" in full, and "Past Experiences" held the three existing past
trips each showing their own three rows. The test trip was deleted afterward to leave dev as it
was found. No migration — client-only, no dev/production ordering constraint.

**The expenses tab is design 1f (2026-08-20): person-first settle-up — and it is client-only.**
The fourth Claude-web handoff (`design/expenses/README.md` + one mock): the balance card +
settle-up card + expense-card stack became a huge signed balance headline with a group
settle-progress bar, aggregated who-pays-whom cards with the payment actions inline, a compact
all-expenses list that expands per row, a History view for fully-settled expenses, and add-expense
on a FAB. Owner decisions at the three real forks, each taken by AskUserQuestion: aggregate per
counterparty, build the History toggle, drop the per-member net-balance list (third-party
positions now live only inside expanded expense details). Six things worth not rediscovering:

- **The handoff's "the same math that powers today's settle-up card" was a stale premise** —
  today's settle-up was deliberately share-by-share (the store's own comment: a payment that
  lines up with exactly one split is confirmable without arithmetic). Aggregation is NEW derived
  state: `settleUpPairs()` in `expense-math.ts` (pure, TestBed-free), grouped per counterparty
  and direction, **never netted across directions** — a netted card would claim an amount no set
  of splits adds up to. `splitIds` preserves the per-split granularity: the aggregated card's
  Mark paid walks them through `markSplitsPaid()` (sequential, stop-on-first-failure — parallel
  calls would race their re-reads; the card recomputes with the remainder, self-healing), and
  the per-split controls survive inside each expense's expanded detail. Also stale: "the cart
  for shopping-linked expenses" (no such link exists anywhere) and the post-Pay pending state
  (the flow can't know a Venmo payment happened; the README's own "otherwise omit" applied).
- **A mutation check found its own coverage hole before the code shipped.** Inverting
  `activeExpenses`' predicate turned ZERO specs red: the history component spec stubs the
  store's computeds, and the pure function is pinned only in math specs — so the two lines of
  glue per computed (row reshaping, filter direction) were covered by nothing.
  `expenses-store-derived.spec.ts` is the missing seam: the REAL store against a stubbed
  Supabase client, raw PostgREST-shaped rows in, derived signals asserted out. Watched go red
  under the still-applied mutation before the revert. *Run the mutation even when you are sure
  which specs cover it.*
- **The F-290/F-220 delete flow moved one tap deeper and survived verbatim** — the compact row
  is a button (`aria-expanded`) revealing the existing split detail, per-split Request/Mark
  paid, and the re-read-then-warn delete. The delete-warning suite now expands first;
  everything else it pins is unchanged. Same pattern for the payment-handover confirm and the
  Zelle reveal: the chips moved into pair cards, the flows (and the
  contact-never-in-DOM-until-tapped privacy rule) did not.
- **"Fully settled" excludes the payer's own share on both sides** — from the progress bar's
  denominator (payer shares are no-op debts; counting them means the bar can never fill) and
  from `isFullySettled` (a payer-only expense is vacuously settled and files straight into
  History). Net-zero-with-debts is NOT settled: the headline can read $0.00 while the sub-line
  says "You owe 1 person · 1 person owes you", and a spec pins that it never claims settled up
  in that state. The F-229/F-218/F-100 guard precedence (loading → failed → no-expenses →
  amount) carried over exactly.
- **The bottom bar's balance dot hides while the Expenses tab is active** (one line in the
  shell: `!expensesActive.isActive`), per the mock's "the dot reflects the balance state, not
  viewing". The mock's own tab header was skipped as duplicate shell chrome (the chat
  redesign's precedent); its two new elements — trip total, History pill — became a slim row
  at the top of the tab.
- **The handles-loading effect now reads `settlePairs()`** instead of iOwe/owedToMe — same
  counterparties, one list. Pay links and the Request link carry the SUMMED cents; the live
  walk confirmed the Venmo deep link at $11.00 across two expenses, note intact.

Mutation-verified in three runs: the aggregation key (group by split id → exactly the two
math specs red), the History filter direction (→ the new store-derived spec red, after it
existed to be red), and the dot condition (→ exactly the new bottom-bar spec red).

Full gate green by exit code: lint, both typechecks, **1182 specs** (twice, different random
orders — up from 1163), **179 script tests**, build **600.77 kB raw / 150.12 kB transfer** (775
bytes over the 600 kB warning — a build-time warning, not a failure), `verify:deploy`,
`db:check-sync`. Live-walked on dev end to end with two accounts (Nick in the browser, dev1 via
REST): four probe expenses in the seeded Kyoto trip produced "+$14.00" with both sub-line
directions and "0 of 4 shares settled"; the aggregated "You pay dev1 · 2 expenses · $11.00"
card's Venmo pill carried the summed amount; one Mark paid press on the aggregated
"dev1 owes you · $25.00" card settled BOTH splits (balance flipped to −$11.00, bar to 2 of 4,
both fully-settled expenses moved to History); the History view showed emerald-check rows with
dates; row expansion revealed the split detail and the F-290 amber warning ("dev1 already
settled $20.00 … erases the record") before each delete. All probe data (four expenses, dev1's
probe Venmo handle) was removed afterward; dev left as found. **Not live-verified**: the
dot-visible-from-another-tab half (probe data was already cleaned; it rests on the spec, which
drives a real router) and the FAB's add-expense submit (opened and cancelled live; the form
itself is unchanged and spec-covered). No migration — client-only, no ordering constraint.

**The shopping tab is design 5a/5b/4g (2026-08-20): calm lists, a smart add sheet, and a real
shop mode — client-only, no migration.** The fifth Claude-web handoff
(`design/shopping/README.md` + three mocks): per-row clutter (assign `<select>`, qty badge,
inline add form + suggestion strip per list, always-visible New-list form) became avatar-tap
assignment, quantity folded into the name, per-list progress bars, one "Add an item" row opening
a bottom sheet (suggestions + stepper + assignee chips + a live summarizing commit button), New
list on a FAB, and Shop mode with a progress ring and quantity-led aisle cards. Owner decisions
at the two real forks (AskUserQuestion): **Shop mode widened to exactly `canCheck()`'s set**
(assigned to me + unassigned items I added — the mock's "Anyone items" narrowed to the ones the
server would actually let this viewer check), and **add-sheet suggestion chips ADD immediately**
(house precedent kept over the mock's fill-the-field). Six things worth not rediscovering:

- **Assign-as-you-add is ONE insert, not add-then-assign.** The `shopping_items` INSERT policy
  has always validated `assigned_to` membership on insert — only the UPDATE path is
  column-pinned — so `addItem` gained an optional `assignedTo` and the assignment-notification
  trigger fires exactly once. The same schema-anticipated-it shape as chat's share-an-event.
- **Stale premises routed around:** "existing swipe/long-press item actions" (none exist —
  delete stays the adder-only ✕; quantity editing's entry moved onto the name·qty text, editor
  unchanged), "expense linking" (no such link anywhere in shopping), the mock's own tab header
  (duplicate shell chrome, the chat/expenses precedent), ghost autocomplete inside the input
  (the chips beneath deliver the same completions from the same source; a text overlay aligned
  with an input is a rendering hazard across four themes), and drag-down sheet dismissal (house
  sheets dismiss via ✕/backdrop/Esc — a cosmetic handle renders, no gesture code).
- **The "Added ✓" flash is cleared by the next keystroke, not a timer — and the reason is the
  test harness, stated in the code.** `whenStable()` waits out zone macrotasks, so a 1500ms
  flash timer would hold every sheet spec open for 1.5s AND clear the flash before the
  assertion. "Visible until you start the next item" is also the honest lifetime. Found by the
  spec failing, not foreseen.
- **A truncating span defeats a bounding-rect overflow check.** The phone-containment helper
  measures `getBoundingClientRect().right` of descendants; the name's quantity suffix lives
  INSIDE an `overflow:hidden` truncate span, so its rect legitimately extends past the clip and
  reads as overflow. The row spec measures controls only (input/select/button) — clipped-by-
  design text is not an escape.
- **The sheet's error placement follows the expenses tab's F-240 guard**: each sheet renders
  `actionError` beside its own form, and the top-of-tab copy hides while a sheet is open, so
  one refusal is never two simultaneous alerts.
- **The commit label is the mock's best idea and it is all computed**: "Add 12 eggs · you're
  buying" from four signals (`sheetDraft/sheetQty/sheetUnit/sheetAssignee`), with a bare count
  rendered as a plain number ("Add 12 eggs") rather than the row-badge convention ("12×") —
  a badge convention is not a sentence convention. Assignee survives across commits within one
  open (batches skew to one buyer); quantity clears per item.

Mutation-verified in three runs, each caught by exactly its predicted spec: the widened Shop
filter narrowed back (→ the new store spec), the commit label's quantity frozen (→ the live-
summary spec), and the picker assigning null instead of the tapped member (→ the picker spec).

Full gate green by exit code: lint, both typechecks, **1167 specs** (twice, different random
orders — shopping's suites went 58 → 67), **179 script tests** (form-contract's two registered
shopping forms moved into the sheets and stayed valid; the three new sheets follow
modal-dismiss's pairing), build **600.95 kB raw / 150.19 kB transfer** (the standing 600 kB
warning), `verify:deploy`, `db:check-sync`. Live-walked on dev end to end: FAB → name sheet →
"Walk Probe" arriving auto-expanded; the add sheet's field focused on open, stepper → unit
select appearing, "You" chip flipping the live label ("Add 2 egg · you're buying"), the
"+ eggs" chip adding with that quantity and assignee ("eggs · 2×" behind the sheet, Shop badge
(2)→(3), "Added ✓", assignee kept); avatar-tap → picker (roster + Anyone, current
check-marked) → Anyone; Shop mode's ring 0/3 → 1/3 on a whole-card check with the row sinking
dimmed+struck — **including the widened filter live: unassigned "2× eggs" (added by me) on my
aisle list**; the completed list's emerald "All done" header + full emerald bar; delete-list
confirm cleaning the probe up. Dev left as found. **Not live-verified**: the all-done Shop
celebration and the empty-shop state (would have required checking off another member's real
dev items — both rest on specs).

**The photo viewer pages VERTICALLY (2026-08-21), and the axis is now pinned by tests that can
see it.** Owner-requested, client-only. `snap-x` → `snap-y`, the track became a flex COLUMN, and
`onPagerScroll`/`syncPagerTo` moved from `scrollLeft`/`offsetLeft`/`clientWidth` to their vertical
counterparts. Everything the design-1i entry above describes still holds — the route is still the
single source of truth, `PAGER_SNAP_TOLERANCE_PX` still fires the handler exactly once on settle,
`replaceUrl` still keeps twenty swipes off the history stack. Five things worth not rediscovering:

- **`overscroll-y-contain` is load-bearing in a way its horizontal predecessor never was.** On the
  old axis, overscroll containment stopped a flick past the last photo becoming a browser
  back-navigation — a nuisance. On this one, an unconstrained pull past the FIRST photo chains to
  the document and Chrome on Android turns it into **pull-to-refresh**, reloading the app out from
  under someone looking at a picture. Nothing inherited a guard against that, so the axis spec
  asserts the class explicitly and a mutation run confirmed dropping it turns exactly that spec red.
- **The pager and the comment sheet now want the same gesture, and they are separated by WHERE it
  starts, not by direction.** The sheet is a z-30 SIBLING of the track, not a descendant, so a drag
  begun on its handle never reaches the pager's scroll container and vice versa. The
  `Math.abs(dy) <= Math.abs(dx)` dominance test in `onSheetPointerMove` survives but its stated
  reason did not — "a mostly-horizontal drag is someone reaching for the pager" is simply false
  now; what the check still earns is the threshold, so an idle wobble on a tap cannot toggle the
  detent. The expanded-sheet `overflow-y-hidden` lock got sharper too: without it, flicking up over
  the photo to get back to the thread would page the photo instead. Verified live — 8 wheel ticks
  over the photo with the sheet open moved nothing at all.
- **`preventDefault` on the arrow keys went from tidy to necessary.** The track IS a vertical
  scroll container, so Up/Down would scroll it natively *as well as* through the handler — one
  press, two slides. Horizontally there was no such native behaviour to suppress. Up/Down are the
  primary keys now; Left/Right are kept as aliases rather than retired, because removing a working
  path costs a user something and gains nothing.
- **The chevrons' original justification genuinely weakened, and they stayed anyway for a
  different reason.** They existed because "a desktop mouse with no trackpad and no horizontal
  scroll would have no way at all to change photos" — but a mouse wheel scrolls vertically, so that
  desktop is no longer stranded. They stay because they are the only *visible* affordance (a wheel
  is discoverable only by trying it) and because they are real `<a href>`s that work with JS off,
  which no gesture does. Restacked as one up/down column on the right edge: up is up, and the
  bottom of the screen is already spoken for by the caption block and the sheet's peek.
- **Every pre-existing spec in `photo-detail-pager.spec.ts` was axis-BLIND.** They navigate by
  keyboard, by chevron, or by driving the route — so the pager could have reverted to horizontal
  with all of them green. The new `describe('the axis')` block is the part that would go red: it
  asserts the container's classes, and it drives a REAL scroll against real layout (Karma runs
  ChromeHeadless) rather than simulating one. Its mid-flight case reads `scrollTop` through a
  defined getter rather than by assignment, because `snap-mandatory` re-snaps a programmatic scroll
  and the real property therefore cannot be made to hold a between-points value.

Mutation-verified in three runs, each caught by exactly its predicted spec: `scrollTop` read as
`scrollLeft`, `overscroll-y-contain` dropped, and `preventDefault` removed from the arrows.

Full gate green by exit code: lint, both typechecks, **1228 specs** (twice, different random
orders — photo-detail's suites went 74 → 79), **179 script tests** (the three guards that hardcode
`photo-detail.component.html` — signed-url-ttl's `(error)="…repair…"`, form-contract's exactly-3
`<form>` tags, write-error-policy — all unaffected), build **601.91 kB raw / 150.34 kB transfer**
(the standing 600 kB warning), `verify:deploy`, `db:check-sync`. Live-walked on dev against a
real three-photo trip: computed style read `flex-direction: column`, `scroll-snap-type: y
mandatory`, `overscroll-behavior-y: contain`, a vertical scroll range of 2430px and a **horizontal
range of 0** — the old axis is gone rather than overridden; real wheel scrolls paged both
directions with `scrollTop` landing on exact stride multiples and `history.length` never moving;
the chevrons rendered down-only on the first photo, up-only on the last, both in the middle.

**One live finding worth recording because it looks exactly like a bug and is not.** Keyboard
paging moved the route but left the track parked, for many seconds. The cause is the harness, not
the product: this automation surface renders the tab **occluded** — measured
`document.visibilityState === 'hidden'` with **0 animation frames in a full second** — and
`scrollTo({behavior:'smooth'})` is entirely rAF-driven, so it can never advance without frames.
`behavior:'auto'` on the same element worked instantly, and spying on the call proved the component
asks for exactly the right thing (`{top: 0, behavior:'smooth'}`, `left` never set). The wheel path,
which goes through the compositor rather than rAF, was correct throughout. This is the same
limitation the F-285 entry records for `onVisibilityChange`; the general lesson is that **anything
rAF-driven — smooth scrolling, CSS animation callbacks, `scrollIntoView({behavior:'smooth'})` —
cannot be verified from this browser automation surface**, and appears as a silent no-op rather
than an error.

**The timeline FAB asks camera-or-library before the picker opens (2026-08-21), and the answer
is a media query rather than a user-agent guess — client-only.** The FAB was a `<label>` around
one file input with no `capture`, on the reasoning that the OS picker already offers both. It
does — but only as the OS chooses to present it, and only after a tap that hints at neither.
Two hidden inputs now (a `multiple` library one, a `capture="environment"` camera one) with a
small `appModal` sheet between them, the 18th in the app. Five things worth not rediscovering:

- **The whole feature hangs on one platform fact: `capture` is ignored outright by desktop
  browsers.** So on a desktop "Take a photo" is not a degraded feature, it is a button that
  opens the file picker under a label promising a camera — F-106's shape. There is no capability
  query for `capture`, so `primaryPointerIsCoarse()` asks the closest honest question the
  platform *does* answer, which is F-274's rule (ask the device in front of you, never the user
  agent string). It is a proxy, and the failure directions are deliberately lopsided: a false
  negative costs the shortcut and leaves the library path, which still reaches the camera through
  the OS sheet; a false positive costs nothing, because `capture` is ignored and the user gets
  the picker — the very thing the other option does.
- **Read once at construction, deliberately.** A `computed()` would query the media engine on
  every change-detection pass for an answer that cannot move mid-session. The cost is that a spec
  must install its `matchMedia` spy **before** `TestBed.createComponent`, or it silently asserts
  the desktop path while claiming to test the phone — the spec helper's comment says so.
- **The camera input carries no `multiple`.** `capture` hands back exactly one recording, so
  offering it would promise a selection the camera cannot make.
- **Both inputs carry the bucket's full accept list, and that is load-bearing rather than
  symmetry.** `promised-capabilities.test.mjs` reads **every** `accept=` in
  `timeline-tab.component.html` and requires each to admit every video MIME the media bucket
  stores — so a camera input narrowed to `image/*` fails the guard by design. Same reason the FAB
  could not be hoisted into the shell during design 1d: that guard hard-codes this file path.
- **Both sheet actions close the sheet BEFORE clicking the input.** The click still counts as
  inside the user's gesture, which is what lets a file dialog open at all; closing afterwards
  would strand the sheet behind a modal OS picker with no way to reach it.

Mutation-verified with three breaks — dropping the desktop fork, pointing `takePhoto()` at the
library input, and deleting `capture` — turning exactly the three predicted specs red; the
wrong-input mutation was then **re-run alone**, because in the combined run its spec died on the
missing-`capture` query rather than on its own assertion. `timeline-grid.spec.ts`'s three
`<label>`-era upload specs were reworked (the accept assertion now loops over both inputs) and a
`choosing where the media comes from` block covers the sheet, both destinations and the desktop
bypass. **1227 specs / 179 script tests**, lint, both typechecks, `verify:deploy`,
`db:check-sync` — green by exit code. Build **601.85 kB raw / 150.33 kB transfer**, still over
the 600 kB warning (a build-time warning, not a failure).

Live-walked on dev, with one deliberate substitution worth recording: **a real OS file dialog is
modal and hangs the automation**, so `HTMLInputElement.prototype.click` was patched to record
which input the app reached instead of opening it. Desktop measured as shipped (no
`aria-haspopup`, no sheet in the DOM, both inputs correct); the coarse branch was then forced by
patching `matchMedia` and re-entering the tab, which is a genuine test of the read-once
behaviour — `aria-haspopup` flipped to `dialog` only after the component reconstructed. The sheet
opened with focus on "Take a photo", each action reached its own input and closed first, Escape
dismissed it opening nothing and returned focus to the FAB, and it renders correctly in both the
trippy and light themes. **Not live-verified**: an actual camera capture and an actual file
selection, for the reason above — the OS picker cannot be driven from here.


**The password has its own sheet, and the gate on it measures length rather than truth
(2026-08-21) — client-only.** The change-password form sat open at the bottom of the profile
screen; it is now a Security row opening a full-height sheet with the theme picker's chrome exactly
(owner-requested "its own page similar to Appearance", and Appearance is a sheet that presents as a
page, so that is the pattern matched rather than a new route). One form, three fields: the two
new-password fields are **disabled** until the current password is at least `MIN_PASSWORD_LENGTH`
characters, submit requires all three filled and the two new ones matching, and a wrong current
password comes back from the server on submit. Five things worth not rediscovering:

- **The gate and `currentPassword`'s `minLength` validator are ONE mechanism, and this is the
  trap.** Angular excludes a *disabled* control from its group's validity — so with the new fields
  disabled and empty, the form would report **valid**, and submitting would call `changePassword`
  with nothing to change the password to. `currentPassword` therefore carries the same minimum the
  gate uses. Removing either alone breaks the other, and only one spec notices: dropping the
  validator turns exactly `refuses a too-short current password without calling the server` red and
  nothing else.
- **It cannot lock anyone out, but that is a property of two other files.** Signup and password
  reset both enforce `MIN_PASSWORD_LENGTH`, so no account can hold a password shorter than the
  gate. Raise that constant above what the Supabase dashboard enforces and this is where it starts
  refusing people who did nothing wrong.
- **The copy never says "confirmed" or "verified", and a spec asserts the absence.** Nothing on
  this screen has asked the server anything — the gate measured how long the string is. The earlier
  design of this feature had a Continue button that really did verify, and its "Identity confirmed"
  banner would now be a claim the app cannot back up until submit (F-100). The line reads *"It is
  checked when you submit."*
- **Closing the gate keeps what was typed behind it.** Deleting a character from the current
  password to fix a typo re-disables the new fields; clearing them would destroy a new password
  already entered, in the one form where nothing on screen is readable (F-239's neighbourhood).
- **A real `disable()` rather than a `[disabled]` binding.** Reactive forms own that property; the
  binding both warns and leaves `control.disabled` disagreeing with the DOM. `{emitEvent: false}`,
  because the only listener watches a control this never touches — an emission would be noise now
  and a loop the day something else listens.

`AuthService` is untouched: `changePassword` already verifies the current password against the
server on an isolated client before it writes, which is the whole check and is what F-131 is about.
An earlier draft of this work extracted that into a public `verifyCurrentPassword` for a two-step
UI; when the owner replaced the step with a length gate, the extraction had no second caller and
went back.

**A mutation exposed a spec that could not fail** (kept from that draft, because the lesson
outlived it). "Locks again and forgets the password when the sheet is closed" asserted a
DOM-observable property that `openPasswordSheet`'s own reset already guarantees, so **deleting the
close-side reset turned nothing red**. Both paths resetting is correct — open is UX (never resume
mid-flow), close is hygiene (don't hold plaintext in a still-mounted page) — so the fix was to
split it: one spec for reopening clean, and one that reaches past the template to the form
controls, since once the sheet unmounts there is no DOM left to read the values from. **A property
guaranteed by two independent paths is invisible to a spec that watches only their shared effect.**

Mutation-verified across two runs: four predicted specs red in the first (the gate accepting any
text rather than the minimum, the match rule disabled, the gate clearing what it locks, the
close-side reset deleted), and the validator-coupling mutation **run alone** in the second —
together with the gate mutation it masks itself, since an open gate makes the new fields' own
`required` keep the form invalid.

**1234 specs** (up from 1223), **179 script tests**, lint, both typechecks, build **601.88 kB raw /
150.34 kB transfer** (the standing 600 kB warning), `verify:deploy`, `db:check-sync` — green by
exit code. Live-walked on dev at 360px, end to end and with no real credential typed: the Security
row, focus landing on the current-password field, both new fields disabled with the unlock hint,
the gate opening **on exactly the eighth keystroke** (7 locked, 8 open, hint withdrawn), a
mismatched pair refused with "These don't match." and all three entries intact, then a matching
pair submitted with a deliberately wrong current password producing a **real server round trip** —
"Email or password is incorrect.", nothing claimed changed, every field kept — and Back then
reopening clean, locked, with the stale error gone. Both themes.

**The blocked list moves to its own sheet too (2026-08-21), and collapsing a list into a row is
where the risk is** — client-only. Third row of the same treatment: **Blocked** joins Password in a
Security card, and the list lives behind it. Its explanatory paragraph was the largest block of text
on a screen most people open to change a payment handle. Four things worth not rediscovering:

- **A row that summarises a list must say what is KNOWN, not what is convenient.** The row now
  answers "how many" from a screen that no longer shows the list, so a wrong summary is invisible
  where a wrong list was not. `blockedSummary()` reports "Checking…" while a read is in flight and
  "Couldn't load this list" when one failed, and only then a count. This matters more here than
  almost anywhere: `BlocksService` deliberately **keeps its previous list on a failed refresh**
  rather than emptying it (a block list that silently emptied would unhide everything it exists to
  hide), so an empty signal is genuinely not evidence of an empty list — F-218/F-229 with teeth. The
  sheet applies the same precedence: failed, then loading, then the answer.
- **The retry calls `load()`, not `refresh()`.** `refresh()` is gated, and the moment a user presses
  Try again is exactly inside the window the gate would swallow. Same reasoning as F-290's
  `load()`-not-`refresh()` on the delete confirm.
- **What a block does is now explained whether or not anyone is blocked.** It used to render only in
  the empty state — the one case where nobody needs to know.
- **The list had ZERO spec coverage while it sat inline**: not the Unblock button, not the empty
  state, not the failed-write message. Nine specs now.

**A second vacuous assertion, found the same way as the first — and this is now a pattern worth
naming.** `expect(refresh).toHaveBeenCalled()` after opening the sheet **could not fail**: the
component's constructor already calls `blocks.refresh()` on page entry, so the spy was dirty before
the sheet existed. Deleting `openBlockedSheet`'s refresh entirely left the suite green. The fix is
`refresh.calls.reset()` immediately before the press — *measure the press, not the lifetime.*
Together with the password sheet's close-side reset, that is two in two features: **an assertion is
worthless if any path other than the one under test can satisfy it**, and the only thing that finds
these is running the mutation.

**Mutation runs are themselves a thing to verify.** The first run applied 2 of 5 mutations and the
other 3 silently no-op'd — the script's `str.replace` used `
` against a **CRLF** checkout, so every
multi-line replacement missed while the single-line ones landed. A blanket `assert s != b` passed on
the strength of the ones that worked. Two of the three "misses" were therefore not evidence of
anything, and one was the real finding above. **Assert each replacement individually, and normalise
line endings before matching** — this repo checks out CRLF on Windows and LF on the Mac. The rerun
landed all five and turned exactly five specs red, one per mutation.

**1243 specs** (up from 1234), **179 script tests**, lint, both typechecks, build **601.95 kB raw /
150.35 kB transfer**, `verify:deploy`, `db:check-sync` — green by exit code. Live-walked on dev at
360px, including the populated state: two real `user_blocks` rows written from outside this screen,
then the sheet **reopened** and the row moved "Nobody blocked" → **"2 people"** with dev2 and dev3
listed — which is the only real proof of the re-read on open — then both removed through the sheet's
own Unblock buttons, the row back to "Nobody blocked", and **zero rows left on the server**. Empty
state, focus landing on Back, and the light theme also checked.




**A trip can be created with a cover photo (2026-08-21) — client-only, and the constraint is the
interesting part.** `/experiences/new` opens with a cover picker above the name field. Five things
worth not rediscovering:

- **A cover IS a timeline photo, necessarily.** `cover_media_id` references `media`, and
  `set_experience_cover` refuses media belonging to another trip (F-086) — so a cover chosen at
  create time is uploaded into the new trip and appears on its timeline like any other photo. There
  is no cover-only image without a schema change, and inventing one would mean a second storage path
  that the sweeper (F-266), the storage meter (F-258) and the delete cascade all know nothing about.
  The picker says so in as many words: *"Optional · it joins the trip's photos too."*
- **Everything happens AFTER the insert**, because a `media` row needs an experience id. So it
  cannot be part of the create and a failure has to be *reported* rather than rolled back — it joins
  the existing post-create panel that already handled failed invites, rather than getting a second
  competing "here is what went wrong" surface (F-240). `createdWithInviteFailures` became
  `createdWithProblems`.
- **`photo-upload.ts` is the extraction that made this possible.** `TimelinePhotoStore` is provided
  at the experience shell and reads `ExperienceContext`, so it is unreachable from a page where no
  experience exists yet. Nothing about the downscale, the F-147 decode gate or the thumbnail was
  shell-specific; they were only *hosted* there. A second copy would have drifted the first time one
  of those rules changed.
- **The upload lives on `ExperienceService`, not the form, and the reason was measured.** Injecting
  `SupabaseService` into the component built a real Supabase client, whose timers hang every
  `whenStable()` in the run — it surfaced as a **disconnected Karma runner** and five unrelated
  create-form specs failing, not as anything naming the cause. Every suite that mounts the form
  already stubs `ExperienceService`, and `PublicSurface<T>` then caught the new method in
  `store-stubs.ts` alone (F-285 working as designed).
- **The preview is a `data:` URL, not an object URL.** `img-src` allows `'self'`, `data:` and the
  two Supabase origins — **not `blob:`**; only `media-src` carries that, for the video poster. `ng
  serve` sends no CSP, so an object URL previews perfectly here and is blocked in production, which
  is exactly the class `verify:deploy` exists for. A spec pins the scheme.

Refusals happen at **pick** time — wrong type, over 15MB, or undecodable by this browser — because
discovering any of them after the trip exists leaves nothing to do but apologise. The decode doubles
as the preview, so it costs nothing extra.

Two process notes from the mutation run. The first attempt **did not compile**: two mutations
inverted `kind !== 'prepared'` / `kind !== 'encoded'` checks, which broke TypeScript's discriminated-
union narrowing at the very next line, so the build failed and *nothing ran*. **A mutation must
still typecheck to be a mutation** — pick ones that change behaviour, not ones that change types.
The rerun's five each turned exactly their own spec red. And `git add -A` swept three untracked
`design/expenses/add-expense*` files the owner had dropped in into the commit; they were removed and
left untracked. **Stage what you wrote.**

**1258 specs** (up from 1243), **179 script tests**, lint, both typechecks, build **604.32 kB raw /
150.79 kB transfer** (the standing 600 kB warning), `verify:deploy`, `db:check-sync` — green by exit
code. Live-walked on dev end to end: an undecodable file refused at the picker with nothing
accepted, then a real canvas-made JPEG previewed as `data:image/jpeg;base64` (19,106 bytes in, a
4,235-byte preview), a trip created with it, and the server confirming
`experiences.cover_media_id === media[0].id` with both objects written under the trip's prefix. The
banner, the timeline's "Today · 1 photo" tile and the dashboard row all rendered it; the probe trip
was then deleted through the real two-step confirm, leaving **zero experience and zero media rows**.
The file is handed to the input directly, because a real OS file dialog is modal and hangs the
automation — the same substitution the timeline FAB walk needed. One false alarm worth recording: on
a cold load the banner and tile render **blank for a moment** while the signed URLs are in flight.
That is the round trip, not a defect.



**The add-expense flow is design 1g (2026-08-21): a sheet built around the money — client-only.**
The sixth Claude-web handoff (`design/expenses/add-expense/README.md` + one mock) turned the
full-form modal into a bottom sheet: receipt shortcut, a large amount headline with the description
and date as one muted line under it, a segmented split control, member rows carrying live
per-person shares and an included/excluded state, one always-present summary line, and a commit
button that says what it will do ("Add expense · $312.00"). **Every rule underneath is the one that
was already there** — the split math, its messages, the rounding, `create_expense`'s member
validation. The layout moved; nothing about the math did. Five things worth not rediscovering:

- **The commit button is DISABLED until valid, which forced the summary line to grow.** The
  handoff's version of that line covered share math only — but a disabled button beside a line that
  does not mention the actual blocker is a control refusing without saying why (F-106). So
  `commitProblem()` also names a missing amount or description, one at a time, in the order they
  can be fixed. Its `todo` tone is muted, not rose: nothing is wrong with a form nobody has filled
  in yet, and painting it red the moment the sheet opens is the shouting F-240 is about. Rose is
  reserved for shares that genuinely disagree with the total.
- **The member row is a button, not a checkbox — it has to be.** In By amount and By % the row also
  holds a numeric input, and interactive content inside a button is invalid HTML. Same problem the
  itinerary agenda card hit, solved the same way: the toggle covers the avatar, the name and (in
  Evenly only) the share; the input is a sibling.
- **The amount stays a live input.** The mock's muted cents ("$312" with a dimmed ".00") can only be
  drawn by something that is *not* the field, which means two representations of the number and a
  focus dance in front of the first thing anyone types. The size carries the emphasis instead.
  Stated so the deviation is a decision rather than an oversight.
- **The discard confirmation is an in-sheet step, not a modal over a modal**, and every dismissal
  route — the ✕, the backdrop and Escape — runs through `closeAdd()`. A guard reachable around is
  not a guard, and the Escape route has its own spec for exactly that reason. Nesting two
  `appModal`s would also tell a screen reader the page is inert twice over.
- **Four stale premises, routed around rather than built.** The handoff called a payer picker
  ("Paid by You ▾") *required* and said the mock omits it for brevity — but there is none to
  preserve: `create_expense` hardcodes `paid_by = auth.uid()`, so building one is a migration plus
  a decision about who may then delete the expense and mark its shares paid (both are payer-only).
  **Owner decision: skip it**; the sheet states "Paid by you". Also stale: "optimistic creation"
  (`addExpense` awaits the RPC then reloads, and chat's no-optimism convention is deliberate), a
  date clamp that does not exist, and a terser "«$Δ» left to assign" — the existing messages name
  the gap AND its direction ("$112.00 short of the total"), which is strictly more informative and
  already spec-covered.

Mutation-verified: five breaks turned seven specs red, every one attributable — dropping the
description blocker from the summary, painting an untouched form rose, freezing the commit label,
closing a dirty sheet without asking (**two** specs: the ✕ and the Escape route), and making
`participants` ignore exclusion (**two**: the new share-preview spec and the pre-existing
nobody-to-split-with refusal).

**1269 specs** (up from 1258), **179 script tests**, lint, both typechecks, build **606.17 kB raw /
151.00 kB transfer** (the standing 600 kB warning), `verify:deploy`, `db:check-sync` — green by exit
code. Live-walked on dev end to end: the sheet opening disabled with "Enter an amount to get
started." in muted grey; the summary walking amount → description → green as each was filled while
the commit label tracked "Add expense · $312.00"; live $156.00 shares; excluding a member re-deriving
to "1 of 2", "$312.00" and "not included"; By amount at $200 of $312 going rose with the exact
existing wording and disabling the button; Escape asking to discard and **Keep editing returning
both fields intact**; then a real $24 expense created (balance +$12.00, row in the list) and deleted
again through the F-290 re-read confirm, leaving the trip at $0.00. **Not walked: phone width** —
`resize_window` did not take on this session's window (the page kept reporting 2560px), so the
bottom-sheet form rests on the same `w-full sm:max-w-md` / `items-end sm:items-center` classes the
app's other eighteen sheets use.

**Itinerary events export to calendars (2026-08-21), and the feed half is the project's first
PUBLIC Edge Function — dev only so far.** Two surfaces over one pure module. Per-item, on the item
modal: a real Google Calendar `<a href>` (the payment-link precedent — copyable, works without JS)
and a one-event `.ics` blob download for Apple/Outlook. Whole-trip: a **live subscription feed** —
"Sync your events to your calendar" on the itinerary tab opens a sheet holding a per-user,
per-trip capability URL that Google/Apple/Outlook poll. Owner decisions: the feed carries **only
events you attend** (the store's own `hasJoined` predicate), and it replaced the snapshot
whole-trip `.ics` from the original plan. Seven things worth not rediscovering:

- **Floating times are the honest encoding, and both paths emit them.** An item stores a date and
  two clock times — no timezone anywhere — so `DTSTART:20260815T190000` (no `Z`, no `TZID`)
  renders at that wall-clock time in every viewer's zone: 7pm stays 7pm, which is what a trip
  event means. Inventing a zone (geocoding one from the trip) would MOVE events for anyone whose
  calendar sits elsewhere. `DTSTAMP` alone carries `Z` (the RFC requires UTC there), so the format
  spec asserts on the DTSTART/DTEND lines specifically. Google's URL gets the same pair with no
  `ctz` — identical semantics.
- **`itinerary-ics.ts` is pure and consumed twice, and a guard enforces the twice.** Deno cannot
  import into `src/`, so `supabase/functions/itinerary-feed/ics.ts` is a byte-for-byte copy;
  `scripts/ics-copy-sync.test.mjs` fails on drift AND pins the module dependency-free (an import
  would bundle fine for Angular and break only at function deploy). The db:check-sync philosophy
  applied to code. Folding is at 75 OCTETS with UTF-8-boundary care — a character count overflows
  on the first Japanese title, and the spec proves it with 京s and a fatal TextDecoder.
- **The feed's whole boundary is the URL** — `itinerary_feed_tokens` (128-bit, per user per trip,
  policyless + client-revoked, F-276) minted by two member-gated definer RPCs, exchanged by a
  function deployed `--no-verify-jwt` (mirrored in config.toml) because a calendar poller cannot
  sign in. Three rules, all probe-proven: membership re-checked on EVERY fetch (leaving/removal
  kills the feed; the trip's deletion cascades the token), every refusal an identical 404 (no
  membership oracle), attended-only scope (which is also what keeps other members' private items
  out). Rotation IS revocation, offered in the sheet beside a warning that the link is a key;
  `delete_my_account` clears the tokens. ACCEPTED.md entry with a scope line: any widening comes
  back through review.
- **`audit:e2e:itinerary-feed` (18/18) calls the real deployed endpoint with plain `fetch` and no
  auth header** — the poller's exact posture — and its fail-first was done FOR REAL: the
  attended-only filter deleted, deployed to dev, exactly the two scope checks red, restored,
  redeployed, 18/18. Function-boundary suites can mutate the deployed artifact; nothing less
  actually tests it. (And the mutate-from-a-committed-tree lesson recurred: `git checkout --`
  cannot restore a file that was never committed.)
- **No ATTENDEE lines, deliberately** — iCalendar attendees are `mailto:` addresses and members'
  emails carry no select grant (F-186). The event travels; the roster doesn't.
- **The feed-sheet spec caught a real template defect**: the error branch REPLACED the URL block,
  so a failed ROTATION hid the still-working link under a message claiming it still works. Errors
  are additive now; only a failed initial mint leaves the sheet URL-less. Also the Zelle clipboard
  guard, the no-re-mint-on-reopen rule (a URL calendars already poll must not churn), and
  mint-only-on-open (capability URLs are not scattered to everyone who looks at the itinerary).
- **The functions domain needs no CORS**, and the in-page verification hitting "Failed to fetch"
  is that fact, not a bug: calendar pollers fetch server-side. The e2e probe (Node fetch) is where
  the feed's content is verified; a browser page deliberately cannot read it cross-origin.
  `check-deploy`'s NOT_FETCHED allowlist gained `calendar.google.com` (a navigation, like Venmo).

Client mutations: three applied from a committed tree via a script file with per-replacement
asserts (both prior lessons), nine specs red, every one attributable — the UTC-suffix mutation
tripped format specs in BOTH the module spec and the wiring specs. One process note: a `lint |
tail` pipeline returns TAIL's exit code, so a commit chained on it landed over a lint error and
needed amending — pipe-and-chain hides the failure the chain exists to catch.

**1249 specs / 181 script tests**, lint, both typechecks, build **601.85 kB raw / 150.25 kB
transfer**, `verify:deploy` (11 origins), `db:check-sync`, `check-ledger` — green by exit code.
Live-walked on dev: the modal's calendar row on a seeded event (Google href verified prefilled;
the real `.ics` blob captured in-page — floating DTSTART, escaped `LOCATION:Kyoto\, Japan`, UID,
filename), and the feed sheet end to end (mint on open, URL + warning + cid/webcal links, Reset
swapping the URL in place through the real RPC). **Production caught up the same day** (owner-approved): backup first
(`trippy-production-20260821T185607Z.dump`, 432 kB, 828 TOC entries, 182 rows across 37 tables —
up from 176/36 that morning), dry-run confirmed (banner + `dryRun: true`, exactly the one
migration), pushed, then verified three ways — `db:check-live` **225 columns, 77 policies, 29
indexes** on production matching dev, parity **70/70 both ways**, and the grants read DIRECTLY
(`has_function_privilege`/`has_table_privilege`, since grants are outside check-live's scope):
both RPCs authenticated-only, the token table dark to both client roles, `delete_my_account`'s
body carrying the cleanup. The function deployed to production `--no-verify-jwt` while the link
was still there, and its boundary smoke-tested anonymously: bogus/malformed/missing token all
**404 through the gateway** (so the public deploy took), POST 405. The link was switched back to
dev afterward. **The client is not deployed** — it rides the PR merge (F-146's safe direction:
the RPCs it calls now exist on both projects). **Not verified anywhere: a real calendar app's
poll cycle** — Google's "From URL" flow against either project's feed is a by-hand check worth
doing once.

**2026-08-21, the six-PR merge train, re-measured on the result.** PRs #90–#95 (vertical photo
viewer, timeline upload sheet, password + blocked sheets, cover-at-create, add-expense 1g,
calendar export) merged in creation order, each branch updated against the moving `main` with the
CLAUDE.md anchor conflict resolved the same way every time (main's entries first, the branch's
after). The per-entry spec counts above were each measured against a different base, so the merged
truth is this line: **1304 specs** (twice, different random orders), **181 script tests**, lint,
both typechecks, build **606.23 kB raw / 150.99 kB transfer** (the standing 600 kB warning),
`verify:deploy` (11 origins), `db:check-sync` — green by exit code on `main@4b8320d`. The live
origin serves `main-BKKGAJ5O.js`, byte-identical to a local build of that commit, so all six are
in front of users — including the calendar client, whose feed RPCs and function reached production
earlier the same day (F-146's ordering held). **The deploy budget closed at 6 of 3**, owner-
approved for the second merge day running; `deploys:today` said so before the first merge, not
after the last. One mechanical note for the next train: `gh pr checks --watch` can latch onto the
PRE-update commit's green run while the update's own run is still pending — the merge then fails
with "2 required status checks expected". Sleep past the run's creation, then watch.

**The expenses tab is design 3a (2026-08-21): the calm ledger — client-only.** The eighth
Claude-web handoff (`design/expenses/README.md`, options 3a/3b) landed one day after 1f shipped,
and it is a re-layering of 1f's own data: the mixed pair-card stack became two quiet sections —
**YOU OWE** and **OWED TO YOU**, one card each, hairline rows, one avatar and ONE action per row —
and the balance headline dropped its sub-line and progress bar ("the number carries the section").
Owner decisions: variant **3a** (the handoff's own designation), and **History stays** — the 3a
mock shows one list and no History pill, but deleting a day-old owner-picked feature on a mock's
silence would have been the wrong reading; the trip-total row stays with it. Five things worth not
rediscovering:

- **The Pay button's routing keeps the tap count honest.** One deep-linkable handle → the existing
  "Leaving trippy" confirm directly (the same two taps as 1f). Only Zelle → the reveal panel
  directly. Several options → **one sheet doing both jobs**: it carries the handover copy AND the
  provider choice, so picking a provider opens the app immediately — it never becomes
  chooser-then-confirm. The stated-handover guarantee (ACCEPTED.md's payment-links entry) holds on
  every path, and the chooser prints only the word "Zelle" — the contact stays behind its own
  reveal, the standing privacy rule.
- **The settled-up guard survived the sub-line that used to carry it.** "Everyone's settled up" is
  now gated on the PAIRS being empty, never the balance being zero — net zero with debts both ways
  claims nothing, structurally (both sections render) instead of verbally. The mutation for this
  (gate on `myBalanceCents() === 0`) turns exactly the net-zero spec red.
- **A no-way-to-pay counterparty gets a caption, not a disabled Pay button** (F-106): the fix
  belongs to *them*, so a dead control here explains nothing.
- **The real-anchor invariant moved homes rather than dying.** 1f's pay pills were real `<a href>`s
  and a spec pinned that; 3a's Pay is necessarily a button (it routes). The invariant now lives on
  the **Request** link — the one payment anchor left — still intercepted-not-replaced, still
  copyable. When a redesign removes a spec's subject, find where the property still holds before
  deleting the spec.
- **The live walk hit 1f's own handle cache and correctly blamed the walk, not the code.** Pay
  routed to Zelle-only because `loadHandles` skips ids it already has, and the page had loaded
  before the probe set the new handles — the same staleness the old inline pills had. Verified
  against `payment_handles_for` directly before concluding anything; a reload showed the chooser.
  Pre-existing, unchanged by 3a, worth a future F-row if it ever bites a real user.

Four spec suites reworked with every invariant preserved (F-228 naming, "N expenses" collapse,
Mark-paid settles every split behind the row, settling-disable, departed marker, summed cents on
the deep link — now asserted through `window.open` after the chooser, which is stronger than
reading an href). Mutation run: four breaks — the settled gate, the section direction filter, the
single-handle shortcut, the chooser's close-on-handover — six specs red, every one attributable.

**1307 specs** (up from 1304), **181 script tests**, lint, both typechecks, build **606.23 kB raw /
150.98 kB transfer** (the standing 600 kB warning), `verify:deploy`, `db:check-sync` — green by
exit code. Live-walked on dev at both widths with real cross-account data (audit-paid expenses via
REST, mine via the 1g sheet): both sections rendering aggregated rows ("audit · $17.00 / 2
expenses"), no progress bar, the chooser opening with focus on the first provider and the contact
absent from the DOM, **Open Venmo → the real venmo.com deep link carrying the summed $17.00** with
the sheet closing on the handover, the Zelle option revealing the contact only inside its panel and
Escape taking it away, and my probe deleted through the F-290 re-read confirm. **Not live-walked:
Mark paid** — the aggregated row included a real unsettled expense of the owner's, and settling it
would have altered real data; it rests on the reworked spec and 1f's own prior live proof. Dev left
as found (probes deleted, handles reset; the owner's own data untouched).

**Expenses re-reads stopped unmounting the tab (2026-08-21, owner-reported) — client-only.** The
report was "the screen does a reload of some sort before allowing the user to confirm delete", and
the diagnosis matters more than the fix: F-290's pre-confirm re-read was CORRECT (the settled-share
warning must be computed from fresh rows before `is_paid` can be destroyed) — what was wrong is
that `load()` flipped the store's global `loading` flag, and the template unmounts the headline,
both settle sections and the entire expense list while it is true. Every re-read blinked the whole
tab into skeletons: tab entry (F-113), every post-mutation reconcile, and the F-290 check — where
it fired mid-gesture, under the user's finger, which is why it was the one that got reported.
Three things worth not rediscovering:

- **`loading` now means "fetching with nothing trustworthy to show", not "fetching".** A re-read
  keeps the rows already on screen — which is what the user was looking at anyway — and swaps them
  in one change-detection pass. Two cases stay LOUD, and each is an invariant, not a nicety: a
  first-ever load (rendering an empty store would show "$0.00 · settled up" built from nothing,
  F-229), and a re-read after a FAILED load ("Balances unavailable" marks the rows stale, and a
  quiet retry would swap that marker for the stale numbers themselves for the length of the fetch,
  F-218). The gate is `everLoaded && !loadFailed()` — "ever loaded", not "has rows", so an empty
  trip doesn't flash "Loading balances…" over "Nothing to split yet" on every tab entry.
- **Only a real store over a DEFERRED fetch can hold this contract.** Every component suite stubs
  `loading`, and the existing real-store harness resolves instantly — during-the-fetch assertions
  need a thenable whose resolve is held. Four specs in `expenses-store-derived.spec.ts` now pin
  loud-first / quiet-re-read / loud-after-failure / quiet-when-empty; both gate mutations (always
  loud; quiet even after failure) turned exactly their own specs red.
- **The live proof was a MutationObserver on the reported gesture**: expand → Delete → confirm,
  watching for the skeleton strings and headline unmount across every DOM mutation in between —
  zero skeletons, headline never unmounted, the row stayed expanded, the confirm appeared in
  place. The same store pattern (loud flip on every re-read) exists in the OTHER stores; expenses
  is the one with a mid-gesture re-read, but the itinerary/shopping/photos flashes on tab entry
  are the same disease, unfixed here on scope.

**1311 specs** (up from 1307), **181 script tests**, lint, both typechecks, build **606.23 kB raw /
150.97 kB transfer**, `verify:deploy`, `db:check-sync` — green by exit code. The lint-pipeline trap
fired AGAIN (`lint | tail` exits with tail's code, letting a commit chain past a lint error) —
second time today; check lint's own tail line before chaining, or commit separately. Dev left as
found.

**The loud/quiet contract went app-wide the same day (owner-requested "fix the others as well").**
Five more surfaces carried the expenses store's disease — ItineraryStore, IdeasStore,
TimelinePhotoStore, **ExperienceService** (the dashboard's full skeleton grid, the most visible
instance in the app) and **BlocksService** (the profile sheet's "Loading…") — and two turned out
already quiet by a different mechanism worth knowing: **Shopping and Friends guard at the template**
(`loading() && rows.length === 0`), so their stores still flip the flag and nothing shows. Same
contract everywhere now; three store-specific wrinkles worth not rediscovering:

- **Itinerary and Ideas track load failure in a private `lastLoadFailed`**, because their public
  error signals double as WRITE error signals — gating "loud after failure" on `itineraryError`
  would have made a failed join make the next re-read loud.
- **`_loading` was moonlighting as ExperienceService's double-fetch guard** (`if (this._loading())
  return`). Quiet re-reads leave it false, so the dedupe silently dies with the flash unless it gets
  its own `inFlight` flag — the one mutation in this round that wasn't a gate break, and the spec
  proves concurrent `load()` calls still collapse into one fetch.
- **Both root singletons reset `everLoaded` on a user change**: the next account's first load is a
  FIRST load, and a quiet one would render the previous account's rows for the length of the fetch
  — F-153 recreated through a performance fix. The shell-provided tab stores don't need this (a
  user change tears the shell down).

`quiet-reload.spec.ts` holds the contract for all five with ONE shared deferred-fetch harness and a
`holdsTheContract()` describe per store — a store that drifts fails next to the stores that still
hold it, and the harness responds with empty data on purpose: the contract is about the flags, and
rows would drag five select shapes into a file that is not about shapes. The private loaders are
reached past visibility (refresh() is gate-swallowed for 2s after construction). Mutation run: all
five gates forced always-loud plus the dedupe flag dropped — six red, one per mutation, each in its
own describe.

**1327 specs** (up from 1311), **181 script tests**, lint, both typechecks, build **606.48 kB raw /
151.03 kB transfer**, `verify:deploy`, `db:check-sync` — green by exit code. Live-walked with
MutationObservers watching for skeletons/loading strings across real router round trips: dashboard →
calendar → dashboard past the gate window (**zero** skeleton mutations, hero present on arrival),
and Itinerary → Chat → Itinerary → Timeline inside the Kyoto trip (no loading string ever mounted,
the agenda held its content through re-entry). Blocked-sheet reopen rests on its spec.

**"Getting there" exists (design 12a, 2026-08-21) — PR A of three, and dev is one migration ahead
of production.** A travel-plans board under More: direction+day chips, the viewer's own plan
pinned, everyone else in landing/takeoff order with a relative-to-you note, and a share toggle
whose off state is a database fact. `20260821214559_travel_plans` ships the WHOLE feature's schema
in one migration — including the seat-claim and nudge RPCs and `chat_messages.travel_plan_id`
that PRs B and C will consume — deliberately, so the F-146 ordering cost is paid once. Six things
worth not rediscovering:

- **The privacy clause is the select policy, not a client courtesy**: `is_experience_member(...)
  and (shared or user_id = auth.uid())`. The fail-first for it ran against the LIVE artifact —
  psql dropped and recreated the dev policy without the clause, `audit:e2e:travel-plans` failed
  exactly its "feature-defining clause" check (15/16), the policy was restored verbatim, 16/16
  and `db:check-live` green (252 columns, 83 policies, 31 indexes). A file-level mutation cannot
  prove a policy; only the database it actually runs in can.
- **The probe stages a throwaway trip, never the seeded one.** The share trigger posts
  author-less chat system lines, and `delete_chat_message` refuses null authors by design — so
  probe artifacts on a shared trip are permanent. Everything dies with the trip's own cascade,
  verified by re-read.
- **No realtime binding, deliberately** (F-286: one binding on an unpublished table silences the
  whole channel, and `travel_plans` is not in the publication). Freshness rides the shell's
  NavigationEnd refresh plus `onVisibilityChange` — the live walk proved the nav path: audit's
  REST-inserted flight appeared as "audit · 9:48 AM · 34 min before you" on a tab switch, no
  reload.
- **`direction` is an explicit column, never inferred from dates** — a same-day round trip and a
  multi-leg arrival both break any inference — and `unique (experience_id, user_id, direction,
  travel_date)` means one plan per member per direction per day: a connection itinerary is
  entered as its final leg, which the sheet's copy says.
- **Times are airport-local wall clock** (the itinerary's floating philosophy), so arrival
  ordering is sound — everyone lands where the group is — and departure ordering is approximate
  across origin timezones. The module header says so; the board never claims otherwise.
  `LANDS_WITH_YOU_MINUTES = 10` and every ordering/wording rule live in `travel-board.ts`,
  pure and TestBed-free, the expense-math discipline.
- **The FAB withdraws only when every travel day already has my plan** (F-106), and the live
  walk saw both directions: it vanished when the unshared drive covered the departure day and
  returned the moment Remove emptied it.

The trigger honours the toggle in both halves, proven live: a private plan writes no system line
and is invisible to another member (REST re-read), and flipping share on through the edit sheet
posted "Nick Valine's drive was added to the itinerary · Fri, Aug 28" and made it visible — the
unshare→share branch, not just INSERT. `describeCountdown` is recast per kind ("lands in 4
days"), and the sheet is one component state machine: seeded snapshot for the discard guard,
in-sheet Remove confirm, per-kind validation that keeps input on refusal (F-239).

Client mutations ran from the committed tree in one pass — threshold collapse, direction-filter
drop, FAB-never-withdraws, discard-guard removal — turning exactly the six predicted specs red.
Full gate green by exit code: lint, both typechecks, **1341 specs** (twice, different random
orders), **181 script tests**, build **606.74 kB raw / 151.04 kB transfer** (the standing 600 kB
warning), `verify:deploy`, `db:check-sync`. The privacy policy names travel plans, guarded by the
same enumeration `promised-capabilities` reads. **Not live-verified**: the discard guard and the
store-refusal path (both spec- and mutation-covered), and everything PR C owns — seats and nudges
ship dormant, server-side only. **The migration reached production 2026-08-22** (F-146's ordering, honoured): backup first
(`trippy-production-20260822T060737Z.dump`, 439 kB, 840 TOC entries, 196 rows across 38
tables), dry-run confirmed (banner + `dryRun: true`, exactly the one migration), pushed, then
verified three ways — `db:check-live` **252 columns, 83 policies, 31 indexes** on production
matching dev, parity **71/71 both ways**, and the grants read DIRECTLY (they are outside
check-live's scope): all three RPCs authenticated-only with anon refused, the trigger function
revoked from BOTH client roles (F-277), `travel_seat_claims`/`travel_nudges` write-revoked with
select intact, `delete_my_account` carrying the travel cleanup, and `chat_messages.travel_plan_id`
present. The link was switched back to dev afterward.

**Getting there surfaces (PR B, 2026-08-21): chat cards and derived itinerary rows — client-only,
stacked on PR A.** The share trigger's system line ("X's flight was added to the itinerary") is
now true and tappable: chat renders travel lines as cards, and the itinerary derives read-only
travel rows onto the agenda rail plus marker chips onto the calendar grid. Six things worth not
rediscovering:

- **Resolution failing is a state, not an error.** The card resolves from `TravelPlansStore`
  (shell-provided, no per-card fetch); a plan that is removed — or UNSHARED, which the select
  policy then hides from everyone else — simply stops resolving, and the row falls back to its
  own text, which still reads true. One refresh attempt per unresolved plan id
  (`attemptedTravelRefresh`), so a deleted plan's card settles on the pill instead of polling —
  needed because the system line arrives over realtime and the plans store deliberately has no
  realtime binding (F-286). Both halves proven live: a REST-inserted drive's card appeared and
  resolved through that one-shot refresh, and after its plan was deleted the card degraded to
  the pill on the next tab entry.
- **Both footer actions withdraw once my plan covers that direction+day (F-106)** — the unique
  constraint's client mirror. "I'm on this flight too" copies the flight as my own SHARED plan
  in one tap (an insert, never an edit of theirs; refusals surface through the store's
  `actionError`, now rendered on the chat tab — an error signal nothing renders is a silent
  failure); "Add yours" opens the board with the sheet preset via router state (the openInvite
  precedent, consumed with replaceState). Live: one tap on the copy produced "Your flight"
  through the realtime line and BOTH cards' footers withdrew.
- **The sheet's direction is fixed at OPEN time now** (`sheetDirection`), not read from the chip
  at submit — PR A's shape, subtly wrong twice over: a background refresh can reshape the chip
  list mid-edit, and a sheet opened from a chat card can target a chip that does not exist yet.
  The entry-state spec presets a MID-TRIP day for exactly that reason: on a boundary day the
  chip always resolves and the mutation is invisible.
- **Derived rows are never `itinerary_items` rows**, so the calendar feed (server-side, reads
  itinerary_items) and the RSVP machinery cannot see them by construction, and the agenda's
  empty state counts them (travel rows with zero events must not read "Nothing planned yet").
  The calendar's hour rail widens to reach an off-hours landing — without that a 6 AM arrival
  renders above the grid's top edge. Known cosmetic limit: two plans at the SAME minute stack
  their full-width markers (the agenda shows both).
- **A blocked member's plan stays visible on every surface, pinned by spec** — the blocks
  feature's functional-data doctrine (the expenses-splits reasoning): who arrives when is
  coordination data the group depends on. The travel system line is author-less, so chat's
  block filter passes it by the same rule as every system message.
- **`ChatMessage` gained `travelPlanId`, and the realtime mapping is pinned in the REAL store**
  (`chat-message-order.spec.ts`): a payload with the column dropped would render as a pill on
  every open tab while a reload showed the card — the F-146 delete-column shape. Adding the
  field to the interface broke six spec fixture factories (compile errors, F-152 working as
  designed), and the two new injections (TravelPlansStore into both tabs, Router/ActivatedRoute
  into the itinerary tab) broke 74 specs across 14 suites — F-285's shape for the third
  release running; `travelPlansStoreStub` already existed, so the fix was providers, not a new
  factory.

Mutation run from the committed tree, five breaks, each caught by exactly its predicted spec:
the copy action's coverage check dropped, the copy landing private, the timeless-row sink
inverted, the hour-rail widening removed, and the submit direction read from the chip again.
Full gate green by exit code: lint, both typechecks, **1363 specs** (twice, different random
orders), **181 script tests**, build **607.72 kB raw / 151.14 kB transfer** (the standing 600 kB
warning), `verify:deploy`, `db:check-sync`. Live-walked on dev with two accounts on a throwaway
trip, end to end: card → copy → F-106 withdrawal, agenda interleave (8:00 event above the two
9:48 landings), calendar marker, "Add yours" → board with the Leaving chip selected and the
sheet on 08/28 with history.state consumed, the deleted-plan pill fallback, and the trip's
cascade verified clean by re-read. **Not live-verified**: the blocked-plan doctrine (spec-only —
the walk's two accounts have no block between them) and the refused-copy error line (spec-only).
No migration; it rides PR A's, which reached production 2026-08-22 (see that entry).

**Getting there completes (PR C, 2026-08-21): grab-a-seat and nudges — client-only, stacked on
PR B.** The RPCs shipped dormant in PR A's migration; this wires them in: a seats offer on the
driving sheet (0–8, driving only), one seat state per driving row, rider names on the driver's
pinned card, and per-member Nudge buttons on the unshared row. Probe now **30/30** on dev with a
THIRD account. Five things worth not rediscovering:

- **A full car is information, not a disabled button** (F-106): the row renders exactly one of
  three states — mine ("You're riding along · Release seat"), open ("Grab a seat · N left"), or
  the full-car text with the riders' names. There is nothing a viewer can do about a full car,
  so a dead control would explain nothing.
- **The nudge dedupe is per RECIPIENT per TRAVEL DAY, by anyone** — the unique constraint's
  rule, mirrored client-side so the button settles to a visible "Nudged ✓" instead of collecting
  a refusal. The probe pins the sharp edge: a DIFFERENT actor's second nudge is refused too
  ('Already nudged today'), because the point is the recipient hears it once, not that everyone
  gets a turn. A racing device still gets the server's own wording verbatim
  (`describeRpcWriteError`, F-155).
- **Claims ride the plans select as an embed** (`travel_seat_claims (id, user_id)` — one FK, so
  no constraint-name disambiguation, the F-086 lesson checked); nudges load beside them, and a
  failed nudges read deliberately does NOT fail the board — the button just can't prove
  "already nudged" and stays offered, with the server's dedupe as the backstop.
- **All three writes are RPCs because the rules are cross-row**: "not the driver", "seats
  remaining" and the dedupe are inexpressible as policies, and the RPC is what notifies (the
  driver on a claim, the recipient on a nudge — both proven live: "Nick Valine grabbed a seat
  with you for GT-C walk" landed in audit's notifications, and the reverse for the nudge).
  Every refusal was probed with its message printed: driver-claims-own, the seat BOUND with a
  third rider, self-nudge, and release-frees-the-seat (u3 claims successfully after u2 lets go).
- **The seats spec hit the NgModel-registers-on-a-microtask trap** the chat composer documented:
  an event dispatched into a freshly-rendered sheet input before `whenStable` is silently
  dropped, and the failure reads exactly like the feature refusing. `whenStable` between
  renders, then dispatch.

Mutation run from the committed tree, five breaks, each caught by exactly its predicted spec:
`seatsLeft` counting every plan's claims, the grab button rendering on a full car, "nudged"
ignoring the day, the sheet writing seats for flights, and "my claim" matching anyone's.
Full gate green by exit code: lint, both typechecks, **1375 specs** (twice, different random
orders), **181 script tests**, build **608.39 kB raw / 151.07 kB transfer** (the standing 600 kB
warning), `verify:deploy`, `db:check-sync`. Live-walked on dev with two accounts on a throwaway
trip: audit's 2-seat drive → "Grab a seat · 2 left" → grab → the emerald riding-along pill, the
driver's notification read back over REST → release → "2 left" again; the Leaving chip's "Nudge
audit" settling to "Nudged audit ✓" with the notification and the `travel_nudges` row verified as
the recipient; the trip's cascade left zero plans, claims and nudges by re-read. **Not
live-verified**: the seat bound and the driver's own pinned-card rider count (both probe- and
spec-covered — the walk's rider was the browser account, and a bound needs a third live client).
No migration; it rides PR A's, which reached production 2026-08-22 (see that entry).

**2026-08-22: the Getting-there train reached production, and the deploy count was 11 of 3.**
PRs #98 (quiet re-reads) and #99/#100/#101 (Getting there A/B/C) merged in dependency order at the
owner's explicit request, on a budget `deploys:today` had already reported SPENT — measured before
the first merge, not discovered after. The database went first, which is the whole of F-146:
`20260821214559_travel_plans` was pushed to production BEFORE any client PR merged (see the PR A
entry for the backup, the dry-run and the three-way verification). Re-measured on merged
`main@5b4a2b2`: **1395 specs**, **181 script tests**, lint, both typechecks, `db:check-sync`,
`verify:deploy` (11 origins), build **608.64 kB raw / 151.14 kB transfer**. Verified live:
`itrippy.net` serves `main-STJFL3PH.js` / `styles-PUVW6ALI.css` **byte-identical to a local build
of that commit**, the lazily-loaded `chunk-QZS7YJJH.js` answers 200 carrying "Grab a seat" /
"riding along" / "Nudged" / "Only you", and the board itself renders on a real production trip
against the real database with **zero console errors** — the one check that proves client and
migration agree in production rather than only on dev. Nothing was written to production data.

Four mechanical lessons, each paid for once today:

- **Squash-merging a stacked PR CLOSES the next one, unreopenably.** Merging #99 with
  `--delete-branch` destroyed `getting-there-a`, and GitHub closed #100 (whose base it was) and
  then refused to reopen it — *"Could not open the pull request"* — because a PR cannot be
  reopened while its base branch does not exist. The recovery is to push the base branch back
  (`git push origin origin/main:refs/heads/getting-there-a`), reopen, retarget to `main`, delete
  it again. **Retarget every dependent PR to `main` BEFORE merging its base**, which is what kept
  #101 alive through #100's merge.
- **Squash-merge also makes a stacked branch conflict add/add on every file its parent created.**
  Main gets a brand-new blob with no shared history, so `travel-board.ts` and friends came back as
  `AA`. Resolve by taking the branch's side — but *prove* it first: diff main's version against the
  branch's and read the DELETIONS. Zero deletions means a strict superset; non-zero must each be a
  line the branch deliberately replaced (here `openAdd()`'s signature, `seatsOffered: null`,
  `friendshipId` → `friendshipIds`). Taking a side without reading the deletions is how a stacked
  merge silently drops the parent's work.
- **A heredoc script that aborts does NOT stop the `git add && git commit` on the next line.** A
  resolution script asserted its way out (a sentence I had written into two entries, so
  `count == 1` was wrong) and the following commit ran anyway — **conflict markers went into a
  commit**, with the test suite passing right past them because Karma never reads CLAUDE.md. Chain
  the whole sequence on the script's exit code, or verify the file after. Caught by grepping for
  markers before pushing; fixed with `--amend`.
- **A harness timeout reads exactly like a product defect.** Four cover-photo specs went red on a
  loaded CI runner while every local run *and a replay of that run's own Jasmine seed* stayed
  green. `pick()` polled 40 × 10 ms for a real `createImageBitmap` decode and then returned
  SILENTLY, so the timeout surfaced as "no preview" three assertions later. The ceiling is now
  generous (settling is immediate in the common case, so it costs nothing) and giving up throws
  with its own name on it. The probes directory's founding lesson, in a Karma spec.

**2026-08-09, the spec count only: 533.** `src/testing/viewport.ts` and the rewrite of
`dashboard-header-fit.spec.ts` add one spec, so `npm run test:ci` now reported **533**, measured
here along with `npm run lint`, `npm run typecheck`, and `npx tsc -p tsconfig.spec.json --noEmit`
— that last one because the app typecheck excludes specs and the Karma builder transpiles them
without checking types, so a spec-only change is otherwise type-checked by nothing.
`npm run audit:check-ledger` also passes here and now counts **261 findings** (188 fixed, 64 open,
6 obsolete, 2 accepted, 1 regressed) across 10 narrative files — the 244 above is the count at
`a559361`, before round 25 filed F-245 through F-254. **Nothing else in the entry above was
re-run**: not `test:scripts`, not the production build, not `check:deploy`, not `db:check-sync`.
The bundle size, script-test count and migration count are still 2026-08-08's numbers, not this
commit's.

That spec is why CI was red on `12b04eb` and `d5d8f1f` while every local run was green — the two
failures were a broken harness reporting a product bug that did not exist. It narrowed the
fixture's *host element* to 390px, but **media queries key off the viewport, never an ancestor**,
so it measured the desktop header crammed into a phone-width box: a layout no device renders,
holding 9.94px of slack, which CI's Linux Chrome spent by drawing the wordmark ~4.6px wider in the
absence of Segoe UI. In a real 390px viewport the button collapses to 44px and the search box
carries ~113px of shrinkable slack. Two lessons worth not rediscovering: **a narrow element is not
a narrow viewport**, and a pixel assertion that passes by 0px on one machine's system font is a
CI failure on another's.

F-181 was additionally verified the only way it can be — by reproducing it. Two production builds
served through a local emulator of `public/_redirects`' status codes, with a real Chrome tab spanning
the swap: without the fix the click left the page untouched, with it the tab landed on the new
deploy. See `audit/fixes/2026-08-08.md`. **No database or dashboard state was touched or measured**,
so everything the 2026-08-07 entry could not say still cannot be said.

The previous entry read 516 specs / 559.73 kB at `028a5b4`, and 418 specs / 241 findings / 37
migrations at `973dece` before it. All are true of their commit; this is the section working as
intended rather than a correction.

**Probed 2026-08-07, late — every suite, after the day's 37 commits.** 188 assertions against dev,
0 failures: baseline **38/41** (the three seed-data skips), `security-fixes` 15/15,
`client-reports` 10/10, `ceiling` 8/8, `edit` 14/14, `itinerary-edit` 14/14, `member-invites` 10/10,
`invite-flow-e2e` 22/22, `e2e:edit-permissions` 15/15, `e2e:notifications` 15/15,
`e2e:member-removal` 17/17, `e2e:expense-shares` 10/10. Nothing regressed — which is the claim worth
making, since the day changed the auth service, the Supabase client and the schema.

**One suite is not in that total and did not pass:** `password-change.mjs`, whose
`password-change-requires-reauthentication` probe reported *"Secure password change appears OFF"* on
dev. Read **F-244** before acting on that — the probe cannot distinguish "off" from "on, and the
sign-in was recent", and it had been skipping since the day it was written. The same run did
establish the JWT expiry baseline `ACCEPTED.md`'s deferral needs: **dev is 3600s**, now asserted
rather than printed.

**Run 2026-08-09, for the first time from this machine:** `db:backup` (verified 322 kB dump +
storage mirror — see `audit/fixes/2026-08-09.md`) and `db:check-live` against **both** projects,
green on each. This Mac's `.env.audit` gained both DB passwords and the production service-role
key that day, so the sentence that used to sit here ("nothing here says a word about production's
database") is retired. PostgreSQL 17 client tools live at `/usr/local/opt/postgresql@17/bin`
(Homebrew, not on PATH) — run `db:backup` with `PG_BIN` pointed there. **Still not run:**
`npm audit`. Still absent: the *dev* service-role key, so the account-deletion cascade probe
(F-243) still cannot run here.

**Migration parity IS verified as of 2026-08-09**: 38/38 identical histories, and `db:check-live`
green against **both** projects either side of a link switch — 141 columns, 59 policies,
19 indexes each. The Sunday pass (`audit/fixes/2026-08-09.md`) pushed the four staged migrations
to production after a verified backup, closing F-234 and F-192 on the live database. The same
pass found **dev itself was missing the F-138 migration** — nothing had ever pushed
`20260807202809` to any live database, and `db:check-live` could not see the gap because
constraints and function bodies are outside its scope. Both projects verified directly
(constraint present, zero blank rows) once it applied. That discovery is the standing caveat on
the green line above.

The 2026-08-04 lesson this section was written around still stands and is the reason parity is
claimed carefully: both projects once sat at matching migration *history* while their *schemas*
differed in two places, in opposite directions — dev carried a `media.thumb_path` column no
migration declared (F-176), production a `default auth.uid()` on
`itinerary_item_attendees.invited_by` that none declared (F-177). Both hand-applied, both
reconciled, and **nothing in CI could have found either** (F-178, open). A green `db:check-sync`
compares two files. `npm run db:check-live` is the one that compares a file to a database, and it
cannot run from this machine.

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

**The live site is current again as of 2026-08-09.** The freeze (2026-08-05 → 2026-08-09, which
pinned production to `main@304ecf4` behind a Locked published deploy) ended when the lock was
released and the owner's manual deploy at `main@12b04eb` published. Verified on the live origin
the same day: `itrippy.net` serves `main-CHKJXCA4.js` / `styles-Y77VEAVE.css` — **byte-identical
to a local build at HEAD**, since the commits after `12b04eb` touch only `audit/` and docs — the
CSP inline-script hash matches the served script, `/main-DEADBEEF.js` 404s, `/privacy` and
`/terms` answer 200, and the AASA file serves `application/json`. F-094's honest welcome screen,
F-180's client reporter, F-181's recovery handler and F-172's legal pages are in front of users
for the first time. F-213 (the live-vs-HEAD gap) stays `fixed`; what it warned about is over.

Date this section whenever it's re-verified, and say what you *didn't* check. An undated "it works"
claim can't decay visibly: this one previously described only the scaffold's Welcome screen and
survived unchanged through 18 components and 17 routes. The spec count sat at 78 for three merges
that added twenty — and then at **209 for 30 commits** while the real number reached 226 and now
418, which is what F-199 was filed for. The numbers above are cheap to re-measure and worthless
once stale; if you cannot re-run them, delete them rather than leaving them to be believed.

## What trippy costs

Measured 2026-08-11, prices fetched the same day. Both rot, so both are dated — that is the whole
subject of F-256, which was filed because a recommendation had been priced against a 15.8× stale
number.

**Per unit, measured:**

| | size | note |
|---|---|---|
| a photo | **~194 KB** | 175 KB at 1600px + 19 KB thumbnail, both from `image-downscale.ts` |
| an avatar | **~18 KB** | since 2026-08-11. It was **1.58 MB** — see below |
| the whole database | **~360 kB** | production dump, 51 rows across 27 tables |

**The plans, fetched 2026-08-11:**

| | free | paid |
|---|---|---|
| **Netlify** | "0 forever", **300 credits** | Personal **$9/mo**, 1,000 credits |
| **Supabase** | 500 MB db, **1 GB storage**, **5 GB egress** | Pro **$25/mo**, 8 GB db, 100 GB storage, 250 GB egress, daily backups, leaked-password protection |

At ~15 credits a deploy that is ~20 free deploys a month against ~66 — and the deploy ceiling is the
only one this project has ever actually hit (the 2026-08-05 freeze).

**Which resource binds first, and it is not the obvious one.** 1 GB of storage is ~5,400 photos,
which is a long way off. **Egress is the real ceiling**: 5 GB/month against ~194 KB a photo is
~27,000 photo views, and the `avatars` bucket is **public**, so avatars are served at full size on
every render with no signed URL in the way.

That is what made the avatar defect expensive rather than untidy. At the measured 1.58 MB, 5 GB of
egress was **~3,160 avatar fetches** — about **260 loads** of a dashboard showing a twelve-person
trip. Downscaling them moved that ceiling by ~99%.

**What the $25 would buy, since three open findings point at the same line item:** Supabase Pro
is simultaneously F-139's leaked-password toggle (which we built ourselves instead), F-169's daily
backups, and 250 GB of egress. Netlify's $9 buys deploy headroom. Neither is needed at current
volume; both are recorded so the decision is arithmetic rather than a feeling.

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

## Deploy and database tripwires

The full runbooks moved to skills on 2026-08-07 so they load when they are needed instead of in
every session: **`deploy`** (`.claude/skills/deploy/`) covers Netlify, `netlify.toml`,
`public/_headers`/`_redirects`, DNS, `check:deploy`/`verify:deploy`, branch deploys and monitoring;
**`db-migrations`** covers `supabase/migrations`, the `db:*` scripts and the type/schema sync;
**`db-backup`** covers `db:backup` and the restore rehearsal. Read the matching skill before doing
any of that work.

These rules stay here because the cost of not knowing them is paid before anyone thinks to open a
runbook:

- **The deploy budget is 3 published production deploys per day** (owner policy, 2026-08-12), and
  it is measured, not remembered: run **`npm run deploys:today`** before merging any PR that
  touches a build input — it exits 1 when the budget is spent. Batch app-touching merges into at
  most three trains; a fourth green PR waits for tomorrow or folds into an unmerged one.
  Docs/audit/scripts/supabase-only merges are **free** — `netlify.toml`'s build-ignore skips them,
  and a skipped build shows in the deploy API as state `error` with *"Canceled build due to no
  content change"*, which is the rule working, not a failure. The old arithmetic here ("~15
  credits, 300/month") is measurably stale — 62 deploys had published in August with the site
  still deploying — so the real per-deploy cost is an open owner measurement (Netlify's credits
  page); the 3/day cap stands regardless. A deploy that builds but does not publish still means
  the 2026-08-05 lock pattern is back — see the **`deploy`** skill.
- **Never add `!` to `public/_redirects`.** A forced rewrite would serve HTML in place of the
  `/.well-known/apple-app-site-association` file.
- **Never re-enable `inlineCritical` in `angular.json`** while the CSP stands — Beasties rewrites
  the stylesheet link to an inline `onload` handler the CSP blocks, and the live site renders
  unstyled. Production builds only, so no local check catches it.
- **Netlify's splat only matches at the end of a pattern.** `/*.js` matches nothing. Asset rules
  must be trailing-splat prefixes (`/main-*`, `/chunk-*`, `/polyfills-*`, `/styles-*`).
- **Run `npm run verify:deploy` before any manual deploy** — a config file that parses is not a
  config file that works, and a CRLF checkout silently breaks the CSP's inline-script hash.
- **The Supabase project link is global state** (`supabase/.temp/project-ref`); `db:push` applies to
  whatever was linked last. Apply to dev, verify, then switch and apply to production. **Confirm
  with the user before pushing to production.**
- **Never dry-run by forwarding the flag** (`npm run db:push -- --dry-run`). npm swallows it and the
  migration pushes for real; that once hit production. Use `npm run db:push:dry`, and trust it only
  if you see both the `DRY RUN` banner and `"dryRun": true`.
- **A migration that changes a table also changes the TypeScript** — run `npm run db:gen-types` in
  the same commit, and keep `supabase/schema.sql` in sync in that commit too (`npm run db:check-sync`
  enforces the latter; CI runs it).
- **`.env.audit` must stay LF-terminated.** A CRLF line is invisible to `scripts/check-live-schema.mjs`,
  which then reports a credential that is plainly present as missing.
- **A restore cannot narrow a privilege**, so it silently un-hardens the database (F-215). Any real
  restore must re-apply `schema.sql`'s grant/revoke atoms and verify them.
- **Once a native (store) build ships, migrations become additive-first** — a bundled client lives
  for weeks against a forward-only schema, so a drop/rename/policy-narrowing can strand every
  installed copy (F-181 transposed). The brake is `client_requirements` (the version lever, WP-A5,
  in place since before build 1): a breaking change is a three-step dance — ship a tolerant build,
  raise `min_build` by migration and wait out the fleet, then land the destructive change. The web
  is never gated (`environment.nativeBuild` is null), so this is dormant until a binary is in
  users' hands. Full doctrine in the **`db-migrations`** skill.

## Supabase auth configuration (dashboard-only)

Per project, under Authentication. Recorded here because it exists nowhere else in the repo, it can
drift with no CI check noticing, and **the Site URL alone can be the whole vulnerability** — which
is exactly what F-118 was.

| | Site URL | Redirect URLs | new signups | confirm email | SMTP | secure password change | JWT expiry |
|---|---|---|---|---|---|---|---|
| production `mbbgexgpxcljjukjkgav` | `https://itrippy.net` | `https://itrippy.net/**` | **on** | on | **Resend** (`no-reply@itrippy.net`) | on (2026-08-03, **not re-verified**) | 3600s (assumed) |
| dev `iyajwrexifaeqqnkepvy` | `http://localhost:4200` | `http://localhost:4200/` | on | **off** | built-in (shared) | **on** (dashboard, 2026-08-07) | **3600s** (probed) |

**Password quality and rate limiting are NOT in that table, because neither is a setting here
(F-139, 2026-08-11).** Two things worth knowing before touching either:

- **Leaked-password protection is Supabase Pro-only.** The free tier accepts `Password123!` —
  demonstrated, not assumed, by `npm run audit:probe:password-policy`, whose first probe asserts
  exactly that and would *fail* if the server ever started refusing. So the check is **ours**:
  `src/app/core/pwned-password.ts` queries HaveIBeenPwned's free range API — the same k-anonymity
  mechanism Supabase's paid feature wraps — from all three password paths in `AuthService`, and
  throws a **GoTrue-shaped** `weak_password`/`pwned` error so the copy already in
  `describeAuthError` renders it unchanged. It **fails open**: an unreachable HIBP must not stop
  people creating accounts. `api.pwnedpasswords.com` is in the CSP's `connect-src` for this.
- **"Rate limit for sign-ups and sign-ins" is 30 per 5 minutes per IP (360/hour)** — the dashboard
  value, and `npm run audit:rate-limit` measures a burst of exactly 30 against it, which is how we
  know it is the field that governs the login form. Recovery is fast: a few seconds, not minutes.
  **Deliberately left at 30.** trippy's users are groups in one room sharing an IP by construction,
  so a trip onboarding together is a clump of 12-20 requests; lowering this risks locking out a real
  group in its first five minutes. 360/hour cracks nothing with a HIBP-clean password, and spraying
  is what the breach check above starves.
  
  **Beneath HIBP sits a local list of 5,727 common passwords** (`src/app/core/common-passwords.ts`,
  rebuilt by `npm run gen:passwords`). It exists because the HIBP check **fails open**: without it a
  network failure means no password check at all. It also catches what no downloaded list would —
  `trippy`, `itrippy`, `trip2026` — and answers instantly with no round trip. Checked **first**, and
  it throws `reasons: ['common']` rather than `['pwned']`, since a pattern match is not evidence of a
  breach. **It is dynamically imported and must stay that way**: ~85 kB of source becomes a 68 kB
  lazy chunk against ~23 kB of budget headroom, so a static import would blow the budget with a
  warning nobody would connect to this file. `scripts/common-passwords.test.mjs` fails if the import
  goes static, and regenerates the list to prove the committed artifact was not hand-edited.
  
  **The limit more likely to bite first is "sending emails": 30 per hour, PROJECT-WIDE, not per IP.**
  Every confirmation and reset comes out of it, so twelve people joining a trip is twelve emails.
  When it is hit, signups stop completing silently — invisible to us, and indistinguishable to the
  user from F-168's spam problem.
  
  `audit:rate-limit` deliberately exhausts the budget, so nothing else should be authenticating
  against dev while it runs; it is excluded from the default probe suite for that reason. Note its
  printed "N/hour" summary is a naive extrapolation and has been wrong — trust the burst it counts
  and the dashboard value, not its arithmetic.

The last two columns were added 2026-08-07 and neither is covered by `check:auth`, for the same
reason: `/auth/v1/settings` does not expose them. **JWT expiry** is asserted for dev by
`password-change.mjs` (`jwt-expiry-matches-the-documented-window`), which needs a real token and so
is dev-only; production's is an assumption, not a measurement. **Secure password change** is not
probe-detectable at all — F-244 is the story of a probe that claimed to be its tripwire, reported
the alarm state for four days while the setting was on, and had never produced a verdict before
that. Both are dashboard looks. Production's row is the one carrying unverified claims, and it is
the row that matters.

Production row is the **F-118 rollout, executed 2026-08-04**: Site URL flipped from the deliberate
`https://sign-in-disabled.invalid` placeholder to the live domain, the `/**` entry added, and
signups re-enabled — the first time production sign-in has been functional *on purpose*. The Site
URL and the whole redirect boundary were **measured** the same day (13-candidate probe, see below);
the Redirect URLs list was entered by the owner. Note the dashboard change took a few minutes to
reach GoTrue: the first probe after saving still measured the old Site URL, so probe after a delay
before concluding anything. Dev row unchanged, verified 2026-08-03. Production runs custom SMTP
through Resend (`itrippy.net` verified), which lifted the built-in 2-emails/hour cap (F-166).
**F-168 is closed as of 2026-08-11: confirmation emails land in the inbox at both Gmail and
Outlook**, verified by the owner against real sends. That is the bar the row itself set — its first
data point (2026-08-04, one Gmail inbox) was explicitly recorded as "encouraging, not closing", and
Outlook is the provider that usually decides these things.

Worth separating the two halves, because they closed for different reasons and by different
evidence. The **measurable** half — SPF, DKIM and DMARC present, aligned, and the `rua` destination
actually authorized — is asserted daily by `npm run check:dns`. The **outcome** half is inbox
placement, which no check here can ever observe: it took a human sending real mail to two providers.
No amount of green DNS would have told you.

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

**This table is asserted, not just written down (F-179).** `npm run check:auth`
(`scripts/check-auth-config.mjs`) measures every row of it against both live projects — signups,
confirmations, providers, the Site URL and the redirect boundary — and fails naming the mismatch.
It needs no credentials: the publishable key it reads out of `src/environments/` already ships in
the bundle, which is what lets `.github/workflows/auth-config.yml` run it **daily**, and on any push
that touches the expectations. Keep the three in step — this table, that script's `EXPECTED` block,
and the dashboard — because a disagreement between them is itself a finding.

Note the script reports **UNMEASURED** separately from a mismatch: one run makes ~13 GETs of
`/auth/v1/verify` and GoTrue budgets that endpoint per window, so two runs a minute apart draw a 429.
That is never reported as drift, and the run retries a project once after 60s before giving up.

Re-measure the full 60-candidate characterisation with
`node audit/probes/archive/auth/2026-08-04-redirect-boundary.mjs` (read-only — an invalid token
consumes nothing and sends no mail). Last run 2026-08-07: unchanged on both projects, GoTrue still
v2.195.0 — re-confirmed the same day by `check:auth` against both projects.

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

## DNS and deliverability (registrar-only)

Records at Squarespace decide whether a confirmation email reaches an inbox **and whether the domain
can receive mail at all**, and they appear in no file here. Same category as the two tables below and
above this one — measured 2026-08-12, asserted daily by **`npm run check:dns`** (public DNS, no
credentials, so it runs in CI beside `check:auth`).

| record | host | value | why |
|---|---|---|---|
| DKIM | `resend._domainkey` | Resend's public key | **The load-bearing one.** It signs `d=itrippy.net`, which is what makes DMARC pass by *alignment* |
| SPF (return path) | `send` | `v=spf1 include:amazonses.com ~all` | Resend's envelope sender, via SES — this is the SPF receivers actually check |
| SPF (apex) | `@` | `v=spf1 include:amazonses.com ~all` | Defensive; nothing sends with an `@itrippy.net` envelope today |
| DMARC | `_dmarc` | `v=DMARC1; p=none; rua=…; fo=1` | The missing piece until 2026-08-11 |
| MX | `@` | `10 mx1.improvmx.com`, `20 mx2.improvmx.com` | **Receiving** (F-270, 2026-08-12). The privacy policy and terms name `privacy@itrippy.net` four times; with no MX, delivery falls back to the apex A record — Netlify's web edge, which speaks no SMTP — so all of it bounced |

**The receiving half is ImprovMX, and two of its decisions must not be undone.**

- **Add no SPF record for it.** SPF authorizes *sending*; forwarding here is receive-only, so the
  include buys nothing — and a domain may publish exactly **one** SPF record, so a second `v=spf1`
  TXT at the apex is a PermError that breaks SPF for everything, the Resend/SES path included. If an
  include were ever needed it goes *inside* the existing string, never beside it.
- **No wildcard alias.** Setup creates `*@itrippy.net`; it was removed in favour of named aliases
  (`privacy@`, `support@`, `legal@`, all to one inbox). The free tier forwards **500/day** and a
  catch-all collects every scraped-address guess aimed at the domain — exhausting the quota stops
  forwarding, which breaks the legal contact address silently.

Squarespace's own forwarding was tried first and **never provisioned**: the rule wrote nothing into
the zone. Judge that class of failure on the **authoritative** nameservers (`nsc1`/`nsc2.squarespacedns.com`) — an authoritative zero is a provisioning failure at the provider, not
propagation lag, and waiting never fixes it.

**DNS presence is not delivery**, which is why F-270 stayed open for a day after MX resolved and was
closed only by a real message seen to arrive. An SMTP `RCPT TO` probe cannot substitute from here:
outbound port 25 has no TCP handshake on this machine (Gmail's MX included), a local block.

**`p=none` is deliberate, not laziness.** It changes no receiver's handling while aggregate reports
accumulate. Tighten to `quarantine` only on evidence that no legitimate sender is failing —
tightening blind risks quarantining the confirmation emails this whole exercise is about.

**The trap worth not rediscovering:** a `rua=` address at a domain you do not control is **refused**
by compliant reporters unless *that* domain publishes `itrippy.net._report._dmarc.<their-domain>`.
So `rua=mailto:you@gmail.com` looks correct, passes every syntax validator, and receives nothing
forever — verified: `itrippy.net._report._dmarc.gmail.com` is NXDOMAIN, while `itrippy.net._report._dmarc.dmarc.postmarkapp.com` returns `v=DMARC1;`. A reporting address that
collects nothing is worse than none, because it reads as evidence of a healthy domain. `check:dns`
resolves that authorization record rather than trusting the address, and both directions were tested
against real domains (netlify.com's dmarcian `rua` is authorized; the same domain pointed at
gmail.com is not).

**And the trap that got through that one (F-278, 2026-08-12).** The published record read
`rua=mailto:rua=mailto:re+…@dmarc.postmarkapp.com` — the scheme duplicated — so reporters addressed a
mailbox literally named `rua=mailto:re+…`, and **zero reports were collected for a day while the daily
check printed `✓ … is authorized` and exited 0**. The old parse stripped the *first* `mailto:` and
took the field after the *first* `@`, which recovers the real, genuinely-authorizing host out of a
broken address — so the authorization lookup passed on its merits and the placeholder guard passed
too. Both watch the host; the defect was entirely in front of the `@`.

Two things follow, both now asserted by `scripts/check-dns.test.mjs`:

- **Validate the shape before trusting the host** — one scheme, one `@`, non-empty local part, dotted
  host, while still accepting RFC 7489 §6.2 size limits (`!10m`) so the guard cannot cry wolf on a
  conforming record.
- **A record at the wrong NAME is invisible to a check that queries the right one.** The correct
  DMARC value was simultaneously live at `_dmarc.itrippy.net.itrippy.net`, because Squarespace's Name
  field is relative to the zone and a fully-qualified entry doubles the suffix. The config was split
  in two, each half broken in the way the other would have fixed, with everything green. `check:dns`
  now asserts nothing is stranded at a double-suffixed twin of any host it expects.

## GitHub Actions configuration (settings-only)

The same class of thing as the Supabase auth table above: it governs what CI may do, it lives in
GitHub's settings rather than any file here, and it can drift with nothing noticing. Measured
2026-08-10 with the command beside each row.

| setting | value | how to read it |
|---|---|---|
| `default_workflow_permissions` | **read** | `gh api repos/nvaline/trippy/actions/permissions/workflow` |
| `can_approve_pull_request_reviews` | false | same call |
| `allowed_actions` | **all** | `gh api repos/nvaline/trippy/actions/permissions` |
| `sha_pinning_required` | false | same call |
| branch protection on `main` | **on** (2026-08-11, F-175) | `gh api repos/nvaline/trippy/branches/main/protection` |

**The workflows no longer depend on the first row**, which is the point of F-191's fix: each
declares `permissions: contents: read` itself, sets `persist-credentials: false` on every checkout,
pins every action to a SHA, and runs `npm ci --ignore-scripts` so no dependency install script
executes in a job holding a credential. `scripts/workflow-permissions.test.mjs` fails if any of
those five properties is dropped.

The live token grant is visible in any run — this is the check worth re-running rather than
trusting the table:

```
gh run view <id> --log | grep -A 6 "GITHUB_TOKEN Permissions"
```

**`main` is protected as of 2026-08-11, and CI is no longer advisory** — the GitHub Pro upgrade
removed the blocker this line described for weeks. The shape, and why each part is what it is:

- **Required checks: `verify` and `timezone-check`** — CI's two jobs, and *only* those. `check`
  (auth-config) and `probe` (uptime) are scheduled workflows that do not run on pull requests, so
  requiring them would leave every PR waiting forever on a check that never arrives.
- **`required_approving_review_count: 0`**, deliberately, not an oversight. GitHub does not let you
  approve your own pull request, so on a solo repo any non-zero count is a deadlock rather than a
  safeguard. The gate here is CI, not a second person.
- **`enforce_admins: true`** — it applies to the owner. That is the point, and it is also the
  failure mode to know about: if CI is broken or GitHub Actions is down, **nothing merges**, and the
  escape hatch is to turn that flag off deliberately rather than to discover it during an incident.
- **`strict: true`** (branch must be current) and **linear history**, so "green separately, broken
  together" cannot land. Force-pushes and deletion are off.

Verified by attempting it: a direct push to `main` is refused with *"protected branch hook
declined — 2 of 2 required status checks are expected"*.

**What this does NOT close:** Netlify still builds whatever reaches `main` without consulting
Actions. The gate now works because a red CI run stops the *merge* that would put the commit there —
not because Netlify learned to care. A commit that reaches `main` by any other route still deploys.

## Auditing

Thirteen read-only audit agents in `.claude/agents/`, each owning one lane. Invoke the one that
matches the question; `trippy-security-auditor` and `trippy-auditor` together are the closest thing
to "the audit", since they own the probe-backed core between them. **Three** have a subject outside
the code and are the three directed to use web research — `trippy-marketing-auditor` (how users
arrive) and `trippy-monetization-auditor` (how revenue does), both added 2026-08-08, and
`trippy-playstore-auditor` (what Google Play would demand), added 2026-08-11. All three still bind
to the conventions file and the shared ledger (lanes `marketing`, `monetization`, `playstore`) like
the rest.

**`trippy-playstore-auditor` audits a channel that does not exist yet**, which is the whole
difficulty of its lane: there is no Android project, no manifest and no decision on record that
trippy is going to a store. So its agent file spends its severity section insisting that a missing
store artifact is **not** a defect in a working web app — grading one HIGH would corrupt a severity
scale twelve other lanes share. Most of its output is `INFO` by design. It also inherits
`docs/mobile-evaluation.md` as prior art and is told, in as many words, that the document's *status*
claims are stale (it lists F-243, F-140 and F-147 as blocking; all three are fixed) while its
reasoning is still sound.

All run on Opus except **`trippy-security-auditor`, which is pinned to Fable 5** (`model: fable` in
its frontmatter) — deliberate, because that lane is the deepest and most adversarial of the thirteen.
**`trippy-playstore-auditor` is pinned to Fable 5 too**, at the owner's instruction.
Don't "fix" that line to match the others.

Each agent's lane is its `description:` frontmatter in `.claude/agents/` — the session is handed
that roster automatically, so it is not restated here.

Three documents support them, plus two narrative directories — `audit/README.md` is the entry point
and maps the rest:

- **`audit/AUDITOR-CONVENTIONS.md`** — the shared contract: the roster, operating rules, confidence
  labels, severity scale, and the report format. Agent files own *what* to look for; this owns
  *how*, so a convention changes in one place.
- **`audit/ACCEPTED.md`** — deliberate tradeoffs no auditor may re-report. Each entry's `Scope:` line
  matters: an entry can accept an *omission* without accepting its *consequence*.
- **`audit/FINDINGS.md`** — the cross-round ledger, shared by all thirteen with one `F-nnn` space. Every
  finding ever reported, with a stable id and a status. Reports are snapshots; this is the memory,
  and every run updates it. Since **2026-08-07 it is an index and nothing else**: one table, one row
  per finding. The narrative moved to `audit/rounds/<date>.md` (what a round concluded) and
  `audit/fixes/<date>.md` (how a fix went), because the file had reached 4,687 lines / ~111k tokens —
  of which 3,149 were prose — and `AUDITOR-CONVENTIONS.md` rule 6 tells every lane to read it
  before starting. That instruction was no longer possible to follow, which meant duplicate detection
  was degrading silently. **Status may appear only in the index**; `check-ledger.mjs` fails if a
  canonical row shows up in a narrative file, and that invariant is what made moving the prose safe.

The lane split happened 2026-08-03; rounds 1–4 were a single eight-dimension agent, which is why
their rows carry `auditor` in the `Lane` column rather than a specific lane.

```
npm run audit:probe            # baseline RLS suite — dev only, always
npm run audit:e2e:account-deletion  # account deletion, on an account it creates and destroys (F-243)
npm run audit:probe:security   # the 2026-08-05 security fixes (F-185/186/187)
npm run audit:probe:edit       # update_experience — the edit-experience RPC (F-142)
npm run audit:probe:itinerary-edit  # itinerary item edit: pinned columns + chat rewrite (F-145)
npm run audit:e2e:edit-permissions  # 3 accounts: a member who is not the creator cannot edit
npm run audit:e2e:notifications # 2 accounts: notification triggers, and the cascade guard
npm run audit:e2e:member-removal # 3 accounts: removal is recorded and blocks the token rejoin (F-190)
npm run audit:e2e:role-management # 3 accounts: member↔admin roles + ownership transfer (F-144)
npm run monitors:setup:dry     # UptimeRobot monitors, printed without calling anything
npm run audit:check-ledger     # validates the index + audit/rounds/ + audit/fixes/; also in CI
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
(**F-215**; see the **`db-backup`** skill). Before recording that a tool cannot run, try running it.

**Probed 2026-08-09: baseline 41/41, `client-reports-ceiling.mjs` 8/8, `client-reports.mjs`
10/10.** The three data skips that stood since the 2026-08-05 restore rehearsals (the honest
number was "38/41 with 3 data skips" from 2026-08-06 until this run) are closed: dev was re-seeded
via psql — `supabase_migrations.seed_files` cleared, `db:seed` re-run with the trust marker
present — and the ceiling/sec20 probe rows deleted from dev `client_reports` (11 organic rows
remain). The dashboard-SQL-editor dependency for re-seeding is gone; psql with
`SUPABASE_DB_PASSWORD_DEV` covers it.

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
copy now maps `DEV_USER_{1,2,3}_*` to **dev4/dev5/dev6**, and since 2026-08-09 holds both DB
passwords and the production service-role key, so `db:check-live` and `db:backup` run from here.
Still absent: the dev service-role key.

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
