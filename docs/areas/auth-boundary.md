# The GoTrue redirect boundary

Reference for trippy's auth URL configuration: what GoTrue actually accepts as a `redirect_to`, how
that was measured, and the history behind the current dashboard rows.

**The four rules themselves live in `CLAUDE.md`** ("Supabase auth configuration"), because they are
short and load-bearing. This file holds the evidence for them, the measurement technique, and the
history — the parts that are worth having when you are working on auth and are noise otherwise.

Read alongside `audit/ACCEPTED.md` (F-134 is accepted, with scope) and
`audit/reports/auth/2026-08-04-auth.md`.

## Exactly what rule 3 admits

`net.IP.IsLoopback()` semantics, measured on both projects: all of `127.0.0.0/8` and `::1`, in any
spelling, on **any scheme, any port, any path**. So `127.255.255.254` is in, `128.0.0.1` is out, and
`127.1` is out (it is not a valid IP literal to Go's parser).

Non-loopback lookalikes are correctly rejected — `http://evil.localhost:4200/x` and
`http://127.0.0.1.attacker.example/x` both fall back to the Site URL.

**Why this is F-134 rather than a curiosity:** the publishable key ships in the bundle, so anyone can
`POST /auth/v1/recover` for a known address with a loopback `redirect_to` and have GoTrue mail that
person a real recovery link pointed at 127.0.0.1. What bounds it is the fragment (below), not the
allow-list — for a template still using `{{ .ConfirmationURL }}`. The Confirm-signup template no
longer does (2026-08-27, next section), and that changes what rule 3 can deliver.

## Rules 3 and 4 are one branch of upstream source

Read 2026-08-07 rather than inferred. `IsRedirectURLValid` (`supabase/auth`,
`internal/utilities/request.go`) checks the Site URL origin first — skipping the *port* comparison
when the host is localhost, which is rule 4 exactly — then short-circuits on any IP-literal host:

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

## Email links land on the app (2026-08-27), which changes what rule 3 can reach

The Confirm-signup template no longer uses `{{ .ConfirmationURL }}`. It links to
`{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email&next={{ .RedirectTo }}`, and
`ConfirmEmailComponent` (`src/app/auth/confirm-email.component.ts`) exchanges the hash with
`verifyOtp` — a POST from our JavaScript, on our origin. It shipped because Yahoo and Hotmail were
filing the mail as spam with every DNS record green, and the link's domain (`supabase.co`) was the
one content signal in our control; `docs/areas/dns-deliverability.md` has that half. Two things
follow for *this* boundary:

- **GoTrue never redirects.** The `redirect_to` an attacker can put on a `/signup` or `/recover`
  request reaches the page only as `next`, and `sameOriginPath()` (`src/app/auth/return-url.ts`)
  reduces it to a same-origin path against `AuthService.authWebOrigin()` — the same pin every auth
  email is constructed with — before `safeReturnUrl` runs on what survives. So for every template
  switched to `TokenHash`, rule 3's loopback admission has nothing to deliver: the token is consumed
  on `itrippy.net` and the destination is at most a path. The security lane should re-read F-134's
  `ACCEPTED.md` entry once the recovery template also switches.
- **The fragment-error path stays.** Links sent before a template switched still point at
  `/verify` and still work; `authErrorFromUrl` and the guards' `error_description` handling cover
  them, and cover the Reset-password template until it too switches
  (`…&type=recovery&next={{ .RedirectTo }}` — `/reset-password` already renders its form on a live
  session, so that switch needs no code).

`type` is whitelisted (`email`, `signup`, `recovery`) before `verifyOtp` is called. **Demo mode
uses the same exchange without the URL** (2026-08-27): the `demo-session` function mints a
`magiclink` `hashed_token` for the shared demo account and the client calls `verifyOtp` directly —
the `/auth/confirm` whitelist is deliberately not widened to `magiclink`, and no `redirect_to` is
involved at all, so rule 3 has nothing to say about it. `docs/areas/demo.md`. The exchange,
its once-only property, and the refusal of a signup hash presented as `recovery` are proven on dev
with no mail by `npm run audit:e2e:email-confirm`, which gets the same `hashed_token` the template
embeds from the service role's `generateLink`.

**The rollout order is the inverse of the migration rule:** the route deploys first, the dashboard
template switches second. A template pointing at a route that is not live sends every new link to
the `**` redirect with its token dropped. Templates are dashboard-only and `check:auth` cannot see
them, so keep dev's identical to production's.

## The boundary is deterministic, not drifting

The auth lane characterised the real behaviour on 2026-08-04 with 60 measurements across both
projects (F-134): the dev/production difference is **rule 4, not drift**. There has been exactly
**one** drift event (round 8 → round 9 on dev), not one per round — an earlier note claiming "three
measurements, three shapes" was wrong, and that belief is part of why the setting went unmonitored.
Re-measure it, but expect stability and treat a change as an event worth filing.

`localhost` *by name* is admitted only when the Site URL's host is `localhost` (dev qualifies;
production rejects even `http://localhost:3000`, its own former default) — which is why the two
projects look like they run different rules.

Integer/hex hosts (`http://2130706433:8080`), IPv4-mapped `[::ffff:127.0.0.1]` and
`169.254.169.254` never reach GoTrue at all: Supabase's edge WAF answers 403 with no `Location`,
which is a different thing from acceptance and easy to misclassify.

The 2026-08-04 run also confirmed the boundary that matters: `itrippy.net` deep paths and query
strings accepted; `www.`, `evil.itrippy.net`, `itrippy.net.attacker.example`, `itrippy.netlify.app`,
wrong scheme and wrong port all fall back to the Site URL. Note the `https://itrippy.net/**`
allow-list entry is **entirely redundant** with rule 1 — harmless, but it admits nothing rule 1
did not.

## How to measure it without dashboard access

A redirect GoTrue declines falls back to the Site URL, so the Site URL and the whole allow-list can
be read from outside:

```
GET https://<ref>.supabase.co/auth/v1/verify?token=<bogus>&type=magiclink&redirect_to=<candidate>
```

The landing URL is the allow-list's answer. Read-only: an invalid token consumes nothing and sends
no mail.

Re-run the full 60-candidate characterisation with
`node audit/probes/archive/auth/2026-08-04-redirect-boundary.mjs`. Last run 2026-08-07: unchanged on
both projects, GoTrue still v2.195.0 — re-confirmed the same day by `check:auth`.

**`check:auth` (`scripts/check-auth-config.mjs`) reports UNMEASURED separately from a mismatch.** One run makes ~13 GETs of
`/auth/v1/verify` and GoTrue budgets that endpoint per window, so two runs a minute apart draw a
429. That is never reported as drift, and the run retries a project once after 60s before giving up.

## What `check:auth` cannot see

Two dashboard columns are not exposed by `/auth/v1/settings`:

- **JWT expiry** is asserted for dev by `password-change.mjs`
  (`jwt-expiry-matches-the-documented-window`), which needs a real token and so is dev-only.
  Production's is an assumption, not a measurement.
- **Secure password change** is not probe-detectable at all. **F-244** is the story of a probe that
  claimed to be its tripwire, reported the alarm state for four days while the setting was on, and
  had never produced a verdict before that.

Both are dashboard looks. Production's row is the one carrying unverified claims, and it is the row
that matters.

## Signups closed (portfolio mode, 2026-11-30)

Production's *Allow new users to sign up* is **off**; dev's stays on for development. Existing
accounts sign in, reset passwords and confirm email changes as before — `disable_signup` refuses
only the creation of a user, which is also why `/demo` (a magic-link token for an existing user)
is unaffected. Three places agree, and must keep agreeing or `auth-config.yml` goes red daily: the
dashboard toggle, `EXPECTED.production.disable_signup: true` in `scripts/check-auth-config.mjs`, and
the `CLAUDE.md` table.

The client does not carry its own copy of the setting. `readSignupsOpen()`
(`src/app/core/signup-availability.ts`) reads `disable_signup` from `/auth/v1/settings` at boot and
**fails open**, and `signup_disabled` from GoTrue maps to the same sentence, so a failed read costs
one refused submit, never a wrong door. Reopening is the toggle plus the `EXPECTED` line — no build.

## History behind the production row

The **F-118 rollout, executed 2026-08-04**: Site URL flipped from the deliberate
`https://sign-in-disabled.invalid` placeholder to the live domain, the `/**` entry added, and
signups re-enabled — the first time production sign-in has been functional *on purpose*.

The dashboard change took a few minutes to reach GoTrue: the first probe after saving still measured
the old Site URL, so **probe after a delay before concluding anything**.

Consequences, which matter for reading older findings:

- Supabase's default Site URL `http://localhost:3000` was delivering auth tokens to whatever a user
  ran on their own port 3000 (F-118, CRITICAL). Real user data accumulates from the first signup, so
  every "zero users, so low stakes" judgement predating 2026-08-04 should be re-read.
- **Deep links after sign-in work on production and dev** — dev via the exact-origin rule,
  production via both that rule and the explicit `/**` entry. `CLAUDE.md` asserted the opposite for
  weeks; it was wrong (F-125).
- **Dev has email confirmations off**, so signup completes with no inbox. Production keeps them on;
  `signUpWithPassword`'s "check your inbox" branch ran against a live production signup for the
  first time on 2026-08-04 and worked end to end, the confirmation link landing back on
  `https://itrippy.net` correctly.

Production runs custom SMTP through Resend (`itrippy.net` verified), which lifted the built-in
2-emails/hour cap (F-166).
