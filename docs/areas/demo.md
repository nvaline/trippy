# Demo mode

A portfolio visitor clicks **Demo the app** and is signed in *as* Alex Rivera — a fictional person
with five fictional friends and a year of seeded trips — and can change nothing. Shipped in two
halves on 2026-08-27: the server half (schema, the `demo-session` function, the seeder) and the
client half (`/demo`, the banner, one fetch interceptor, pre-checks where a dialog opens first).
Entry: `https://itrippy.net/demo`. Since portfolio mode (2026-11-30, build log 2026-11) the demo
**is** the product's front door: it is the welcome screen's primary button, and every closed signup
door points at it.

## The client half, in one paragraph

`DemoService` (no dependencies) holds the flag; `AuthService` asks `is_demo_user()` once per
session change and is its only writer. `createInterceptingFetch` (`supabase-fetch.ts`) answers every
non-read request with a synthetic **423 `demo_read_only`** before it leaves the browser — the rule is
`isDemoBlockedRequest` in `demo-requests.ts`, whose read-RPC list is derived from what the client
calls and guarded against the schema. The three describers turn that code, or the trigger's own
`P0001 demo_read_only`, into one sentence: *Demo is read-only — explore freely, but nothing here can
be saved.* It must stay true whether signups are open or closed — it used to end "create an account
to do this", a dead end once they closed — because the describers are pure functions that cannot
read the signup setting. Pre-checks exist only where the interceptor would arrive too late (an OS picker, a sheet that mints
on open, the push permission prompt); the map's background geocode skips; notification read state is
tab-local; theme stays local and resets on exit. `/demo` never replaces a real session silently,
and it decides only after `AuthService.demoSettled` — `ready` resolves before the `is_demo_user()`
ask answers, and branching on `ready` alone told a returning demo visitor to sign out of the demo
(found on production 2026-11-30). `demoSettled` is deliberately not part of `ready`, which every
guard awaits.
Walked on dev 2026-08-27: entry, a refusal on the dashboard invite, the FAB and the chat composer,
theme change without a request, exit with the key cleared. Roadmap id MZ-41, implemented as a signed-in fixed account rather
than the sessionless page the roadmap first sketched, because "the same feel a user would have with
their friends" needs a session the stores can load.

## With signups closed

`SignupAvailability` holds the live `disable_signup` read (`/auth/v1/settings`, once at boot, fails
open), so the demo's account offers follow the dashboard toggle with no deploy: the banner shows
*Create your account* only while signups are open, and the busy state (daily ceiling or switched
off) offers *Try the demo again* instead of an account. `demo-session` signs in an **existing**
user, so `disable_signup` does not affect it — proven on dev with the toggle off before production
closed. Supabase Free pauses an idle project after 7 days, and a paused project is a dead demo link;
UptimeRobot's database keep-alives (the `deploy` skill) are what stop that.

## The contract

| what | where | rule |
|---|---|---|
| who the demo is | `public.demo_accounts` (`user_id`, `role` ∈ protagonist/cast) | written only by the seeder; exactly one protagonist per project (partial unique index); `is_demo_user(uuid)` is the one read the client makes |
| the boundary | `deny_demo_writes()` BEFORE INSERT/UPDATE/DELETE on **every** public table except `client_reports` | refuses when `auth.uid()` is a demo account with `P0001 demo_read_only`; fires inside definer RPCs too, which is why it is a trigger and not a policy clause (F-193) |
| past the trigger | six `storage.objects` write policies; `delete_my_account`; `record_receipt_scan` (returns `'demo'`, mapped to `403 demo_read_only`); `search_users` (hides the cast); `normalize_friendship_pair` (a stranger cannot friend a demo uid) | each carries `is_demo_user` explicitly |
| exempt | the service role and pg_cron (no uid); the `trippy.demo_seeding` GUC | the uid check is the boundary; the GUC is for a future SQL-side job — never reorder them |
| the sign-in | `demo-session` Edge Function → `{ token_hash }` → `verifyOtp(type: 'magiclink')` | no password exists; the protagonist is looked up by id; every start counted in `funnel_counters.demo_start`, ceiling 2,000/day, fails closed |
| the cast | six banned auth users (`ban_duration` 100 years) | password reset, magic link and OTP all refuse a banned user; rosters still render them |

`scripts/demo-write-boundary.test.mjs` derives the table set from `schema.sql` and fails when one
lacks the trigger, asserts the six storage policies and the function guards, and pins that the
media *read* policy does not refuse the demo (a demo that sees no photos would pass a refusal-only
guard). `npm run audit:e2e:demo` proves it on the live dev database — every write kind attempted as
the demo and re-read — and `npm run audit:e2e:demo-session` proves the token path.

## The cast and the world

Alex Rivera (`demo@itrippy.local`) and friends Maya Chen, Jordan Okafor, Priya Nair, Sam Delgado,
Leo Park; Nina Alvarez exists only as a pending friend request. Five experiences, each a different
shape: **Tahoe Ski Weekend** (past, Alex owns, photos, unsettled expenses, checked list, seat
claims), **Maya & Jordan's Wedding** (upcoming, Alex a member, itinerary with a pending brunch
RSVP, flights, an assigned gift item), **Friendsgiving 2026** (upcoming, Alex owns, shopping-heavy,
ideas with votes, a private list, a live invite link), **Cabo Long Weekend** (past, settled), and
**Sam's 30th in Austin** (Alex invited, not a member — the dashboard carousel). Every experience
carries coordinates so `/map` never geocodes.

## Refreshing it

`npm run demo:seed -- --project dev` or `-- --project production --i-mean-it`. Owner-run, per
project, idempotent: it destroys and recreates everything the demo accounts own (the accounts keep
their ids), so it is also the refresh. **Dates are relative to the run** — "upcoming" stays upcoming
for as long as someone re-runs it; quarterly is enough. Production refuses without a backup younger
than an hour (`hours_since_last_backup()`), and it is the one script here allowed to write to
production, because the demo lives there and there is no other way to put it.

Photos are picsum.photos at fixed ids, downloaded by the seeder and uploaded into **our** `media`
bucket; avatars are DiceBear (CC0). The client never fetches either host — `picsum.photos` stays
banned from `src/` and the CSP by `no-placeholder-origins.test.mjs`. ~16 photos ≈ 4.5 MB of storage;
a full walkthrough is ~1–2.5 MB of egress, so the 5 GB/month ceiling is a few thousand walkthroughs
shared with real users, and `demo_start` is the number to watch.

## Order of operations, learned on dev

**Deploy `receipt-scan` before the demo account exists on a project.** The old function ignored
the meter's new `'demo'` verdict and went on to OpenAI (a 400, not a bill — but only because the
probe's image was junk). Migration → `receipt-scan` → `demo-session` → seed, and the client after
all of it (House rule).

## What is accepted, not fixed

GoTrue-level self-service on the demo user — setting a password, enrolling MFA, a global sign-out —
is not blocked and grants nothing: the trigger makes the account inert whoever holds a session, a
global sign-out only ends other visitors' sessions within the hour, and an email change cannot
complete because the old inbox does not exist. The demo uid is public by construction. Entries in
`audit/ACCEPTED.md`.

## Still unverifiable from here

Whether a JS-executing mail or link scanner ever consumes a start (the meter would show it), and the
portfolio link itself.
