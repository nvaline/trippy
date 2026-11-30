# Edge Functions

A third deploy target beside Netlify and migrations:
`supabase functions deploy <name> --use-api`.

**`--use-api` bundles server-side and needs no Docker**, which is what makes it usable here at all —
Docker is not installed and already blocks `db pull`/`db diff`. It follows the same global project
link as `db:push`, so **check `db:which` first**.

Full story: `docs/build-log/2026-08.md` — the "Edge Functions" section heading and the entries under
it, plus "Push delivery, web channel" and "Itinerary events export to calendars".

## The five functions

| function | caller | verify_jwt |
|---|---|---|
| `storage-sweep` | cron, via `pg_net` from a migration | on, plus its own caller check |
| `push-sender` | a `notifications` insert webhook | on, plus its own caller check |
| `receipt-scan` | a signed-in user | on; `auth.getUser(token)` |
| `itinerary-feed` | a calendar poller, unauthenticated | **off** (`--no-verify-jwt`) |
| `demo-session` | a stranger with the publishable key, by design | on (the gateway admits the publishable key — measured on dev); **no caller check**, see below |

**Three caller shapes, not two, since 2026-08-27.** `demo-session` admits a stranger because there
is no user yet — making one is the point. What bounds it is elsewhere: `record_demo_start()` counts
every attempt and caps them, the account it mints a token for is inert on every table, and it
returns only a one-shot `hashed_token`, never a session. `docs/areas/demo.md` has the contract.

## A function a BROWSER calls must answer the preflight, before its caller check

F-334, and it cost eleven days of a shipped feature. `functions.invoke` sends an `Authorization`
header; that header is not CORS-safelisted, so the browser **must** send an `OPTIONS` preflight —
and **a preflight carries no credentials by design.** Any caller check reached first therefore
refuses every browser call. `receipt-scan` shipped without a branch and never once worked from a
browser; `demo-session` got one the day it shipped only because `/demo`'s first browser walk died
without it.

So: the `OPTIONS` branch goes **before** `auth.getUser` / the secret-key check, and the CORS
headers go on **every** response — a preflight-only fix passes the preflight and then has the
browser refuse to *read* the reply, which is the same failure one step later.

**The gateway forwards `OPTIONS` to your function.** Worth not rediscovering, because it decides
whether a fix inside the function can work at all. It blocks an unauthenticated `POST` itself, but
not the preflight — measured on production:

| request | body | whose |
|---|---|---|
| `OPTIONS /receipt-scan` | `{"error":"unauthorized"}` | **the function's** |
| `POST /receipt-scan` (no auth) | `{"code":"UNAUTHORIZED_NO_AUTH_HEADER"}` | the gateway's |
| `OPTIONS /no-such-function` | `{"code":"NOT_FOUND"}` | the gateway's |

A 401 on a preflight is your own code talking.

**Node does not preflight, so a Node boundary suite cannot see this.** All eight
`audit:e2e:receipt-scan` assertions passed for eleven days against a function no browser could
reach — F-168's shape. Both browser-called suites now issue a real `OPTIONS` against the deployed
artifact, and `scripts/function-cors.test.mjs` derives the browser-called set from
`functions.invoke(` in `src/app` so the next one is enrolled automatically. The guard reads source
and the suites read the deployment; you need both.

## Rules every function inherits

- **The service-role key is injected by the platform**, so it never enters git, CI or a bundle. That
  was the deciding argument against a GitHub Actions cron.
- **JWT verification is not authorization.** It only proves a token is *valid*, and every signed-in
  member holds one — measured, an ordinary user reached a function body. A function that must not be
  user-triggerable needs its own caller check.
- **A migration runs on every project**, so anything project-specific inside one is a bug waiting for
  the second project. The cron schedule reads both its URL and its key from `vault`; a hard-coded ref
  would have had production calling dev's function.
- **The gateway only forwards credentials it recognises.** With `verify_jwt` on, the `Authorization`
  header must be a credential the gateway knows — a random shared secret is refused before your code
  runs, so the vault's key must be a real project secret key.

## The caller check took four attempts, and the failures are the lesson

1. Comparing against `SUPABASE_SERVICE_ROLE_KEY` refused the dashboard's own service_role JWT — **the
   injected key is never the string you are holding**. A project has several.
2. A random secret in the `Authorization` header was refused by the platform before our code ran (see
   the gateway rule above).
3. Reading the **`role` claim** worked for exactly as long as the keys were JWTs.
4. Both projects then moved to revocable `sb_secret_` keys, which are **opaque — no payload, no
   claims** — so the claim-reading check 403'd the one caller it existed to admit.

**The check is now membership in `SUPABASE_SECRET_KEYS`**, which the platform injects as a JSON
object mapping key *name* to value. Admin credentials by definition, so publishable keys and user
tokens are excluded by construction rather than by enumeration; it **fails closed** if the variable
is missing, and revocation stays the gateway's job.

**`receipt-scan` is the inverse case** — it is USER-called, so `auth.getUser(token)` admits any real
signed-in user and rejects a bare publishable key.

## Verify the cron path, not just the function

Fire the migration's own `net.http_post` body from SQL so it reads the key out of
`vault.decrypted_secrets`, then read `net._http_response`. Calling the function with a key from
`.env.audit` proves the *function*; only the vault version proves the thing that actually runs on
schedule — and the vault secret is what silently rotted.

## Per-function notes

**`storage-sweep`** — the only way to remove an orphaned storage object. `storage.objects` cannot be
deleted from SQL, and an orphan is undeletable by any *client* because the delete policy needs a
`media` row the orphan lacks.

**`push-sender`** — encrypts end-to-end (aes128gcm; the browser vendors' push services relay
ciphertext) and fans out to `device_push_tokens`.

- **The webhook trigger fails open, whole body.** It fires inside shopping assignment, itinerary
  deletion, experience deletion, report submission and invite creation, so an exception over broken
  vault config would break *those*, not push. Broken config means silently-no-push, which
  `push_send_runs` going quiet makes visible.
- **`register_push_token` validates the endpoint HOST against a vendor allowlist (F-295) — keep that
  check on any edit.** Without it the RPC is a blind SSRF: push-sender is service-role and POSTs to
  whatever endpoint the row holds.
- **It is a steal-on-conflict definer RPC**, because a browser endpoint is per-profile: when a second
  account signs in on the same browser the row must MOVE, which no owner-scoped policy can express.
  Sign-out hygiene deletes best-effort; the steal is the load-bearing guarantee. The sender prunes on
  404/410, and boot reconciliation re-registers — never trust `pushsubscriptionchange`. **The move is
  gated on the subscription `p256dh` key (F-297), not the endpoint alone:** the legitimate same-browser
  mover presents it (endpoint and keys rotate together), an attacker who leaked only the endpoint URL
  does not, and the update silently does not fire. Not a challenge-response — a proportionate binding.
- **`notifications.actor_id` exists because block-suppression was impossible without it.** The report
  writer deliberately stays actor-less: an actor there would deanonymize the reporter.
- **`npm:web-push` runs in the Edge runtime**, proven by a deployed spike before anything was built.
  VAPID keys are per project — public halves in `src/environments/` (by design; `subscribe()` runs
  from the page), private halves in function secrets.

**`receipt-scan`** — OpenAI `gpt-4o-mini` vision, returning a draft the add-expense form pre-fills.
It is a **suggestion the user edits, never an auto-save**; it is **rate-limited per user** via
`receipt_scans`, recording the attempt *before* the paid call so a failing loop burns the ceiling and
not the bill (a paid call reachable by any member is a cost-DoS); and it **fails open to manual**
everywhere — no key, rate limit or AI error leaves the form manual. **No key is the current state**
(portfolio mode, 2026-11-30: `OPENAI_API_KEY` unset on both projects). The function then answers
`503 {error:'not_configured'}`, and the client tells that apart from a failure — functions-js puts
the `Response` on the error's `.context`, which `isNotConfigured()` reads — so the form says scanning
is switched off instead of inviting a retry. Turning it back on is `supabase secrets set` per project.

**`demo-session`** — mints a magic-link `hashed_token` for the demo protagonist, looked up **by id**
from `demo_accounts` (a visitor who changed the account's email through GoTrue must not break the
demo for everyone after them). Metered before any auth work; 503 when there is no protagonist or the
account is banned; 405 on anything but POST. Boundary suite: `audit:e2e:demo-session`. **Deploy
`receipt-scan` before the demo account exists on a project**: the pre-demo function ignored the
meter's `'demo'` verdict and proceeded to OpenAI.

**`itinerary-feed`** — see `docs/areas/itinerary.md`. The one public function; the URL is the entire
boundary, every refusal is an identical 404, and its fail-first was run by mutating and redeploying
the real artifact.

## The service worker is not one of these

`public/sw.js` has push handlers and **no fetch handler**, and `scripts/service-worker.test.mjs` pins
the absence: no request passes through worker code, so the stale-chunk recovery and every caching
invariant hold by construction.
