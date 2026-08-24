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
npm run build-log:index  # regenerate docs/build-log/README.md after appending an entry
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

## Where the history lives

**Do not append feature entries to this file.** Everything trippy has shipped — the reasoning,
the traps, the measurements — lives in `docs/build-log/YYYY-MM.md`, append-only and indexed by
`docs/build-log/README.md`. It is deliberately not loaded into every session.

This file reached **263,773 chars (~66k tokens per session, on both machines)** by growing about
**20k chars a day**, at which point the harness stopped guaranteeing it was read at all. 77% of
it was one chronological log. `docs/claude-md-restructure.md` is the plan that moved it out and
the convention that keeps it out; `scripts/claude-md-size.test.mjs` enforces the result.

**When a feature ships, write:**

1. the entry → `docs/build-log/YYYY-MM.md` (append, full length, exactly as entries read today),
   then `npm run build-log:index`;
2. the affected area note → `docs/areas/<area>.md`, **rewritten in place**, never appended
   (CM-04 writes these; until it lands, the build log is the only home);
3. **this file only if a new cross-cutting invariant was learned** — one or two lines, with a
   build-log date pointer. A feature shipping is not by itself a reason to edit `CLAUDE.md`.

CM-06 adds a fourth step — `npm run state`, regenerating a measured-state file — which is why no
measurement belongs here even now. `scripts/claude-md-size.test.mjs` already rejects spec counts,
bundle sizes, migration leads and check-live readings: they are stale within a commit, and the
retired policy that used to say so in prose went unenforced for weeks.

That is the whole mechanism: append-only growth goes to a file nothing loads, and every file that
IS loaded is rewritten in place, so its size tracks the app's current shape rather than its history.

**Open the build log** for why a screen is shaped the way it is, what a feature deliberately does
not do, or what an operational change cost. Its index is keyword-searchable, and the redesigned
screens carry their handoff ids (6a, 1d, 1i, 1f then 3a, 1g, 5a/5b/4g, 11a/11b, 12a).

**Its cross-cutting lessons are promoted into House rules below (CM-03).** What stays in the log
is the per-feature reasoning and the evidence — open it when a House rule sends you there, or when
you are touching a surface `docs/areas/` does not cover yet.

## House rules

The invariants that apply whatever you are touching. Every one was learned expensively; the entry
that earned it is in `docs/build-log/2026-08.md`, and the **bold phrase is the search key**.
Per-feature rationale lives in `docs/areas/`.

**Schema, policies, ordering**

- **The migration reaches production before the client does.** A client deployed first calls RPCs
  and reads columns that do not exist yet; the reverse only trails, which is the safe direction.
- **One realtime binding on an unpublished table silences the ENTIRE channel**, while
  `subscribe()` still reports `SUBSCRIBED`. Every bound table needs an `alter publication
  supabase_realtime add table` in `schema.sql`; a guard enforces it.
- **A subquery inside a policy is subject to the referenced table's RLS** — use a `security
  definer` helper, or you rebuild the dependency one level down.
- **A definer function never passes through a policy**, so a membership check written inside it is
  the entire boundary. Omit it and any signed-in user reaches every row.
- **Revoking EXECUTE does not stop a trigger firing** — Postgres checks it at CREATE time.
- **`db:check-live` sees columns, policies and indexes, never grants.** Prove a grant with
  `has_function_privilege`/`has_table_privilege` read directly against both projects.
- **A migration runs on every project**, so anything project-specific inside one is a bug waiting
  for the second project. Read per-project values from `vault`.

**Guards (`scripts/*.test.mjs`)**

- **Strip comments before reading source.** Seven guards have now failed on a paragraph that
  *explained* the thing they count. Replace comments with newlines so line numbers stay true.
- **Guard the guard** — assert the parse still finds what obviously exists. Broken toward finding
  nothing it demands nothing and passes forever. Four guards already carry the test; copy one.
- **Prefer a biconditional to a ban.** A guard forbidding a word inverts into a guard against
  telling the truth on the day that feature ships.
- **Derive the set from the source of truth**, never from a list somebody remembered.
- **An exemption needs a ceiling, a reason, and a test that retires it.** Exempt has already meant
  unbounded here. Never cap coverage silently — print what was dropped.

**Specs and mutation**

- **Run the mutation even when you are sure which specs cover it.** It has found holes in code
  that looked obviously covered.
- **Mutate from a committed tree, or the revert is a deletion.**
- **Assert each replacement individually, and normalise line endings first.** CRLF here and LF on
  the Mac, so an `\n` pattern silently no-ops on half a batch while the batch reports success.
- **A mutation must still typecheck** — one that breaks narrowing fails the build and runs nothing.
- **An assertion is worthless if any path other than the one under test can satisfy it.** Reset
  spies immediately before the act: measure the press, not the lifetime.
- **A property guaranteed by two independent paths is invisible to a spec watching only their
  shared effect.** Split it, or deleting either path stays green.
- **A store gaining a member breaks distant suites.** Add the factory to `store-stubs.ts` instead
  of hand-writing `useValue`, and never let a spec build a real Supabase client — its timers hang
  every `whenStable`.
- **NgModel writes a changed bound value to the DOM one microtask late.** `whenStable` first, or
  the DOM reads exactly as though the feature never ran.

**Probes and harnesses**

- **A probe whose setup step failed will often still satisfy its own assertion.** Verify setup and
  cleanup by re-read: RLS filters a delete to zero rows and reports success.
- **Stage a throwaway trip, never the seeded one** — some writes cannot be undone.
- **Only the live database proves a policy.** A file-level mutation proves nothing; for an Edge
  Function boundary, mutate and redeploy the artifact itself.
- **Verify the harness before believing what it says about the product.** A timeout, a race or a
  stale cache reads exactly like the defect you are hunting.
- **This automation surface cannot verify anything rAF-driven** — smooth scrolling and animation
  callbacks never advance, because the tab renders occluded. It also hangs on a real OS file
  dialog. Substitute deliberately, and record what went unverified.

**Saying true things to the user**

- **Explain, never disable silently.** A dead control tells nobody why; withdraw it or caption it.
- **Loud only when there is nothing trustworthy to show.** A re-read keeps what is on screen; a
  first load and a retry after failure are loud.
- **Re-read before setting the message**, never after — the loader clears the same signal.
- **One refusal at a time**, beside the thing that refused.

**Process**

- **`lint | tail` exits with tail's code**, so a commit chained onto it lands over a lint error.
  Twice so far.
- **A heredoc script that aborts does not stop the next command in the chain** — conflict
  markers reached a commit that way. Chain on its exit code, or verify the file after.
- **Stage what you wrote.** `git add -A` has swept the owner's untracked files into a commit.
- **Retarget every dependent PR to `main` before merging its base** — a squash merge deletes the
  base branch and closes the stacked PR unreopenably.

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
