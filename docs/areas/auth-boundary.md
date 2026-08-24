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
allow-list.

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
