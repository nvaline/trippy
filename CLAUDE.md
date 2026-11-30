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
`audit/ACCEPTED.md`), a **calendar** view, a **friends** graph, four **themes** including
"trippy", and a read-only **demo mode** (2026-08-27, `docs/areas/demo.md`). Maps used to sit in the deferred list above, which quietly told the feature auditor not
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
npm run state            # re-measure docs/STATE.md (runs the real suite and a real build)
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

**Native Android/iOS apps.** Evaluated 2026-08-04 in `docs/mobile-evaluation.md`; the
recommendation is a sequence, not a decision — PWA first, then Capacitor once store presence is
wanted, and **not** a NativeScript return or a React Native rewrite, because 21 templates and 492
Tailwind attributes now exist that did not when this repo pivoted away from NativeScript.

Each store road has its own tracked plan, deliberately **outside** the audit ledger:
`docs/play-store-roadmap.md` (`PS-nn`) and `docs/app-store-roadmap.md` (`AS-nn`). Their shapes are
opposite, which is worth knowing without opening either: **Play is calendar-dominated** (12 testers
opted in for 14 continuous days before production access, so recruiting starts before any build
work matters), while **Apple is engineering-dominated** (no tester gate, but guideline 4.2 rejects
repackaged websites and 1.2 requires user blocking unconditionally for UGC — both now built).

Four things that affect work happening now:

- **The prerequisites are already in place and inert.** `itrippy.net` serves the app, and
  `public/_headers` carries the `/.well-known/apple-app-site-association` content-type rule
  universal links need. Auth emails land on the live domain, which is the deep-link entry point a
  future app will claim.
- **Offline is the one large addition still missing.** Push delivery shipped 2026-08-15 (web
  channel) and the service worker exists with **no fetch handler**, deliberately — adding one is
  where offline and the stale-chunk recovery start deciding the same question. See
  `docs/areas/edge-functions.md`.
- **F-265 is the open mobile-media risk**: an uploader-side decode gate cannot prove a viewer-side
  decode, so an iPhone HEVC `.mov` can upload cleanly and be a dead player for part of the group.
- **A bundled client breaks the client-deploys-with-the-database assumption** (AS-23). The brake is
  `client_requirements`; see the additive-first rule in the tripwires below.
## Open decisions

- **Payment provider integrations** — deep-links shipped 2026-08-03 (`src/app/experiences/expenses/payment-links.ts`); still **no** direct payment API integration, since each provider's policies/APIs vary and trippy deliberately handles no funds and no credentials. See the payment-link entry in `audit/ACCEPTED.md` for what leaves the app.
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
2. the affected note in `docs/areas/` — **rewritten in place**, never appended;
3. `npm run state`, regenerating **`docs/STATE.md`**: spec and script-test counts, bundle size,
   migration and index counts, ledger findings and parity, each naming the command that measured
   it and the machine it ran on;
4. **this file only if a new cross-cutting invariant was learned** — one or two lines, with a
   build-log pointer. A feature shipping is not by itself a reason to edit `CLAUDE.md`.

**No measurement belongs in this file**, and `scripts/claude-md-size.test.mjs` rejects one: spec
counts, bundle sizes, migration leads and check-live readings are stale within a commit. The
retired policy that used to say so in prose went unenforced for weeks, which is the difference a
guard makes.

That is the whole mechanism: append-only growth goes to a file nothing loads, and every file that
IS loaded is rewritten in place, so its size tracks the app's current shape rather than its history.

**Open the build log** for why a screen is shaped the way it is, what a feature deliberately does
not do, or what an operational change cost. Its index is keyword-searchable, and the redesigned
screens carry their handoff ids (6a, 1d, 1i, 1f then 3a, 1g, 5a/5b/4g, 11a/11b, 12a).

**Its cross-cutting lessons are promoted into House rules below (CM-03).** What stays in the log
is the per-feature reasoning and the evidence — open it when a House rule sends you there, or when
you are touching a surface `docs/areas/` does not cover yet.

**Read before touching the thing it covers.** Each area note is rewritten in place, so it
describes the code as it stands rather than how it got there.

| read first | covers |
|---|---|
| `docs/areas/dashboard.md` | home screen, experience shell and bottom bar, roster freshness |
| `docs/areas/timeline-media.md` | uploads, the media bucket, signed URLs, stored bytes, covers |
| `docs/areas/photo-viewer.md` | the immersive viewer and its vertical pager |
| `docs/areas/expenses.md` | split math, settle-up, the add sheet, payment handover |
| `docs/areas/itinerary.md` | agenda + calendar, RSVPs, calendar export, the public feed |
| `docs/areas/chat.md` | messages, deletion, reactions, event cards, the composer |
| `docs/areas/activity.md` | notifications, the Activity screen, the dashboard badge |
| `docs/areas/shopping.md` | lists, quantities, assignment, Shop mode |
| `docs/areas/travel-plans.md` | the travel board, seats and nudges |
| `docs/areas/profile-identity.md` | names, handles, security, blocking, deletion, roles |
| `docs/areas/edge-functions.md` | the five functions, caller shapes, secrets, the cron path |
| `docs/areas/demo.md` | the read-only demo account and its seeder |
| `docs/areas/auth-boundary.md` | the auth URL config, redirect boundary, F-134 |
| `docs/areas/password-policy.md` | passwords, HIBP, auth rate limits |
| `docs/areas/dns-deliverability.md` | DNS, DMARC, mail that is not arriving |
| `docs/areas/auditing.md` | the audit lanes, the ledger, writing a probe |
| the **`deploy`** skill | Netlify, CSP, headers, the registrar |
| the **`db-migrations`** skill | schema, policies, migrations, generated types |
| the **`db-backup`** skill | backups and restores |
| the **`angular-specs`** skill | writing a spec, or deciding whether a red run is real |
| the **`guards`** skill | writing or fixing a `scripts/*.test.mjs` invariant |
| the **`probes`** skill | proving a policy, grant, trigger or function boundary |
| the **`design-handoff`** skill | building a screen from a `design/` handoff |

## House rules

The invariants that apply whatever you are touching. Every one was learned expensively, and the
story is in `docs/build-log/2026-08.md` — reach it through the index (`docs/build-log/README.md`)
by topic, or by the `F-nnn` id where one is given. **These are paraphrases, not quotations**, so
searching a rule's own wording often will not hit. Per-feature rationale lives in `docs/areas/`.

**Schema, policies, ordering**

- **The migration reaches production before the client does** (F-146). A client deployed first calls RPCs
  and reads columns that do not exist yet; the reverse only trails, which is the safe direction.
- **An email template that points at a client route switches only after that route is live on
  production** — the inverse of the rule above. A template pointing at a route that is not
  deployed sends every new link to the `**` redirect with its token dropped (2026-08-27,
  `/auth/confirm`; build log). Templates are dashboard-only and `check:auth` cannot see them.
- **One realtime binding on an unpublished table silences the ENTIRE channel** (F-286), while
  `subscribe()` still reports `SUBSCRIBED`. Every bound table needs an `alter publication
  supabase_realtime add table` in `schema.sql`; a guard enforces it.
- **A subquery inside a policy is subject to the referenced table's RLS** — use a `security
  definer` helper, or you rebuild the dependency one level down.
- **A definer function never passes through a policy** (F-193), so a membership check inside it is
  the entire boundary. Omit it and any signed-in user reaches every row.
- **Only a trigger reaches inside a definer function.** A per-caller refusal in a policy clause
  leaves every `security definer` write path open — `deny_demo_writes` is a BEFORE trigger on every
  table for that reason (build log 2026-08-27).
- **Revoking EXECUTE does not stop a trigger firing** — Postgres checks it at CREATE time.
- **`db:check-live` sees columns, policies and indexes, never grants.** Prove a grant with
  `has_function_privilege`/`has_table_privilege` read directly against both projects.
- **A migration runs on every project**, so anything project-specific inside one is a bug waiting
  for the second project. Read per-project values from `vault`.

**Guards (`scripts/*.test.mjs`)**

- **Strip comments before reading source.** Seven guards have now failed on a paragraph that
  *explained* the thing they count. Replace comments with newlines so line numbers stay true.
- **Guard the guard** — assert the parse still finds what obviously exists. Broken toward finding
  nothing it demands nothing and passes forever. Copy `policyless-tables.test.mjs`, which has one.
- **Prefer a biconditional to a ban.** A guard forbidding a word inverts into a guard against
  telling the truth on the day that feature ships.
- **Derive the set from the source of truth**, never from a list somebody remembered.
- **An exemption needs a ceiling, a reason, and a test that retires it.** Exempt has already meant
  unbounded here. Never cap coverage silently — print what was dropped.

**Specs and mutation**

- **Run the mutation even when you are sure which specs cover it.** It has found holes in code
  that looked obviously covered.
- **Mutate from a committed tree, or the revert is a deletion.**
- **Anchor a mutation on a UNIQUE string, and watch the WHOLE suite.** A shared anchor edits the
  first occurrence — which was a different function — and a failure filter narrowed to one describe
  hides the collateral. Both let a mutation report "unguarded" when the real problem was the runner.
- **Assert each replacement individually, and normalise line endings first.** CRLF here and LF on
  the Mac, so an `\n` pattern silently no-ops on half a batch while the batch reports success.
- **A mutation must still typecheck** — one that breaks narrowing fails the build and runs nothing.
- **An assertion is worthless if any path other than the one under test can satisfy it.** Reset
  spies immediately before the act: measure the press, not the lifetime.
- **A property guaranteed by two independent paths is invisible to a spec watching only their
  shared effect.** Split it, or deleting either path stays green.
- **A store gaining a member breaks distant suites** (F-285). Add the factory to `store-stubs.ts` instead
  of hand-writing `useValue`, and never let a spec build a real Supabase client — its timers hang
  every `whenStable`.
- **NgModel writes a changed bound value to the DOM one microtask late.** `whenStable` first, or
  the DOM reads exactly as though the feature never ran.

**Probes and harnesses**

- **A probe whose setup step failed will often still satisfy its own assertion.** Verify setup and
  cleanup by re-read: RLS filters a delete to zero rows and reports success.
- **Stage a throwaway trip, never the seeded one** — some writes cannot be undone.
- **Before recording that a tool cannot run, try running it.** A note here once said the probe
  suite could not run for want of a credential that was present the whole time; three findings were
  closed on a code reading while the suite that would have settled them sat unrun.
- **Only the live database proves a policy.** A file-level mutation proves nothing; for an Edge
  Function boundary, mutate and redeploy the artifact itself.
- **Verify the harness before believing what it says about the product.** A timeout, a race or a
  stale cache reads exactly like the defect you are hunting.
- **This automation surface cannot verify anything rAF-driven** — smooth scrolling and animation
  callbacks never advance, because the tab renders occluded. It also hangs on a real OS file
  dialog. Substitute deliberately, and record what went unverified.

**Saying true things to the user**

- **Explain, never disable silently** (F-106). A dead control tells nobody why; withdraw or caption it.
- **Loud only when there is nothing trustworthy to show.** A re-read keeps what is on screen; a
  first load and a retry after failure are loud.
- **Re-read before setting the message** (F-287), never after — the loader clears the same signal.
- **One refusal at a time** (F-240), beside the thing that refused.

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
- **Deploy a function before the migration that widens a verdict it reads** — `receipt-scan`
  treated the meter's new `'demo'` as pass-through and reached OpenAI on dev (build log 2026-08-27).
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
is exactly what F-118 was. The evidence behind every claim below, the measurement technique and the
rollout history are in `docs/areas/auth-boundary.md`.

| | Site URL | Redirect URLs | new signups | confirm email | SMTP | secure password change | JWT expiry |
|---|---|---|---|---|---|---|---|
| production `mbbgexgpxcljjukjkgav` | `https://itrippy.net` | `https://itrippy.net/**` | **off** (portfolio, 2026-11-30) | on | **Resend** (`no-reply@itrippy.net`) | on (2026-08-03, **not re-verified**) | 3600s (assumed) |
| dev `iyajwrexifaeqqnkepvy` | `http://localhost:4200` | `http://localhost:4200/` | on | **off** | built-in (shared) | **on** (dashboard, 2026-08-07) | **3600s** (probed) |

**This table is asserted, not just written down (F-179).** `npm run check:auth` measures every row
against both live projects and fails naming the mismatch. It needs no credentials — the publishable
key it reads out of `src/environments/` already ships in the bundle — which is what lets
`.github/workflows/auth-config.yml` run it **daily**. Keep three things in step: this table, that
script's `EXPECTED` block, and the dashboard; a disagreement between them is itself a finding.

**The last two columns are not covered by it** — `/auth/v1/settings` does not expose them, so both
are dashboard looks, and production's row is the one carrying unverified claims.

**The rule GoTrue actually applies**, measured rather than assumed:

1. Any *path* on the Site URL's **exact scheme+host+port** is accepted, regardless of the Redirect
   URLs list. Same host on another port, or the same origin on another scheme, is rejected.
2. The Redirect URLs list governs *other* origins.
3. **Any loopback IP literal is accepted regardless of either** — all of `127.0.0.0/8` and `::1`,
   on any scheme, port and path, on both projects. So an allow-list does not mean "Site URL only";
   it means "Site URL plus all of loopback". Non-loopback lookalikes are correctly rejected.
4. **`localhost` by name** is admitted at any port *only* when the Site URL's host is `localhost`,
   and only on the Site URL's scheme. This is the entire dev/production difference — not drift.

Rule 3 is **F-134**, re-graded HIGH on 2026-08-04 once production had real users, and **accepted
2026-08-07**: it is upstream behaviour with no configuration field gating it, so nothing in this
repo can change it. Read `audit/ACCEPTED.md` and `docs/areas/auth-boundary.md` before proposing a
fix — in particular, **`flowType: 'pkce'` is not one**, and must not be mistaken for one.

The rule when adding entries: **exact origin plus a path wildcard** — `https://example.com/**`.
Never a bare wildcard, and never a wildcard in the host. A too-broad entry is what would make
`safeReturnUrl` (`src/app/auth/return-url.ts`) the only thing standing between a crafted
`/login?returnUrl=…` link and a leaked auth token.

**Password quality and rate limiting are not settings here** (both are Pro-tier or absent), so both
are ours: HaveIBeenPwned from all three password paths, over a dynamically-imported local list of
5,727 common passwords, **both failing open**. Sign-in allows 30 per 5 minutes per IP — left loose
deliberately, because a trip onboarding together shares one IP — while **email sending is 30 per
hour, project-wide**, which is the limit that bites first and fails *silently*.
`docs/areas/password-policy.md` has the reasoning and the traps.

## DNS and deliverability (registrar-only)

Records at Squarespace decide whether a confirmation email reaches an inbox **and whether the domain
can receive mail at all**, and they appear in no file here. Same category as the auth table above —
measured 2026-08-12, asserted daily by **`npm run check:dns`** (public DNS, no credentials, so it
runs in CI beside `check:auth`). Reasoning and the two traps that got through a green check are in
`docs/areas/dns-deliverability.md`.

| record | host | value | why |
|---|---|---|---|
| DKIM | `resend._domainkey` | Resend's public key | **The load-bearing one.** It signs `d=itrippy.net`, which is what makes DMARC pass by *alignment* |
| SPF (return path) | `send` | `v=spf1 include:amazonses.com ~all` | Resend's envelope sender, via SES — this is the SPF receivers actually check |
| MX (return path) | `send` | `10 feedback-smtp.us-east-1.amazonses.com` | The third record Resend verifies: where bounces and complaints go. **Vanished ~2026-08-11, unasserted for 16 days with `check:dns` green** (F-333); section 2b asserts it now |
| SPF (apex) | `@` | `v=spf1 include:amazonses.com ~all` | Defensive; nothing sends with an `@itrippy.net` envelope today |
| DMARC | `_dmarc` | `v=DMARC1; p=none; rua=…; fo=1` | `p=none` is deliberate while reports accumulate |
| MX | `@` | `10 mx1.improvmx.com`, `20 mx2.improvmx.com` | **Receiving** (F-270). The privacy policy and terms name `privacy@itrippy.net` four times; with no MX, delivery falls back to the apex A record — Netlify's web edge, which speaks no SMTP — so all of it bounced |

Three rules that a well-meaning edit would break:

- **Add no second SPF record.** A domain may publish exactly one; a second `v=spf1` TXT at the apex
  is a PermError that breaks SPF for everything, the Resend/SES path included. ImprovMX needs none —
  forwarding is receive-only.
- **No wildcard alias.** Named aliases only. A catch-all collects every scraped-address guess and
  exhausts the 500/day free tier, which breaks the legal contact address silently.
- **DNS presence is not delivery.** F-270 stayed open a day after MX resolved and closed only on a
  real message seen to arrive; F-168 closed only when a human sent mail to Gmail and Outlook. No
  amount of green DNS tells you an inbox was reached, and port 25 is blocked from this machine.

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

Thirteen read-only agents in `.claude/agents/`, one lane each, sharing one `F-nnn` id space. Invoke
the one matching the question; each lane is its own `description:` frontmatter, which the session is
handed automatically. `trippy-security-auditor` and `trippy-auditor` together are the closest thing
to "the audit". `docs/areas/auditing.md` covers the roster's quirks (two lanes are pinned to Fable 5
deliberately — do not "fix" that), the ledger's history, and the dev accounts.

- **`audit/AUDITOR-CONVENTIONS.md`** — the shared contract: operating rules, confidence labels,
  severity scale, report format. Agent files own *what* to look for; this owns *how*.
- **`audit/ACCEPTED.md`** — deliberate tradeoffs no auditor may re-report. Each entry's `Scope:`
  line matters: an entry can accept an *omission* without accepting its *consequence*.
- **`audit/FINDINGS.md`** — the cross-round ledger, an index and nothing else since 2026-08-07.
  **Status may appear only there**; narrative lives in `audit/rounds/` and `audit/fixes/`, and
  `check-ledger.mjs` enforces the split. Reports are snapshots; this is the memory.

```
npm run audit:probe            # baseline RLS suite — dev only, always
npm run audit:e2e:account-deletion  # account deletion, on an account it creates and destroys (F-243)
npm run audit:e2e:edit-permissions  # 3 accounts: a member who is not the creator cannot edit
npm run audit:e2e:notifications # 2 accounts: notification triggers, and the cascade guard
npm run audit:e2e:role-management # 3 accounts: member↔admin roles + ownership transfer (F-144)
npm run audit:e2e:demo         # the demo account cannot write — every kind attempted, re-read
npm run audit:check-ledger     # validates the index + audit/rounds/ + audit/fixes/; also in CI
```

`package.json` is the complete list — the `audit:*` family is larger than this.

**Probes attempt writes that policies should refuse**, because reading a policy is not enough to
know what it permits: a `FOR ALL` policy with no `WITH CHECK` reads like it restricts writes and
pins nothing, and an unqualified `name` inside a policy subquery silently resolves to the wrong
table's column. Both shipped here; both were caught only by attempting the write.

Three rules for writing one:

- **Dev only, enforced rather than trusted** — `scripts/audit-probe.mjs` hard-codes the URL and key,
  and a `SUPABASE_URL` pointing elsewhere aborts the run. Probes sign in with the publishable key as
  a real user, never a service-role key, since RLS is the thing being tested.
- **PostgREST returns 204 for an `update` RLS filtered to zero rows**, so a probe asserting "this is
  denied" must re-read the row to tell denial apart from a silent overwrite.
- **Eight dev accounts exist** and three is the threshold that matters: two prove "a friend may, a
  stranger may not", but only a third proves a *non-member who is a friend* still cannot reach in.
  `DEV_USER_n` names **different accounts on each machine** — run `node scripts/whereami.mjs`.
