# Accepted tradeoffs

Deliberate decisions. **All ten audit lanes** read this before every run — `AUDITOR-CONVENTIONS.md`
rule 5 binds every one of them — and none reports anything listed here. (This line addressed itself
to `trippy-auditor` alone until 2026-08-07, F-211, which read as though the other nine were free to
re-report.)

**An entry whose `Revisit when` has fired is not an acceptance any more.** Record the outcome in the
entry itself, on the day it fires. Three entries below fired their triggers and said nothing for
days — the reasoning stayed in a round's notes, so the next lane had to re-derive it from a file that
still described the world before the trigger.

Each entry records what was decided, why, and the condition that should make us revisit it. If an
entry's "revisit when" condition has come true, the auditor *may* raise it — but it must say the item
is on this ledger and name what changed.

**Scope matters.** An entry can accept an *omission* without accepting its *consequence*. Where that
applies the entry says so explicitly, and the auditor should still report the consequence. A ledger
that silences real findings is worse than no ledger.

Seeded 2026-08-02 from reasoning already written into `supabase/schema.sql`'s comments. Reviewed and
extended the same day, after the first round of audit fixes.

---

## Supabase publishable keys are committed to the repo

**What:** `src/environments/environment.ts` and `environment.development.ts` contain their project
URLs and `sb_publishable_…` keys in plain text, in git — production and dev respectively.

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
already on the table; if they ever become sensitive, this policy needs splitting by column. **Watch
this one:** MVP item 4 (payment deep-links) is the next feature likely to make those handles
load-bearing.

> **FIRED, and this tradeoff was REVERSED for the payment columns — 2026-08-05.** Both revisit
> conditions came true (deep-links shipped 2026-08-03, public signups 2026-08-04), the result was
> reported at HIGH as **F-186**, and the fix went in on both projects by migration
> `20260805052014`: a **column-level grant**, not a policy change. `revoke select on profiles`, then
> `grant select (id, display_name, avatar_url)`; the handles come back only through
> `payment_handles_for()`. `schema.sql:590-605` explains all of it.
>
> So read the paragraphs above as history. What is still accepted is the *policy* being `using
> (true)` for the three display columns. What is **not** accepted, and must not be restored, is a
> table-wide `grant select on profiles` — that re-opens F-186 verbatim, and because the protection
> is a **grant**, it is invisible to anyone who checks the policy and concludes the table is open
> anyway. This entry read as an unqualified acceptance until 2026-08-07 (**F-200**), which made it
> the one file a contributor would consult before doing exactly that.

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

## Nominatim geocoding is called directly from the browser

**What:** `src/app/map/geocoding.service.ts` fetches OpenStreetMap's Nominatim from the client,
identifying itself via the default `Referer` (browsers won't let `fetch` set `User-Agent`).

**Why:** Documented in the service. At personal-project request volume this is within Nominatim's
usage policy, and proxying it through an edge function to set a proper `User-Agent` isn't worth a
whole server tier yet.

**Known residual:** user-typed location text and our origin leave the app to a third party.

**Revisit when:** the app gets a server tier for any other reason (move the call behind it), traffic
grows past hobby scale, or `index.html` gains a stricter referrer policy — which would silently
remove the only identification we send. **Watch this one:** adding a CSP is exactly the change that
would trip this without anyone noticing.

> **FIRED 2026-08-04, benign — and this entry did not say so until 2026-08-07 (F-211).** The CSP is
> no longer "an open item (audit I3)": it shipped with hosting, in `public/_headers`. It permits
> Nominatim explicitly — `connect-src` carries `https://nominatim.openstreetmap.org` and `img-src`
> the OSM tile host — so geocoding and the map still work, verified on the live origin. The
> acceptance is unchanged; what changed is that the hazard it warned about is now a thing that
> *exists and was handled*, rather than a thing to watch for. **If you edit `public/_headers`, those
> two directives are load-bearing** — this is the entry that says why.

---

## `chat_messages` is in the `supabase_realtime` publication

**What:** `alter publication supabase_realtime add table chat_messages;`

**Why:** Live chat needs it, and RLS still applies to realtime — subscribers receive only rows their
policies allow.

**Revisit when:** another table joins the publication. Each addition needs the same "does RLS
actually scope this?" check, and the answer isn't automatically yes for tables whose policies lean on
subqueries.

---

## `anyComponentStyle` budget raised to 12/16 kB

**What:** `angular.json` moved that budget from 4 kB warn / 8 kB error to 12/16.

**Why:** Leaflet's stylesheet moved out of global `styles` into `MapComponent` so it stops being
render-blocking on every route (audit M6). At 11 kB it's over the old ceiling and broke the
production build. The budget exists to catch bloated *application* component CSS, and this app writes
none — everything is Tailwind utilities in templates — so it was guarding nothing.

**Known residual:** it is a genuine loosening, and it now applies to every component, not just the
one with a vendored stylesheet.

**Revisit when:** the app starts writing its own component styles. At that point the right fix is
probably a stricter budget plus an exemption for the vendored file, not this blanket raise.

---

## No `revoke`/`grant` pair on `is_experience_member` / `is_experience_admin`

**What:** Audit L4 pinned `search_path` on both, but deliberately did not add the
`revoke execute … from public` / `grant execute … to authenticated` pair that the three
client-facing RPCs carry.

**Why:** These two are evaluated inside nearly every policy in the schema. A wrong grant breaks the
entire app's read path at once, and unlike the RPCs there is no exploit path behind the change — the
`search_path` pin was the part Supabase's linter actually flags.

**Revisit when:** doing it as part of a change that can be tested against the dev project first, now
that one exists. The reasoning here was "not worth the blast radius blind", not "never".

**Amended 2026-08-03 (F-082).** That trigger fired: the F-057 migration
(`20260803181440_revoke_anon_rpc_execute.sql`) revoked `anon` EXECUTE on all seven client-callable
RPCs, applied to dev first and verified by probe. These two were **excluded on purpose** — they are
not client-callable, they are helpers evaluated inside nearly every policy, and F-057's probe
technique (call the RPC as `anon`, expect `permission denied for function`) cannot cover them,
because nothing calls them directly. So the "test it against dev first" condition is satisfied for
RPCs but *not* for these: the test that would de-risk them is a full read-path exercise, not a
probe. Still open, now for a stated reason rather than by omission.

---

## `NgOptimizedImage` is not used

**What:** Audit L6 added `loading="lazy"` and intrinsic `width`/`height` to the timeline grid,
dashboard cards, calendar and map rows, but did not adopt `NgOptimizedImage`.

**Why:** It wants a stable loader and a predictable URL shape. These are one-off Supabase Storage
signed URLs that expire, plus `picsum.photos` fallbacks — the directive's benefits don't apply and
its constraints do.

**Revisit when:** images move to a CDN, a public bucket, or any stable-URL scheme.

---

## `ItineraryStore` is deliberately still 665 lines

**What:** Audit M10 split a 1,213-line store into six files and stopped with itinerary as one unit.

**Why:** Conflict detection spans items *and* attendee status, and the item detail modal drives
joining, leaving, deleting and inviting from the same shared state. Splitting further means inventing
a mediator between the halves rather than following a seam that's actually there — more structure
than the problem justifies.

**Revisit when:** a genuine seam appears — most likely if item editing lands (audit I2) and brings
its own modal state, or if attendee management grows past what the item modal covers.

---

## `expense_splits` has no INSERT policy

**What:** The audit's M8 fix dropped the dangerous unpinned UPDATE policy but deliberately did not add
the INSERT policy that would make the table writable.

**Why:** Write policies for an unbuilt feature are attack surface with no user behind them. The
policy should land in the same change as the expenses UI, where it can be checked against real call
sites rather than guessed at.

**Resolved 2026-08-03 (the expenses UI shipped).** The policy deliberately did *not* land with the
feature: `create_expense` (security definer) owns both writes, so the shares-sum-to-total invariant
is enforced where the whole set is visible — see `schema.sql`'s `expense_splits` policy block. The
absence is now the design rather than a deferral, and the "expenses cannot be built as designed"
consequence this entry used to leave open is **closed**. Probes hold it in place:
`direct-split-insert-denied`, `create-valid-expense`, `splits-sum-to-expense-amount`.

**Scope:** covers the absent INSERT/UPDATE policies on `expense_splits`. It does not accept any
*other* route to writing a split.

**Revisit when:** a second write path is ever needed — most likely expense *editing* rather than
delete-and-re-add (see the entry below).

---

## Payment deep-links send the trip and expense name to a third party

**What:** Settle-up links open Venmo, Cash App or PayPal with the payee and amount pre-filled. The
Venmo and PayPal URLs carry a `note` of `"<experience name> — <expense description>"`, which lands
in that provider's servers, logs and the payer's payment history.

**Why:** A payment note is how these apps are actually used, and a memo of "Kyoto Autumn 2026 —
Kaiseki dinner" is what makes the payment recognisable to both people weeks later. Both strings are
text the user typed themselves. The alternative — a bare amount — pushes the user to retype the same
information into the other app.

**Scope:** covers the experience name and expense description only. It does **not** accept sending
member names, display names (which are frequently raw email addresses), user ids, or any handle
belonging to a third party. It does not accept trippy handling funds, credentials, or calling a
payment API — these are `<a href>` navigations and nothing more. Adding a provider is fine; adding a
*field* to the note is a new decision.

**Watch this one:** a CSP must still permit these outbound navigations, and
`form-action`/`navigate-to` directives are the ones that would silently break them.

> **FIRED 2026-08-04, benign — recorded here 2026-08-07 (F-211).** A host was chosen (Netlify) and
> the CSP shipped in `public/_headers`. Read before writing this note, because the obvious guess is
> wrong: **`form-action 'self'` *is* declared.** It does not touch these links, because
> `form-action` governs *form submissions* and every payment link is an `<a href>` top-level
> navigation. `navigate-to` — the directive that *would* have caught them — is declared nowhere, and
> was dropped from the spec and never shipped in browsers, so it is not a lever anyone can pull by
> accident.
>
> So the deep-links work, and they are safer than the original warning assumed. The live risk is
> narrower than "a CSP": it is specifically **turning any payment link into a form submission**, at
> which point `form-action 'self'` blocks it and no build fails.

**Revisit when:** a payment API integration is ever considered (`CLAUDE.md` Open decisions records
why it wasn't), or if `display_name` ever ends up in a note.

---

## Editing an expense is delete-and-re-add, not an edit

**What:** There is no way to change an expense after creating it. The UI offers delete, and the user
re-adds a corrected one. `expenses` has no UPDATE policy and `create_expense` is the only write path.

**Why:** An expense and its splits are one atomic fact — the shares must sum to the total, and every
participant must be a member. `create_expense` enforces that over the whole set in a single definer
call. An edit would have to re-derive and replace the split rows while preserving `is_paid` on the
ones already settled, which is a materially harder invariant than "create it correctly once" and the
exact thing `create_expense` exists to keep atomic. Delete-and-re-add reuses the invariant that is
already probed, at the cost of losing settlement state — acceptable while an expense is typically
corrected within minutes of being entered.

**Scope:** covers the absence of an edit *affordance*. It does not accept data loss on a path a user
would reasonably expect to be safe: if delete-and-re-add ever silently discards `is_paid` on a split
someone had settled, that is a real finding.

> **The Scope line FIRED — filed as F-220 (round 22), fixed 2026-08-07.** Deleting a settled expense
> was exactly the silent version: the confirm read "Confirm delete" whether it was erasing nothing or
> erasing the only record anywhere that a debt was repaid. The fix is **informed consent, not a
> block**: the confirm now names who settled and how much ("Dana already settled $20.00 of this
> expense…") and the button re-labels to "Delete anyway" — so the acceptance above is *unchanged*,
> delete-and-re-add stays the edit path, and the data loss it costs is now chosen rather than
> stumbled into. Guarded by `expenses-delete-warning.spec.ts`, which was run against the old markup
> and failed on exactly the warning's absence.
>
> Still true, and still accepted only implicitly: the debtor is told nothing when their settled
> record is deleted — the warning informs the *payer*, who is the one person with the power and the
> least at stake. If expenses start outliving settlement in practice, the honest next step is a
> notification trigger in the F-143 family, and this entry's "Revisit when" is the tripwire.

**Recorded 2026-08-03 (F-081).** This decision had been referred to as deliberate in three audit
reports and in an agent definition, and was written down nowhere — the shape this ledger exists to
prevent.

**Revisit when:** expenses become long-lived enough that correcting one after settlement is normal,
or when someone asks for it.

---

## The baseline migration was edited after being marked applied

**What:** `20260802202451_baseline_deployed_schema.sql` was recorded as applied on production via
`migration repair`, then later edited to declare `pgcrypto` and schema-qualify `gen_random_bytes`.

**Why:** Editing an applied migration is normally wrong. It was correct here because this one has
never executed anywhere: production has it marked applied without running it, so the edit only
affects databases built from zero — of which there were none until the dev project was provisioned,
which is what surfaced the missing extension in the first place.

**Scope:** covers this specific edit. Editing any migration that has genuinely run somewhere is still
wrong and should be reported.

**Revisit when:** never, for this file — but the same reasoning does not extend to any other
migration.

---

## Deleted comment text is retained in `deleted_comments`

**What:** Deleting a comment is a soft delete. The thread shows "Comment deleted" and the body is
cleared from `comments`, but the original text is copied to `deleted_comments` first, along with who
wrote it, who deleted it, and when.

**Why:** Asked for deliberately (2026-08-03): so the tombstone can grow more detail later without a
backfill, and so a "where did that comment go" report can actually be answered. The table has RLS
enabled and **zero policies**, so PostgREST serves it to nobody — the text is reachable only through
the dashboard or a service-role key, neither of which the app holds.

**Scope:** covers retaining the text *in a table no client role can read*. It does **not** accept the
body being readable through the API, appearing in any client query, or the `comments` row keeping its
body after deletion — all three are real findings if they ever appear.

**Retention (decided 2026-08-03, closing F-060):** archived text lives until the author's account is
deleted, then cascades away with it — both profile FKs are `on delete cascade`
(`20260803185117_deleted_comments_cascade_on_account_deletion.sql`), so the archive no longer blocks
a future account-deletion path. **No time-based TTL, deliberately**: the archive exists for
debugging and future detail, and pruning it on a clock would undercut that without a privacy
requirement asking for it. The absence of a TTL is now a decision, not an omission — the auditor
should not re-report it as a gap.

**Revisit when:** the app gains a privacy policy (which may impose the TTL this entry declines), or
when account deletion is actually built — the cascade is designed for it but has never been
exercised. Also if moderation lands, since `deleted_by` starts differing from `author_id` at that
point.

---

## An access token stays valid for up to an hour after the session is revoked

**Decided 2026-08-03**, when fixing F-131. JWT expiry stays at Supabase's 1-hour default.

Revoking a session — by signing out, or by changing a password — invalidates the **refresh** token
immediately, and nothing else. The access token already in a browser's memory keeps working until
its own `exp`. Round 9 measured this: after a password change from device A, device B's
`refreshSession` returned `Invalid Refresh Token: Refresh Token Not Found` while a
`PATCH /rest/v1/profiles` from that same tab still answered **"Profile saved."**, with ~58 minutes
of token life remaining.

**Why:** this is how stateless JWTs work, not a defect in this app, and no client change can close
it. The only lever is shortening the expiry in the dashboard. That was declined for now because the
cost is concrete and the benefit is speculative at this stage: F-126 has the profile being re-read
on **every** `TOKEN_REFRESHED`, so quartering the expiry to 15 minutes quadruples a request pattern
that is already known-wasteful, and the app currently has zero production users to protect.

**Scope:** accepts the **latency**, not the consequences of ignoring it. Still real findings if they
appear: any UI that claims other devices were signed out *immediately*; any security control whose
correctness depends on revocation being instant; and F-131's separate half — that a password could
be changed without proving ownership — which was **fixed**, not accepted. The current profile copy
("Changing your password signs you out on your other devices") is deliberately tenseless rather than
immediate, and should stay that way.

**Measured, not remembered:** `audit/probes/suites/password-change.mjs` re-measures the window
every run, so this entry can be re-examined against a number. Latest (2026-08-03):
`refresh revoked=true; access token still accepted=true; ~60 min of life remained`.

**Revisit when:** F-126 is fixed, which removes the main objection to a shorter expiry; or when real
users exist, since the window matters in proportion to what is behind it; or if a stolen-session
incident ever happens, at which point 15 minutes is cheap.

> **The "real users" trigger FIRED on 2026-08-04**, when production reopened for signups — so the
> clause above reading "the app currently has zero production users to protect" is **false**, and has
> been since that day (**F-201**). It is left in place rather than deleted because it is the *stated
> reason* for the decision and striking it silently would leave a decision with no visible basis.
>
> **The acceptance still stands**, on the two reasons that survive: no client change can close the
> window, and F-126's re-read-on-every-refresh makes a 15-minute expiry four times as wasteful as it
> already is. What is gone is the third reason, which was the one that made it cheap. Re-decide this
> when F-126 lands — at that point the objection is only latency, and 15 minutes is worth costing.
>
> The general form of this mistake is on the board too: `CLAUDE.md` warns that "every 'zero users, so
> low stakes' judgement … should be re-read" after 2026-08-04, and this entry is the one that warning
> is about.

---

## Expenses, itinerary and ideas stay unpaginated

**Decided 2026-08-04**, alongside F-163's fix. Chat and the photo timeline were paginated because
both cross PostgREST's silent 1,000-row cap on a normal trip — chat fatally. The three remaining
unbounded list queries were left as full fetches: `expenses` (`expenses.store.ts`), `itinerary_items`
(`itinerary.store.ts`) and `ideas` (`ideas.store.ts`).

**Why:** their realistic ceilings are two orders of magnitude under the cap. A trip with 1,000
expenses, 1,000 itinerary items, or 1,000 ideas is not a trip. Paginating them would add "load more"
UI and its test surface to serve volumes that will not occur, and — unlike chat — their fetch
direction is not even the dangerous one.

**Scope:** accepts *not paginating* these three. It does **not** accept a list silently truncating if
one somehow approaches 1,000 — that would still be F-163's defect, just relocated. The shared
`fetchPage` helper (`page-query.ts`) exists and would drop straight in.

**Revisit when:** any single experience's expenses, itinerary items or ideas approach ~500 — or when
a feature makes any of them grow faster than a human enters them (a receipt-import or
recurring-expense feature would do it to expenses).

---

## An experience's name cannot be changed after it is created

**What:** `update_experience` writes `location`, `start_date` and `end_date` only. There is no
rename — not in the UI, not in the RPC's argument list, and not through the table (which has no
UPDATE policy at all). Decided 2026-08-05, the day after F-142 shipped the edit screen, which
originally did include the name.

**Why:** The name is the shared reference point every member already holds. It is in the chat they
have read, the invite they accepted, and the dashboard card they recognise. Letting the creator
rename it after people join moves that underneath everyone else, silently and with no history —
unlike an itinerary edit, which rewrites its own chat announcement so the change is visible where
the original claim was made.

The parameter is **absent rather than ignored**. A function that accepts a name and discards it is
a trap for the next caller, and the argument list *is* the whitelist — that is the entire reason
this is a security-definer RPC instead of an UPDATE policy.

**Scope:** this accepts the *omission*, not every consequence of it. A misspelled name is currently
permanent for the life of the experience, and the only correction is delete-and-recreate — which is
exactly the workaround F-142 and F-145 were filed to remove. An auditor may still report that
consequence; what it may not report is "the edit screen forgot the name field."

**Revisit when:** users actually hit the typo case, or an experience outlives its name for a real
reason (a trip that moves city, a wedding that changes venue). The answer then is a rename the
members can *see* — a system chat message, the way `sync_chat_with_itinerary_item` handles an
itinerary edit — not a quietly re-added parameter.

---

## GoTrue accepts any loopback redirect, regardless of Site URL or allow-list

**What:** `redirect_to=http://127.0.0.1:<any port><any path>` — the whole of `127.0.0.0/8` and `::1`
in any spelling, on any scheme — is accepted by GoTrue on **both** projects, no matter what the Site
URL and Redirect URLs are set to. F-134. Re-measured 2026-08-07 (unchanged since 2026-08-04;
production still `https://itrippy.net`, GoTrue still v2.195.0).

**Why:** it is deliberate upstream behaviour with no switch to turn off. `IsRedirectURLValid` in
`supabase/auth` (`internal/utilities/request.go`) short-circuits before the allow-list is ever
consulted:

```go
} else if ip := net.ParseIP(refurl.Hostname()); ip != nil {
    return ip.IsLoopback()
}
```

The neighbouring comment gives the reason — *"The port check is skipped for loopback addresses,
since per RFC 8252 Section 7.3 native apps must be allowed to use variable port numbers"* — and the
behaviour is unconditional: there is no configuration field gating it, in our version or in current
master. So the 2026-08-04 report's fix #1 ("ask Supabase whether it can be disabled per project")
has its answer in the source: no such setting exists. A feature request is still fair; expect
"working as intended".

Two further facts, both verified rather than reasoned:

- **PKCE does not fix it, and must not be mistaken for a fix.** `getFlowFromChallenge()` selects the
  flow purely from whether the *caller* sent `code_challenge`, and the attacker calls
  `POST /auth/v1/recover` directly. Omitting the challenge yields an implicit-flow link with tokens
  in the fragment, whatever our own client is configured to do. Setting `flowType: 'pkce'` would
  change only trippy's own links.
- **The tokens arrive in the URL fragment**, confirmed live: a recovery `verify` against a loopback
  candidate returns `Location: http://127.0.0.1:8080/x#error=...`, so a success carries
  `#access_token=…` the same way. Fragments are never sent to the server, so a listener that merely
  logs request paths captures nothing — the attacker needs a loopback service that serves an HTML
  page whose JavaScript reads `location.hash`. That requires code execution on the victim's own
  machine, or an unprivileged local account on a machine they share (loopback is shared across user
  accounts on one host), which is the sharpest realistic scenario.

**Scope:** this accepts the *platform behaviour*, which is not ours to change — **not** its
consequences, and not any of our own choices around it. An auditor may still report: a widening of
the boundary (rules 1, 2 and 4 in `CLAUDE.md` are ours to keep tight); anything that makes a
crafted-`redirect_to` reset easier to land, such as a recovery email template that does not tell the
recipient to ignore an unrequested reset; a token lifetime longer than it needs to be; or a
`safeReturnUrl` regression, which is a separate defence on a separate path. Filing "GoTrue accepts
loopback" again is what this entry forecloses, and only that.

**Revisit when:** Supabase ships a per-project switch or a "require PKCE" option; or GoTrue's
behaviour changes (re-measure with `audit/probes/archive/auth/2026-08-04-redirect-boundary.mjs` —
read-only, an invalid token consumes nothing and sends no mail); or trippy ships a native app, at
which point the exemption stops being purely a liability and starts being the thing it exists for.
