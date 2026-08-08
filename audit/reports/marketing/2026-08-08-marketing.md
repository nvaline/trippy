# trippy marketing audit — 2026-08-08

**Auditor:** trippy-marketing-auditor · **Mode:** full (first round in this lane — no prior report to delta against)
**Commit:** `a559361` + the uncommitted F-181 working-tree fix · **Live site:** frozen at `main@304ecf4`, serving `main-PNUMAR2U.js` (re-confirmed by `curl` this run)
**Verified by execution:** `curl` against the live origin (six crawler user-agents, five well-known paths, response headers); a logged-out walk of HEAD's pre-signup screens in Chrome via a fresh origin (`ng serve --port 4300`, empty `localStorage`); Apple's public App Store search API; five competitor pages fetched; repo-wide greps for analytics, manifest and social-meta tags; `npm run audit:check-ledger`.

## Summary

trippy has exactly one acquisition channel — the invite — and the two surfaces that channel depends on
are both empty. A shared `/join/:token` link unfurls into a bare URL and the word "trippy" in every
chat client (measured: 1,666 bytes, zero Open Graph tags, six crawler user-agents), and when a stranger
taps it they are sent to a page headed **"Sign in — Welcome back, enter your details"** that never
mentions the invitation, the experience or the person who sent it. Fix the invitee's landing surface
first; nothing else in this lane is worth doing before it, because invitees are the only strangers
currently arriving.

Two other measured facts frame everything else. **Nothing is instrumented** — the live CSP's
`connect-src` names only the two Supabase projects and Nominatim, and the published privacy policy
commits to "no analytics" — so no acquisition question has an answer, including whether the fix above
worked. And **the name is not available in its own category**: Apple's own search API returns 24 apps
for "trippy" on 2026-08-08, of which two are named Trippy in the *Travel* category, one is a
psychedelic-substance journal, and the majority are visual-effect and psychedelic apps; four live web
products named Trippy occupy group-travel positioning, one of them almost exactly trippy's. That is
strategy, filed `INFO`, but it is the ceiling on the search and store channels regardless of what is
built.

**A note on the freeze, because it changes what a stranger sees today.** The live welcome screen is
`304ecf4`'s: its third of three promises is *"Keep trip documents in one place"* — a feature cut
2026-08-02 whose table was dropped — and its primary CTA, "Get Started", navigates a brand-new visitor
to the sign-in form. Both are **F-094**, already `fixed` at HEAD, and the gap is **F-213**. I have not
re-filed them; they are the single loudest reason to want the freeze lifted from this lane's point of
view. Every finding below states which surface it refers to, and the four that matter most
(`src/index.html`, `join.component.*`, `auth.guard.ts`, the login screen's shape) are **byte-identical
at `304ecf4` and HEAD**, so they are not freeze artifacts.

## Verification run

Live origin, `2026-08-08`:

```
$ curl -sI https://itrippy.net/ | grep -i 'content-length\|^connect\|content-security'
content-security-policy: … connect-src 'self'
  https://mbbgexgpxcljjukjkgav.supabase.co wss://mbbgexgpxcljjukjkgav.supabase.co
  https://iyajwrexifaeqqnkepvy.supabase.co wss://iyajwrexifaeqqnkepvy.supabase.co
  https://nominatim.openstreetmap.org; … manifest-src 'self'; worker-src 'self'
content-length: 1666
```

The whole descriptive content of that 1,666-byte document is `<title>trippy</title>`.

Crawler user-agents against a share link — every one of them, the same empty shell:

```
$ for ua in facebookexternalhit/1.1 Twitterbot/1.0 "Slackbot-LinkExpanding 1.0" \
            WhatsApp/2.23 Discordbot/2.0 Googlebot/2.1; do … done
facebookexternalhit/1.1      200 1666b 0 og-tags
Twitterbot/1.0               200 1666b 0 og-tags
Slackbot-LinkExpanding 1.0   200 1666b 0 og-tags
WhatsApp/2.23                200 1666b 0 og-tags
Discordbot/2.0               200 1666b 0 og-tags
Googlebot/2.1                200 1666b 0 og-tags
```

Crawler-contract paths, all answered by `_redirects`' catch-all:

```
robots.txt               200 text/html; charset=UTF-8 1666
sitemap.xml              200 text/html; charset=UTF-8 1666
manifest.webmanifest     200 text/html; charset=UTF-8 1666
favicon.ico              200 text/html; charset=UTF-8 1666
/join/9f3c1a2b-…         200 1666       (byte-identical to GET /)
```

Repo-wide, HEAD:

```
$ grep -rniE "og:|twitter:|meta name=\"description\"" src/ public/     → no matches
$ grep -rniE "analytics|gtag|plausible|posthog|umami|mixpanel|matomo" src/
  src/app/legal/privacy.component.html:38: … We run no analytics, no advertising, and no tracking cookies.
$ grep -rn "navigator.share" src/                                     → NONE
$ git log --oneline 304ecf4..HEAD -- src/index.html public/            → (empty)
```

The logged-out walk ran on `http://localhost:4300` — a distinct origin from the two sessions already
live in this browser (`https://itrippy.net`, `http://localhost:4200`), so `localStorage` was empty and
the walk was a genuine first-time visitor. **No production session was touched, no account created and
no row written anywhere** — the one thing this lane must never do.

**Not verified:** phone-width pixel measurements. `resize_window` reported success but screenshots
stayed 1419×840, so every claim below is about copy, structure and hierarchy, which are
width-independent. Responsive craft on these screens is the UX lane's and is already covered
(F-105, F-230, both `fixed`). Also not verified: Google Play listings and Apple's live listing pages —
both refused direct fetch (`404`), and one App Store URL a search result asserted
(`trippy-travel-manager/id6448928998`) genuinely 404s in a real browser, so I dropped it rather than
cite it. The App Store claims below rest on Apple's `itunes.apple.com/search` JSON, which did answer.

## Findings

### HIGH

#### H1. The invite is the only growth loop, and it has no pre-signup surface — every stranger it delivers lands on "Welcome back" · F-245

- **Where:** `src/app/app.routes.ts:59-63` (`path: 'join/:token'`, `canActivate: [authGuard]`),
  `src/app/auth/auth.guard.ts:16-19`, `src/app/auth/login.component.html:4-5,54-66`.
  **Live and HEAD are the same shape** — `join.component.html`, `join.component.ts` and
  `auth.guard.ts` are byte-identical at `304ecf4`, and `git show 304ecf4:src/app/auth/login.component.html`
  carries the same `Welcome back — enter your details.` at line 9.
- **Evidence:** executed on a session-free origin. `GET /join/9f3c1a2b-7d4e-4c8a-9b1f-2e6d5a0c3b77`
  → the guard rewrites to `/login?returnUrl=%2Fjoin%2F9f3c1a2b-7d4e-4c8a-9b1f-2e6d5a0c3b77`, and the
  rendered page is:

  > **Sign in**
  > Welcome back — enter your details.
  > [Email] [Password] [**Sign in**]
  > New to trippy? *Create an account*
  > ← Back

  Nothing on it names the experience, the inviter, or the fact that an invitation exists. The
  `returnUrl` is in the address bar and no template reads it for display. The full-width primary
  button is **Sign in** — the action an invitee, by definition, cannot take — while "Create an
  account" is a small text link below it.
- **Why it matters:** trippy is group-native: an experience is created *in order to* invite people, so
  this page is the highest-traffic stranger surface the product will ever have, and today it asks a
  person who has never heard of trippy to create an account before telling them what they are joining
  or who asked them. The one link that would let them find out — `← Back` — goes to `routerLink="/"`
  with no `queryParams` (line 68, identical at `304ecf4`), and the welcome screen's "Create account" is
  a bare `/signup`, so a stranger who looks around first signs up and arrives at an empty dashboard
  with the invite gone. That last clause is the third site of **F-137**'s class and belongs to the auth
  lane — handed off below, not filed here.
- **Fix sketch:** give `/join/:token` an unguarded pre-signup state. Drop `canActivate: [authGuard]`
  from that route and have `JoinComponent` branch on the session: signed in → today's
  `joinByToken` behaviour, unchanged; signed out → render the invitation (experience name, inviter's
  display name, dates, member count) above a **Create account** primary and "I already have an
  account" secondary, both carrying `returnUrl`. That needs one new `security definer` RPC —
  `preview_experience_invite(p_token)` — returning only those display fields for a valid, unexpired,
  unrevoked token and nothing for anything else. **Two constraints on it, both non-negotiable:**
  it must be executable by `anon` *by design and recorded as such* (see F-195's inventory gap), and
  it must leak nothing on a token the caller does not already hold — a `null` on invalid,
  no distinction between "expired" and "never existed", and no enumeration surface. That design
  question is security's and feature's to bless; the missing *surface* is this lane's.
  Interim, if the RPC is deferred: the login/signup screens can already read `returnUrl`, so
  `/join/` in it is enough to swap the heading to "You've been invited to trippy" and promote
  "Create account" to primary — no backend change, and it removes the "Welcome back" misdirection.
- **Confidence:** CONFIRMED — walked logged out in Chrome at HEAD; live equivalence established by
  `git show` of the four files at `304ecf4`.
- **Effort:** M (S for the interim copy/hierarchy swap)

### MEDIUM

#### M1. Every shared link unfurls into nothing, at the exact moment of highest intent · F-246

- **Where:** `src/index.html:4-9` — the entire head is `<title>trippy</title>` plus charset, base,
  viewport and three icons. **Unchanged since `304ecf4`**
  (`git log 304ecf4..HEAD -- src/index.html` is empty), so this is HEAD's defect as much as live's.
  Compounded at `src/app/experiences/experience-detail.store.ts:215-222`.
- **Evidence:** the six-user-agent table in the verification run — Facebook, Twitter, Slack, WhatsApp,
  Discord and Google all receive the same 1,666-byte shell with **zero** `og:` tags, on the
  `/join/:token` URL itself. No `og:title`, `og:description`, `og:image`, `twitter:card`, or
  `meta name="description"` exists anywhere in `src/` or `public/`. Separately,
  `copyInviteLink()` is `navigator.clipboard.writeText(link)` — the **bare URL**, with no
  accompanying sentence.
- **Why it matters:** the invite is shared into a group chat, and what the group sees is
  `https://itrippy.net/join/9f3c1a2b-…` with, at best, the word "trippy" beside it — no description of
  what it is, no image, and a UUID that reads like something you should not click. Eight people decide
  in that preview whether to tap. This is the one surface where a fix costs nothing and applies to
  every link the product will ever emit.
- **Fix sketch:** two changes, independent, neither requiring SSR.
  1. Static tags in `src/index.html`, correct for every route because they describe the product rather
     than the page:
     ```html
     <meta name="description" content="One place for a trip: shared photo timeline, split expenses, and plans — for the whole group.">
     <meta property="og:type" content="website">
     <meta property="og:site_name" content="trippy">
     <meta property="og:title" content="trippy — every trip, memory, and expense in one place">
     <meta property="og:description" content="One place for a trip: shared photo timeline, split expenses, and plans — for the whole group.">
     <meta property="og:url" content="https://itrippy.net/">
     <meta property="og:image" content="https://itrippy.net/assets/images/og-1200x630.png">
     <meta name="twitter:card" content="summary_large_image">
     ```
     The image is the missing artifact and the only real work — 1200×630, and it should show the
     product, not the logo (see L1).
  2. Make the copied payload a sentence, not a URL — one line, and it works in every chat client
     today with no crawler involved:
     ```diff
     -    await navigator.clipboard.writeText(link);
     +    await navigator.clipboard.writeText(
     +      `Join "${this.experience.name}" on trippy: ${link}`,
     +    );
     ```
     (`experience` is already in scope in the store; check the exact accessor before applying.)
     Note this is *also* the fix for a link pasted somewhere that renders no preview at all, which is
     most SMS clients.
  Per-experience `og:title` would need SSR or a prerender function and is **not** worth it — a good
  static unfurl captures nearly all of the value.
- **Confidence:** CONFIRMED (six user-agents measured against the live origin; head content read at
  both commits).
- **Effort:** S (plus one design asset)

#### M2. Nothing is instrumented, so no acquisition question has an answer — including whether any fix here worked · F-247

- **Where:** `public/_headers:36` (CSP `connect-src`, measured live), absence throughout `src/`,
  and `src/app/legal/privacy.component.html:38`.
- **Evidence:** the live `connect-src` admits only `mbbgexgpxcljjukjkgav.supabase.co`,
  `iyajwrexifaeqqnkepvy.supabase.co` (both schemes each) and `nominatim.openstreetmap.org` — so no
  analytics endpoint is *reachable* even if one were added to the bundle. A repo-wide grep for the
  usual libraries returns exactly one hit, and it is the privacy policy promising there are none:
  *"We run no analytics, no advertising, and no tracking cookies."*
- **Why it matters:** the invite loop is the entire distribution, and nobody can say how many invitees
  open a link, how many of those reach signup, how many complete it, or whether the share link or the
  in-app friend invite (`experience_member_invites`, 2026-08-05) does more work. Every acquisition
  decision is therefore unfalsifiable — including the H1 and M1 fixes, whose whole justification is a
  conversion rate nobody can measure before or after. This is not a strategy note: it is an absent
  instrument on the only channel.
- **Fix sketch:** the precedent already exists and it is first-party. **F-180** shipped
  `client_reports` — a write-only table with insert-only RLS *and* revoked read/update/delete, a
  30-day self-purge trigger, a per-session cap, and pathname-only recording (deliberately never query
  or fragment, which carry `returnUrl`s and auth tokens). Copy that shape for a `funnel_events` table
  and record four counters, no cookie, no third party, no identifier: `invite_link_opened`,
  `signup_started`, `signup_completed`, `invite_accepted`. `connect-src` already permits it —
  it is the same Supabase origin. **Then update the policy sentence in the same commit**: the current
  wording is a published commitment, and the honest amendment is narrow and worth making —
  "no third-party analytics, no advertising, no tracking cookies; we count anonymous events on our
  own servers to see whether invitations work." Shipping the counters without the wording change would
  make the privacy policy false, which is a worse finding than this one.
- **Confidence:** CONFIRMED (CSP measured on the live origin; greps at HEAD).
- **Effort:** M

### LOW

#### L1. The landing page never states the differentiator and shows nothing of the product · F-248

- **Where:** `src/app/welcome/welcome.component.html:9-11`, `welcome.component.ts:36-57` (HEAD).
  The live version is `304ecf4`'s and is worse — see the freeze note above and **F-094**.
- **Evidence:** the entire pitch, logged out, is a pin mark, the wordmark "trippy", one line —
  *"Every trip, memory, and experience — together."* — and three labels: "Shared photo & video
  timeline", "Split expenses and settle up", "Plan itineraries and ideas". `CLAUDE.md`'s stated
  differentiator is that trippy *"unifies memories + money + logistics around a single shared event,
  rather than solving only one piece"*. The only word carrying that claim is "together", which a
  reader takes to mean *with your friends* — true of every alternative in the table below. There is no
  screenshot, no illustration and no proof of any kind on a landing page whose first promise is a
  visual timeline.
- **Why it matters:** a five-second skim yields "some group trip app with photos, money and plans" —
  which is an accurate description of Wanderlog, of trippyapp.app, and of half the alternatives table.
  The thing that would distinguish trippy is the *replacing three apps* claim, and it is never made.
  This is the pitch, not its craft; the craft is the UX lane's and is in decent shape.
- **Fix sketch:** two copy changes and one asset, in ascending cost.
  1. State the wedge in the subhead, naming what it replaces:
     *"One place for the trip — the photos, the money and the plan. Instead of a group chat, a
     spreadsheet and a shared album."*
  2. Reframe the three labels as the seam rather than the features — the value is that they are in one
     place, and the headline should be doing that work, not the list.
  3. Add one phone-frame screenshot of a real timeline-plus-balance view. It doubles as the `og:image`
     M1 needs, so the asset pays for itself twice.
- **Confidence:** CONFIRMED (walked logged out; both commits' templates read).
- **Effort:** S (copy) / M (asset)

#### L2. No web app manifest, so the first step of the stated mobile plan is a channel that does not exist · F-249

- **Where:** `src/index.html` (no `<link rel="manifest">`), `public/` (contains only `_headers` and
  `_redirects`), `package.json` (no `@angular/pwa`, no service worker) — versus
  `public/_headers:36`, whose CSP already declares `manifest-src 'self'; worker-src 'self'`, and
  `docs/mobile-evaluation.md:63-68,180`.
- **Evidence:** `https://itrippy.net/manifest.webmanifest` → `200 text/html`, 1,666 bytes (the app
  shell, via the catch-all — see L3). Nothing requests it, because nothing links it.
  `docs/mobile-evaluation.md:180` recommends **"PWA now (1–2 days)"** as step 1 of the sequence
  `CLAUDE.md` adopts, and line 65 notes `@angular/pwa` supplies manifest and service worker.
- **Why it matters:** with no manifest there is no home-screen install, no app name or icon on the
  device, no standalone display mode and — on iOS, per the same document — no push, which that
  document calls the reason an app stays installed. A group-native app is opened when a friend posts a
  photo; an icon on the home screen is the whole difference between remembering trippy exists and not.
  Graded LOW because it is an absent channel and not a lost user, and because the CSP having reserved
  the directives means the hosting side is already prepared.
- **Fix sketch:** the manifest alone (`name`, `short_name: "trippy"`, `start_url: "/dashboard"`,
  `display: "standalone"`, `theme_color`, `background_color`, and 192/512 icons — the 180 px
  apple-touch icon already exists) is the cheap 80%: it makes the app installable on both platforms.
  The service worker is a separate, larger decision with an offline story attached, and this finding
  does not ask for it.
- **Confidence:** CONFIRMED (measured live; repo greps).
- **Effort:** S for the manifest.

#### L3. `robots.txt` and `sitemap.xml` are absent and indistinguishable from present · F-250

- **Where:** `public/_redirects` (final rule `/*  /index.html  200`), and the absence of both files
  from `public/`.
- **Evidence:** `/robots.txt` and `/sitemap.xml` each answer **`200 text/html; charset=UTF-8`, 1,666
  bytes** — the app shell. So does `/favicon.ico` (`index.html` declares PNG icons only, so the
  default request gets HTML), and so does `/manifest.webmanifest`.
- **Why it matters:** same mechanism as **F-194** (`.well-known/apple-app-site-association` answering
  200 with the shell), different paths and a different owner — F-194 is security's; the crawler
  contract is this lane's, and I am citing rather than re-filing. The consequences here are specific:
  a `robots.txt` that is HTML gets parsed as "allow everything" *by accident rather than by decision*,
  a `sitemap.xml` that is HTML is a hard error if the domain is ever submitted to Search Console, and
  neither can be told apart from a correctly-served file by any check.
- **Fix sketch:** add real files to `public/` — `_redirects`' own comment states that a 200 rewrite
  without `!` only applies when no real file exists, so a committed `public/robots.txt` shadows the
  catch-all with no redirect change. `robots.txt` should `Allow: /` for `/`, `/privacy`, `/terms` and
  `Disallow: /join/`, `/experiences/`, `/dashboard`, `/profile` — invite tokens must never be
  crawlable — and name the sitemap. The sitemap has exactly three URLs today, which is itself worth
  seeing written down (see I3).
- **Confidence:** CONFIRMED (measured live).
- **Effort:** S

#### L4. The share affordance is clipboard-only, on a phone-first product · F-251

- **Where:** `src/app/experiences/experience-detail.store.ts:215-222`;
  `experience-detail.component.html:610-623` (a readonly input plus a **Copy** button).
  `grep -rn "navigator.share" src/` → none.
- **Evidence:** the only way to send an invite to someone not already on trippy is to copy a URL to
  the clipboard, then leave the app, open the group chat and paste. `navigator.share()` — supported in
  mobile Safari and Chrome on Android, which is where this action happens — is not used anywhere.
- **Why it matters:** every extra step on the single growth loop costs invites, and the system share
  sheet is both fewer taps and the idiomatic gesture. It also carries `title` and `text` fields, so it
  is the same fix as M1's second half arriving through a better door.
- **Fix sketch:** progressive enhancement, keeping Copy as the fallback for desktop and unsupported
  browsers:
  ```ts
  async shareInviteLink(): Promise<void> {
    const link = this.inviteLink();
    if (!link) return;
    const text = `Join "${name}" on trippy`;
    if (navigator.share) {
      try { await navigator.share({ title: 'trippy', text, url: link }); return; }
      catch { /* user dismissed the sheet — not an error, and must set no error state */ }
    }
    await navigator.clipboard.writeText(`${text}: ${link}`);
    this.inviteCopied.set(true);
  }
  ```
  Note the empty `catch`: a dismissed share sheet rejects, and treating that as a failure is exactly
  the rejection-path defect `AUDITOR-CONVENTIONS.md` was amended for.
- **Confidence:** CONFIRMED (source read at HEAD; grep).
- **Effort:** S

### INFO

Everything in this section is strategy. None of it is a defect, and none of it should be read as one.

#### I1. "trippy" is occupied in its own category and does not, to a stranger, denote travel · F-252

The question is a real one and it now has a measured answer rather than an opinion.

**Apple's own relevance ranking for the token, `itunes.apple.com/search?term=trippy&entity=software&country=us`,
fetched 2026-08-08 — 24 results.** Two are named Trippy in the **Travel** category:
[Trippy - Travel App](https://apps.apple.com/us/app/trippy-travel-app/id1535706273) and
[Trippy - Your World Unlocked](https://apps.apple.com/us/app/trippy-your-world-unlocked/id6787424562),
the latter by a developer entity literally called *Trippy App LLC*. One is
[Trippy – Substance Journaling](https://apps.apple.com/us/app/trippy-substance-journaling/id6771750288)
(Health & Fitness). The remaining majority are psychedelic and visual-effect apps — fluid simulations,
[TRIPPY - trippy photo filters](https://apps.apple.com/us/app/trippy-trippy-photo-filters/id1187858443),
Psychedelic Live Wallpapers, Shroomtopia: Trippy Farm Game. That distribution *is* the answer to what
the word means to a person with no context.

**On the web, four live products named Trippy occupy group-travel positioning** (all fetched 2026-08-08):

- [letsgetrippy.com](https://letsgetrippy.com/) — *"Trippy — Group Travel, Finally Simple"*, headline
  *"Plan trips with your people."* Group trip planning, decision voting, real-time expense splitting,
  in-trip messaging, and an AI itinerary organiser. Free, on Android. **This is trippy's positioning,
  under trippy's name, with a larger feature set and a store presence.**
- [trippyapp.app](https://trippyapp.app/) — *"Trippy — Travel together. Spend smarter."* Itineraries,
  bookings, budget pacing, expense splitting, receipt scanning, multi-currency. iOS and Android.
  (Receipt scanning is trippy's own deferred post-MVP item, already shipped here.)
- [jointrippy.com](https://www.jointrippy.com/) — *"Trippy — The Travel Super App"*.
- [trippyapp.xyz](https://www.trippyapp.xyz/) — *"Trippy: Create and share trips"*.

Plus a [Wikipedia entry for Trippy](https://en.wikipedia.org/wiki/Trippy), a 2011 friend-sourced travel
planning startup — so the name has category history as well as category incumbents.

**And a WebSearch for the product's own name and domain surfaces none of trippy's pages** (measured
this run: queries for `itrippy.net trippy shared experience app` and `trippy app group trips expenses
photos` returned the products above and nothing from `itrippy.net`). The domain itself —
`itrippy.net`, an `i`-prefix on a `.net` — reads to a stranger as the compromise it is.

Three consequences, none of which requires a decision today but all of which price one:

- **The search channel is unwinnable under this name.** Ranking for "trippy" means outranking Apple's
  psychedelic-filter corpus and four same-named travel products; ranking for "group trip app" is a
  fair fight the product could win, and does not depend on the name — which is an argument for
  competing on the *category* phrase and treating the brand term as unrecoverable.
- **The store channel is worse than unwinnable — it is confusing.** Two Trippy apps already sit in
  Travel. A third arriving there is not a differentiation problem, it is an identity problem, and it
  lands the day the Capacitor step in `docs/mobile-evaluation.md` is taken.
- **The word cuts against the product's own scope.** trippy is deliberately about *experiences* —
  `CLAUDE.md`'s own examples are "Tahoe Trip 2026" *and* "Sarah's Wedding" — and a trip-derived name
  narrows that, while the word's dominant sense narrows it somewhere else entirely.

Renaming is expensive and entirely the owner's call; a defensible alternative is to keep "trippy" as
the product name for existing users, compete on category phrases rather than the brand term, and
decide the question *before* the store listing, because a rename after a store listing costs
reviews and installs. The cheapest next artifact either way is a trademark and store-name search on
whatever the answer is.

#### I2. The alternatives table, the wedge, and what it implies about money · F-253

The competitor set is not other trip apps — it is what a group actually uses today. All prices fetched
2026-08-08; **prices change and an undated one here decays fastest of anything in this report.**

| alternative | what it does | what it charges | what it cannot do that trippy's thesis covers |
|---|---|---|---|
| **Splitwise** ([pro page](https://www.splitwise.com/pro), [App Store](https://apps.apple.com/us/app/splitwise/id458023433)) | The default group-expense ledger; running balances, settle-up | Free tier is ad-supported and capped — the Pro page lists *"Unlimited expenses"*, *"Receipt scanning"*, *"Currency conversion"*, *"Expense search"*, *"A totally ad-free experience"* as Pro-only. Store IAPs: `$2.99 / $3.99 / $4.99 / $29.99 / $39.99` | No photos, no itinerary, no chat. It is a ledger; the trip lives elsewhere |
| **Tricount** ([site](https://www.tricount.com/en/)) | Split the bill, share via link. Headline *"The easiest way to split the bill."* | *"100% free"* per its own page | Same as Splitwise, minus the paywall. No memories, no logistics |
| **Google Photos / Apple Shared Albums** | Where the trip's photos actually end up | Free within the account's storage — Google: *"All Google accounts come with up to 15 GB"*, then *"$1.99/mo"* for 100 GB ([Google One](https://one.google.com/about/plans)) | No money, no plan, no membership tied to an event. And it is the *strongest* incumbent: it is already installed, already has the photos, and costs nothing to keep using |
| **The group chat** (WhatsApp / iMessage) | Where the trip is actually coordinated today | Free | Everything scrolls away. No balance, no itinerary, no album — and this is the real competitor, because it is the *default* and it is never uninstalled |
| **Wanderlog / TripIt** | Itinerary and booking organisation, collaborative planning | Both freemium; neither pricing page yielded a citable figure this run, so no number is quoted here | Photos and settlement are afterthoughts; oriented at planning *before* the trip, not remembering it after |
| **Partiful** ([site](https://partiful.com/)) | The event page and invite; *"The easiest way to get your guests on the same page"* | *"100% free, no paywalls"* | Nothing after the event happens — no money, no memories. **But its invite link is the thing trippy's H1 should be measured against**: a stranger who taps a Partiful link sees the event before being asked for anything |
| **Trippy (letsgetrippy.com, trippyapp.app)** | trippy's own positioning under its own name — see I1 | Free / undisclosed | letsgetrippy adds voting and an AI organiser; trippyapp.app adds receipt scanning and multi-currency. Neither, from their own pages, does the **shared photo timeline** |

**The wedge, in one sentence:** the pain is not any one of the three tasks — each has a good free tool —
it is the **hand-off between them at the end of the trip**, when someone has to reconcile a Splitwise
balance against a group chat nobody scrolled and an album half the group never joined, and the answer
to "who owes what for the boat" lives in a photo of a receipt three apps away from the ledger. That is
the moment worth naming on the landing page, and it is the one moment none of the alternatives can
reach, because each of them owns only one of the three artifacts.

Two honest observations about that wedge:

- **The strongest incumbent is free and pre-installed.** Google Photos and the group chat cost nothing
  and are never uninstalled. trippy's argument therefore cannot be "better photos" or "better chat" —
  it has to be the seam, and the product's own **F-149** (`open`) says the seam is not built yet: no
  expense↔itinerary, photo↔day or chat↔expense edges exist, and tab adjacency is not unification.
  The marketing claim currently outruns the product by exactly one feature, and that feature is the
  one the positioning rests on. Closing F-149 is the highest-value *marketing* work in the codebase,
  which is a strange sentence to write in a marketing report and is why it is here.
- **The photo timeline is the differentiated pillar and the expensive one.** It is what none of the
  same-named competitors do, and per **F-164** (`fixed`) it is also the first cost ceiling — one
  modeled trip ≈ 630 MB. Whatever monetization looks like, the free tier's boundary is storage.

**Monetization posture** (`INFO`, and constrained): `CLAUDE.md` states trippy deliberately handles no
funds and no payment credentials, and payment links are deep-links, so taking a cut of settlement is
off the table by design — which is a *good* position, because it is also the reason trippy needs no
money-transmission compliance. What the table implies is that the viable model is the one Splitwise
and Google both use, keyed to the resource that actually costs money: **free for a group, paid on
storage or trip history** — for example, full-resolution originals and unlimited past trips as the
paid line, with recent trips and downscaled media free. Two things to note before anyone plans on it:
free-tier credits are already exhausted on the host (`CLAUDE.md`, 2026-08-05), so the cost side is real
today and the revenue side has no billing integration of any kind; and charging for storage means the
paid feature is the one pillar competitors do not have, which is the right way round.

#### I3. Channel inventory: one channel exists, and email is transactional-only · F-254

Not a strategy essay — what exists, what is missing, the cheapest next artifact, and what blocks it.

| channel | what exists | cheapest next artifact | blocked by |
|---|---|---|---|
| **Invite loop** (share link) | Token invite, ≤7-day expiry, revoke, copy-to-clipboard. **The only channel.** | An unguarded invite landing page (F-245) and an unfurl (F-246) | nothing — both are in-repo changes |
| **Invite loop** (in-app friend invite) | `experience_member_invites` + `accept_experience_invite()`, friend picker, dashboard Invitations section (2026-08-05) | Works, but converts *existing* users only — it is retention, not acquisition. Worth measuring separately (F-247) | — |
| **SEO** | Nothing. CSR app, three indexable pages (`/`, `/privacy`, `/terms`), ~15 words of copy between them, no `robots.txt`, no sitemap | `robots.txt` + sitemap (F-250), then a description (F-246) | the name (I1) caps the ceiling; `itrippy.netlify.app` serving a second uncanonicalised copy is **F-184**, prod's |
| **Social share** | Nothing — no OG, no image, no share sheet | The `og:` block and a 1200×630 asset (F-246, L1) | one design asset |
| **Email** | Transactional only: confirmation and password reset, via Resend. No welcome email, no invite email, no re-engagement | An invite *email* would be the highest-value addition — it is the one path that reaches someone who is not in the group chat | **F-168** (`open`) is the deliverability question that must settle first; volume-sending on an unwarmed domain with no DMARC record is how a sender loses the inbox it currently has. Sender reputation is prod's lane |
| **App stores** | Nothing, correctly — `docs/mobile-evaluation.md` puts stores *after* PWA | The manifest (F-249) | **F-243** (`open`, store-blocking: no in-app account deletion) is already filed — not re-filed here. Add I1's name collision to the same gate: two Trippy apps already sit in Travel |
| **PWA install** | Nothing; the CSP reserves `manifest-src`/`worker-src` for it | `public/manifest.webmanifest` + one `<link>` (F-249) | nothing |
| **Paid acquisition** | Nothing, and correctly so — spending on ads before F-247 exists means buying traffic you cannot measure into a funnel whose first screen is H1 | — | F-245, F-246, F-247, in that order |

## The stranger's-path table

Every row measured this run. "Live" is `main@304ecf4`; where live and HEAD differ the row says so.

| arrival path | what they see (live, measured) | what it promises | where it dead-ends | measured anywhere? | verdict |
|---|---|---|---|---|---|
| **Share link** `/join/:token` | Bounced by `authGuard` to `/login?returnUrl=…`: heading **"Sign in"**, subtitle **"Welcome back — enter your details."** Nothing names the invite, the experience or the inviter. Primary button is Sign in; "Create an account" is a text link | Implicitly, that they already have an account | Not a dead end — signup carries `returnUrl` through (F-137) — but `← Back` drops it, and welcome's "Create account" is a bare `/signup`, so the look-around detour ends on an empty dashboard | **No** | **leaks** (F-245) |
| **The unfurl of that link, in the group chat** | 1,666-byte shell, `<title>trippy</title>`, zero `og:` tags — identical for Facebook, Twitter, Slack, WhatsApp, Discord, Google. Pasted text is the bare UUID URL | Nothing. Best case the word "trippy" | The preview is the decision point and it carries no information | **No** | **leaks** (F-246) |
| **Bare domain** `itrippy.net` | Pin mark, "trippy", *"Every trip, memory, and experience — together."*, three feature labels, Get Started / I already have an account. **Live only:** third label promises *"Keep trip documents in one place"* (cut 2026-08-02) and "Get Started" navigates to the **sign-in** form — both **F-094**, `fixed` at HEAD, live via **F-213** | Photos, expenses, plans — and on live, documents, falsely | Converts to signup at HEAD. On live the primary CTA lands a new visitor on "Welcome back" | **No** | **leaks** at HEAD (F-248); **dead** on live for the primary CTA (F-094 / F-213) |
| **Experience URL** `/experiences/:id`, pasted by a member | Same `authGuard` bounce to "Sign in — Welcome back", and no invite token, so signing up does *not* grant access | Nothing | Signup succeeds; the experience is still unreachable, with no explanation | **No** | **leaks** (F-245's surface; the access rule itself is correct) |
| **Search** for "trippy" / "itrippy.net" | Someone else's products — see I1. Nothing from `itrippy.net` in either measured query | — | No `robots.txt`, no sitemap, ~15 indexable words | **No** | **absent** (channel, not defect — I1, F-250) |
| **App store search** | Two other apps named Trippy in Travel; the token's ranked corpus is psychedelic apps | — | No listing exists, correctly — stores come after PWA | n/a | **absent** (F-243 and I1 gate it) |
| **Email** | Confirmation and reset only. No email ever invites, welcomes or re-engages | — | — | **No** | **absent** (F-254; F-168 gates it) |
| **PWA install** | No manifest, so no install prompt on either platform | — | — | **No** | **absent** (F-249) |

Read the last column together with the "measured anywhere?" column: **every arrival path answers
No.** That is F-247, and it is why the four `leaks` verdicts above are judgements from structure rather
than from data — which is precisely the thing to fix second.

## Regression pass

No prior marketing rows exist, so there is nothing in this lane to regress. Two `fixed` rows owned by
other lanes were nonetheless re-verified because their subject is a pre-signup surface, and both hold
**at HEAD**:

- **F-094** (welcome advertised documents; two CTAs calling byte-identical methods) — absent at HEAD:
  the third feature is now "Plan itineraries and ideas" and both CTAs are `routerLink`s to distinct
  destinations. **Present on the live site**, because live is `304ecf4` — the freeze (F-213), not a
  regression.
- **F-230** (three signed-out screens, three brand treatments) — holds: welcome, login and signup all
  render `app-brand-mark` at HEAD.

## Handoffs

- **`trippy-auth-auditor`** — `login.component.html:68`'s `← Back` is `routerLink="/"` with no
  `queryParams`, so it drops `returnUrl`; combined with welcome's bare `/signup` link, an invitee who
  looks at the landing page before signing up loses the invite. This is a **third site of F-137's
  class**, which fixed signup's "Sign in" link and login's "Forgot password?" and left this one —
  the "scope a fix to the pattern, not the instance" shape. The grep is
  `grep -rn 'routerLink="/"' src/app/auth/`.
- **`trippy-security-auditor`** — F-245's fix sketch proposes an `anon`-executable
  `preview_experience_invite(p_token)`. Please rule on the enumeration surface before it is built, and
  note it would be the *fifth* member of F-195's anon-executable set, which that row says is
  documented in three places and derived in none.
- **`trippy-feature-auditor`** — an unauthenticated invite-preview screen is a new capability, not just
  a copy change; and F-149 (cross-pillar edges) is the feature gap the positioning in I2 depends on.
- **`trippy-production-auditor`** — F-184's `itrippy.netlify.app` returning 200 with the production app
  and no canonical is also an SEO duplicate-content problem, which strengthens the case for the
  `netlify.toml` per-context fix that row already sketches. Separately: F-172's legal pages are not on
  the live site (measured — `/privacy` and `/terms` both return the shell and the router's `**` rule
  sends the visitor to the welcome screen), so a stranger on production today cannot read the terms
  before signing up. Both cited, neither re-filed.
- **`trippy-ux-auditor`** — I could not get the browser below ~1419 px this run, so the pre-signup
  screens went unmeasured at phone width. Shared ground: L1 is the *pitch*, and its third fix step (a
  product screenshot) is a visual-design artifact.

## Since the last report

First round in this lane. Ten findings filed: **F-245** (HIGH), **F-246**–**F-247** (MEDIUM),
**F-248**–**F-251** (LOW), **F-252**–**F-254** (INFO).
