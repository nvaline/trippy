# Accepted tradeoffs

Deliberate decisions. `trippy-auditor` reads this before every run and does **not** report anything
listed here.

Each entry records what was decided, why, and the condition that should make us revisit it. If an
entry's "revisit when" condition has come true, the auditor *may* raise it — but it must say the item
is on this ledger and name what changed.

Seeded 2026-08-02, mostly from reasoning already written into `supabase/schema.sql`'s comments.

---

## Supabase publishable key is committed to the repo

**What:** `src/environments/environment.ts` contains the live project URL and the
`sb_publishable_…` key in plain text, in git.

**Why:** That's what a publishable key is for. It identifies the project; it grants nothing on its
own. Every access decision is an RLS policy, and the key carries no privileges past the
`authenticated`/`anon` role. Hiding it would be theater — it ships in the JS bundle regardless.

**Revisit when:** a *secret* key (`sb_secret_…`, service_role, or any JWT signing key) ever needs to
exist in this app — those must never touch the client or the repo. Also revisit if the app gains a
server/edge-function tier that holds real credentials.

---

## `profiles` is readable by every authenticated user

**What:** `create policy "profiles are readable by authenticated users" … using (true)`.

**Why:** Names and avatars have to render for anyone you share an experience or a friendship with,
and scoping that correctly (member-of-a-shared-experience OR friend OR pending-request counterparty)
would need a recursive policy across three tables for a table that holds no secrets. The columns are
display-facing by nature.

**Revisit when:** `profiles` gains a column that isn't display-facing — a phone number, an address,
anything a stranger shouldn't read. Payment handles (`venmo_handle` etc.) are the closest call
already on the table; if they ever become sensitive, this policy needs splitting by column.

---

## `search_users` requires an exact email match

**What:** The friend-search RPC matches on a normalized exact email and returns at most one row
(`id`, `display_name`, `avatar_url` — deliberately never the email).

**Why:** Requiring the full address means you can only look up someone whose email you already have.
Partial or name-based search would turn the endpoint into a directory to browse. The punctuation
normalization exists so a mistyped dot or plus-tag doesn't defeat a legitimate lookup.

**Known residual:** it is still an oracle — a caller who guesses an address learns whether it's
registered. Accepted at this app's scale as the cost of having a friend-search feature at all.

**Revisit when:** the app has enough users for enumeration to be worth someone's time, or if abuse
appears. The fix then is rate-limiting per caller, not changing the match semantics.

---

## Mock balances on experience cards

**What:** `Experience.balance` is a placeholder; the Expenses tab is a stub.

**Why:** Expenses are MVP item 3 and simply aren't built yet. The placeholder keeps the card layout
honest about where the number will go.

**Revisit when:** expenses ship — at which point this stops being a placeholder and becomes wrong.
(The auditor should still report *missing expense functionality* under dimension 5; this entry only
covers the mock balance value itself, not the absent feature.)

---

## Nominatim geocoding is called directly from the browser

**What:** `src/app/map/geocoding.service.ts` fetches OpenStreetMap's Nominatim from the client,
identifying itself via the default `Referer` (browsers won't let `fetch` set `User-Agent`).

**Why:** Documented in the service. At personal-project request volume this is within Nominatim's
usage policy, and proxying it through an edge function to set a proper `User-Agent` isn't worth a
whole server tier yet.

**Known residual:** user-typed location text and our origin leave the app to a third party.

**Revisit when:** the app gets a server tier for any other reason (move the call behind it), traffic
grows past hobby scale, or `index.html` gains a stricter referrer policy — which would silently
remove the only identification we send. The service's own comment is the tripwire for that last one.

---

## `chat_messages` is in the `supabase_realtime` publication

**What:** `alter publication supabase_realtime add table chat_messages;`

**Why:** Live chat needs it, and RLS still applies to realtime — subscribers receive only rows their
policies allow.

**Revisit when:** another table joins the publication. Each addition needs the same "does RLS
actually scope this?" check, and the answer isn't automatically yes for tables whose policies lean on
subqueries.
