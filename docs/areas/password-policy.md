# Password quality and auth rate limits

Neither is a Supabase dashboard setting on the free tier, which is why neither appears in
`CLAUDE.md`'s auth configuration table (F-139, 2026-08-11). The essentials are summarised there;
this is the reasoning.

## Leaked-password protection is ours, because Supabase's is Pro-only

The free tier accepts `Password123!` — **demonstrated, not assumed**, by
`npm run audit:probe:password-policy`, whose first probe asserts exactly that and would *fail* if
the server ever started refusing.

So the check is built here. `src/app/core/pwned-password.ts` queries HaveIBeenPwned's free range
API — the same k-anonymity mechanism Supabase's paid feature wraps — from all three password paths
in `AuthService`, and throws a **GoTrue-shaped** `weak_password`/`pwned` error so the copy already
in `describeAuthError` renders it unchanged. `api.pwnedpasswords.com` is in the CSP's `connect-src`
for this.

**It fails open**: an unreachable HIBP must not stop people creating accounts.

## Beneath HIBP sits a local list of 5,727 common passwords

`src/app/core/common-passwords.ts`, rebuilt by `npm run gen:passwords`.

It exists precisely *because* the HIBP check fails open — without it, a network failure means no
password check at all. It also catches what no downloaded list would (`trippy`, `itrippy`,
`trip2026`) and answers instantly with no round trip.

Checked **first**, and it throws `reasons: ['common']` rather than `['pwned']`, since a pattern
match is not evidence of a breach.

**It is dynamically imported and must stay that way.** ~85 kB of source becomes a 68 kB lazy chunk
against ~23 kB of budget headroom, so a static import would blow the bundle budget with a warning
nobody would connect to this file. `scripts/common-passwords.test.mjs` fails if the import goes
static, and regenerates the list to prove the committed artifact was not hand-edited.

## The rate limits, and why the sign-in one is deliberately loose

**"Rate limit for sign-ups and sign-ins" is 30 per 5 minutes per IP (360/hour)** — the dashboard
value, and `npm run audit:rate-limit` measures a burst of exactly 30 against it, which is how we
know it is the field that governs the login form. Recovery is fast: a few seconds, not minutes.

**Left at 30 on purpose.** trippy's users are groups in one room sharing an IP by construction, so a
trip onboarding together is a clump of 12–20 requests; lowering this risks locking out a real group
in its first five minutes. 360/hour cracks nothing against a HIBP-clean password, and spraying is
what the breach check above starves.

**The limit more likely to bite first is "sending emails": 30 per hour, PROJECT-WIDE, not per IP.**
Every confirmation and reset comes out of it, so twelve people joining a trip is twelve emails. When
it is hit, signups stop completing **silently** — invisible to us, and indistinguishable to the user
from a spam-folder problem (F-168).

## Running `audit:rate-limit`

It deliberately exhausts the budget, so nothing else should be authenticating against dev while it
runs; it is excluded from the default probe suite for that reason.

Its printed "N/hour" summary is a naive extrapolation and **has been wrong** — trust the burst it
counts and the dashboard value, not its arithmetic.
