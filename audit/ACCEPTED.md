# Accepted tradeoffs

Deliberate decisions. **All ten audit lanes** read this before every run — `AUDITOR-CONVENTIONS.md`
rule 5 binds every one of them — and none reports anything listed here. (This line addressed itself
to `trippy-auditor` alone until 2026-08-07, F-211, which read as though the other nine were free to
re-report.)

**An entry whose `Revisit when` has fired is not an acceptance any more.** Record the outcome in the
entry itself, on the day it fires. This has been the file's weakest habit by a distance: a
2026-08-07 sweep found **eight** entries whose triggers had fired without being recorded, several of
them weeks old, and one — `search_users` — still arguing from a premise the schema had already
falsified. The reasoning had usually been worked out somewhere, in a round's notes or a code comment,
just not here, which is the only place ten lanes are told to look.

Two habits fall out of that, and they are the useful part of this preamble:

- **A fired trigger with no decision is a *deferral*, not an acceptance**, and the entry should say
  so in those words. Two entries below currently sit in that state on purpose — the token expiry and
  the theme key — because both need a call that is not the repository's to make.
- **An entry may be wrong, not just stale.** When the reason no longer holds, rewrite the reason
  rather than appending a note that leaves the original argument standing. `search_users` is the
  worked example.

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

**This trigger is scheduled to fire by the mobile roadmap, not by accident.** Push notifications are
`docs/mobile-evaluation.md`'s item 7 and, in its words, "the core of the mobile value case" — and
push requires FCM/APNs credentials, which are exactly the secrets this entry says must never be
client-side. So the day push is started is the day a server tier exists and this entry needs
re-reading, in the same change rather than after it. Two consequences worth having written down
before then: a native bundle is trivially unpackable, so nothing new may be hidden there either; and
the Nominatim entry's "isn't worth a whole server tier yet" reasoning expires at the same moment,
because the tier will exist.

> **Fired — 2026-08-15, recorded 2026-08-24 (F-317).** It fired the way this entry said it would:
> push shipped, and with it a server tier. There are now **four** Edge Functions —
> `storage-sweep`, `push-sender`, `receipt-scan`, `itinerary-feed` — holding
> `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_SECRET_KEYS`, `VAPID_PRIVATE_KEY` and `OPENAI_API_KEY`.
>
> **The acceptance stands, and the rule it protects is being honoured.** Every one of those secrets
> is platform-injected or owner-set as a function secret; none is in git, in CI, or in a bundle.
> What ships in `src/environments/` is still only the publishable key and the VAPID **public**
> half, which is deliberate — `subscribe()` runs from the page. `.env.audit` is gitignored.
> Both pre-registered consequences also hold: nothing new has been hidden client-side, and a native
> bundle would still be trivially unpackable.
>
> The knock-on it predicted is real and is recorded in the two geocoding entries below: their
> "no server tier" premise expired on this date, so both now decline a proxy on request volume
> alone.
>
> **This is the most self-aware trigger in the file and it still fired silently for nine days**,
> which is the strongest argument available that "record it on the day" needs a mechanism rather
> than a habit.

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

> **The other half fired too, and this time the acceptance survived — 2026-08-09 (F-235).** The
> "the columns are display-facing by nature" premise was measured false in a way this entry never
> anticipated: not a *new* non-display column, but `display_name` ceasing to be display-facing,
> because `handle_new_user` filled it with the raw email. The directory was therefore handing every
> signed-in account a list of real addresses — 5 of 12 dev profiles, probed.
>
> The fix was **the data, not the policy**: migration `20260809211111` stops the trigger writing an
> address and rewrote the rows that held one. So `using (true)` and the column grant both stand
> exactly as described above, and the premise is now true rather than merely asserted.
>
> The general lesson is the one this entry keeps teaching: a premise about what a column *contains*
> decays without anything failing. The probe that measures it lives in
> `audit/probes/suites/security-fixes.mjs` (`f235-directory-exposes-no-email-addresses`), so it is
> now checked rather than believed.

> **Fired a third time the same day, and this time in advance — 2026-08-09.** `profiles` gained
> `first_name` and `last_name`: real names, and the clearest example yet of a column that is *not*
> display-facing, which is this entry's stated revisit condition. Unlike F-186 and F-235, the
> condition was recognised **before** the column shipped rather than after, so the answer went in
> with it: neither name is in the select grant. Other members see `display_name`; the owner reads
> their own through `own_profile_names()`, the same shape as `payment_handles_for()`.
>
> So the acceptance stands unchanged for a third time, and for the third time what kept it true was
> a column-level grant rather than a policy. `audit/probes/suites/profile-names.mjs` attempts the
> read and is refused — `permission denied for table profiles` — with a paired probe proving the
> display columns still work, because a denial-only suite passes just as happily against a table
> nobody can use.

> **Fired a fourth time — 2026-08-20, recorded 2026-08-24 (F-315).** `20260820201704_add_zelle_handle`
> added `zelle_handle`, which this entry's revisit condition names almost literally: its own schema
> comment calls it *"an email address or US mobile number, not a username"*, and the trigger reads
> *"a phone number, an address, anything a stranger shouldn't read"*. The answer was again a column
> grant rather than a policy change — measured, `zelle_handle` is `select=false, update=true` — and
> it reaches co-members only through `payment_handles_for()`, exactly as the previous three firings
> were handled. **The acceptance stands for a fourth time.**
>
> One question it raises that the previous three did not, recorded here rather than answered:
> `payment_handles_for()` returns the contact to **every co-member of any shared experience**, not
> only to a counterparty in an unsettled expense. For a Venmo nickname that is unremarkable; for a
> phone number it is a wider audience than the three handles beside it. The client mitigates it
> behind a tap (the contact is absent from the DOM until pressed, pinned by spec) — but that is a
> render control, not a grant. **Referred to `trippy-security-auditor`;** this entry does not accept
> the co-member scope for a phone number, it only records that nobody has decided it.
>
> **Security verdict — 2026-08-24 (F-325).** Executed against dev: a co-member does get `zelle_handle`
> via `payment_handles_for([id])` with no expense between them, while a direct `profiles` select is
> denied. The scope is **defensible** — it matches the three handles beside it, the settle-up use
> case, and Zelle is opt-in — so this is not graded a defect. But because Zelle is PII (email/phone)
> where the others are nicknames, narrowing its visibility to expense-counterparties is reasonable
> hardening left to the owner. This entry may accept the co-member scope explicitly, or the schema may
> narrow it; today it does neither, which is the only thing that is wrong.
>
> Note the enumeration in `schema.sql`'s F-186 comment was stale in the same place and was corrected
> the same day: three columns named, six actually excluded.

---

## `search_users` requires an exact email match

**What:** The friend-search RPC matches on a normalized exact email and returns at most one row
(`id`, `display_name`, `avatar_url` — never the `email` column). The punctuation normalization exists
so a mistyped dot or plus-tag doesn't defeat a legitimate lookup.

**Why:** it keeps the feature from *behaving* like a people-search. You look someone up because you
already have their address, which is how a friend request between two people who know each other
actually starts.

> **REWRITTEN 2026-08-07. This entry used to claim the exact match was an anti-enumeration
> control. It is not, and reading it as one could talk an auditor out of the finding that matters.**
>
> The original argument was that partial or name-based search "would turn the endpoint into a
> directory to browse". That control does nothing, because **the directory is already browsable
> without it**: `schema.sql` grants `select (id, display_name, avatar_url, theme_preference,
> created_at)` on `profiles` to `authenticated` under a `using (true)` policy, so any signed-in user
> can read the entire user table in one request and never call this RPC. Both paths require
> authentication, so the match semantics gate nothing an attacker does not already have.
>
> The second claim — "deliberately never the email" — is true of the SQL and **false of the data**.
> `display_name` defaults to the raw address (`handle_new_user`) and `presentableName()` masks that
> in the UI only, on one render path of four. **F-124** names this entry by name as something it
> defeats; the ledger knew and the acceptance did not.
>
> So: what is accepted here is a *product* choice about how friend search behaves. The actual
> anti-browsing boundary is the `profiles` grant, and that is **F-235, open** — an auditor should
> report it, and this entry forecloses nothing about it.

**Known residual:** the RPC is an oracle — a caller who guesses an address learns whether it is
registered. **Discharged for a few hours on 2026-08-09 and then live again** — see the two notes
below, in order.

> **F-235 WAS DECIDED — 2026-08-09, and the decision was "the data, not the policy."** The
> directory stays readable: the `using (true)` policy and the `select (id, display_name,
> avatar_url, theme_preference, created_at)` grant are both unchanged, so the paragraph above
> remains true — any signed-in user can still read the whole user table in one request, and this
> RPC's match semantics still gate nothing.
>
> What changed is the *second* claim. "Deliberately never the email" is now true of the data as
> well as the SQL: migration `20260809211111` gives `handle_new_user` a `display_name_from()` that
> reduces a whole address to its local part, applied to the signup metadata as well as the email,
> and backfilled the rows that already held one. Probed on dev either side — 5 of 12 profiles were
> addresses before, 0 of 12 after. So enumerating `profiles` yields the headcount, the signup times
> and a list of names; it no longer yields a list of email addresses.
>
> This entry's product choice is unaffected and stands.

> **The residual is gone, because the thing being matched changed — 2026-08-09.** `search_users` now
> matches an exact **username**, not an exact email (migration `20260809215419`). The oracle was
> only ever a problem because the key was private: guessing `dana@example.com` and being told it
> resolved revealed that a real person's address is registered here. A username is public by design
> — it is how people are meant to find each other — so guessing one reveals that a public handle is
> taken, which is not a disclosure.
>
> Probed on dev either side: `dev4` is findable by handle, and `dev4@trippy.local` matches nothing
> (`audit/probes/suites/username.mjs`). The exact-match rule is unchanged, and so is everything this
> entry says about *why* it is exact — a partial search would still turn this into a directory to
> browse.
>
> The first version of that probe searched the caller's **own** address and passed against the
> un-migrated function, because `search_users` has always excluded `id <> auth.uid()`. Worth knowing
> if this is ever re-verified: the probe must use another account's address, and prove that account
> is findable by handle first.

> **REVERSED the same day — 2026-08-09, hours later. The residual is live again.** The username was
> removed (migration `20260809223233`): it was not becoming a sign-in credential and was to play no
> role in the app, so keeping a not-null unique column no user could see or set would have been
> designed-but-unbuilt schema. `search_users` went back to matching an exact **email**, exactly as
> the paragraphs above this note describe.
>
> The note before this one is left standing rather than deleted, because "we tried this and it
> worked, then removed it for an unrelated product reason" is the useful record — and because the
> next person to reach for a username should know the search oracle is what it buys.
>
> Measured, not assumed: `audit/probes/suites/profile-names.mjs`'s
> `search-answers-to-an-email-again` resolves another account's address on dev and reports *"the
> oracle is open, as accepted"*. This entry is therefore describing something executed today.

**Revisit when:** abuse appears, where the fix is rate-limiting per caller rather than changing the
match semantics. (The F-235 half of this condition is discharged above; the oracle half was
discharged and then reopened, and stands.)

**Watch this one, for mobile:** "find friends from your contacts" is the most predictable feature
request of a native app, and it *is* the directory-browsing this entry declines. Decide F-235 before
anyone builds it, not after — a contacts importer built on top of a wide-open `profiles` grant is a
very different product than one built on a narrow RPC.

---

## Nominatim geocoding is called directly from the browser

**What:** `src/app/map/geocoding.service.ts` fetches OpenStreetMap's Nominatim from the client,
identifying itself via the default `Referer` (browsers won't let `fetch` set `User-Agent`).

**Why:** Documented in the service. At personal-project request volume this is within Nominatim's
usage policy, and proxying it through an edge function to set a proper `User-Agent` was judged not
worth a whole server tier. **That premise expired on 2026-08-15 (F-317):** a tier now exists (four
Edge Functions), so a proxy costs one more function rather than an architecture. Still declined —
but now on request volume alone, which is the only remaining reason.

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
>
> **And they stop existing under Capacitor.** `public/_headers` is a *Netlify response header*. A
> WebView loading bundled assets receives no response headers at all, so the CSP that currently
> permits Nominatim — and, more to the point, the CSP that currently *constrains* everything else —
> is simply absent in a native shell. This entry's residual ("user-typed location text and our origin
> leave the app to a third party") is unchanged, but the sentence above must not be read as "the CSP
> has this covered" once there is an app. Re-declaring the policy in the Capacitor config is a
> prerequisite, not a polish item (see F-196's future-vulnerability register, which reaches the same
> conclusion from the other direction).

---

## `chat_messages` is in the `supabase_realtime` publication

**What:** `alter publication supabase_realtime add table chat_messages;`

**Why:** Live chat needs it, and RLS still applies to realtime — subscribers receive only rows their
policies allow.

**Revisit when:** another table joins the publication. Each addition needs the same "does RLS
actually scope this?" check, and the answer isn't automatically yes for tables whose policies lean on
subqueries.

**The direction that actually breaks is the reverse (F-286, measured 2026-08-14):** a
`postgres_changes` binding added *without* its table in the publication silences the **entire
channel** it shares — chat included — while `subscribe()` still reports `SUBSCRIBED`, no
`CHANNEL_ERROR`, nothing. One binding is enough (four-arm trial:
`audit/probes/archive/collab/2026-08-14-channel-binding-trap.mjs`). So the obvious way to make the
itinerary live — hanging a binding on the channel that already exists — breaks chat invisibly.
`scripts/realtime-publication.test.mjs` enforces the pairing: every binding's table must appear in
an `alter publication supabase_realtime add table` in `schema.sql`.

> **Fired — 2026-08-21, recorded 2026-08-24 (F-316).** `chat_message_reactions` joined the
> publication in `20260821014633_add_chat_message_reactions`, so it now holds **two** tables, not
> one. This entry's trigger is calibrated for exactly this case — *"the answer isn't automatically
> yes for tables whose policies lean on subqueries"* — and the new table's three policies **do**:
> `exists (select 1 from chat_messages ... is_experience_member(...))`.
>
> The check was done and passed: the policies mirror `reactions`' own, scoping through
> `chat_messages.experience_id`, and the publication row was added in the same migration that
> created the table, per F-286's rule. **The acceptance stands for two tables.** What was missing was
> only this note — and future additions are now self-announcing, because
> `realtime-publication.test.mjs` fails if a binding's table is not published.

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

> **Measured 2026-08-24 (F-318): the set is five, not two.** Functions executable by `PUBLIC` on
> dev:
>
> | function | status |
> |---|---|
> | `is_experience_member` | **deliberate** — this entry |
> | `is_experience_admin` | **deliberate** — this entry |
> | `is_list_experience_member` | **omission**, not covered by this acceptance |
> | `display_name_from` | pure text helper; nothing to reach |
> | `normalize_search_email` | pure text helper; nothing to reach |
>
> `is_list_experience_member` is the one that matters: its two siblings written for the same
> reason, `is_idea_experience_member` and `is_itinerary_item_experience_member`, both carry the
> `revoke … from public, anon` / `grant … to authenticated` pair. It carries neither, and
> `schema.sql`'s comment on it does not mention grants at all. The exposure is small — called as
> `anon`, `auth.uid()` is null and it answers about an arbitrary user id, so it is a membership
> oracle keyed on two uuids the caller must already hold — but **this entry does not accept it**.
> **Referred to `trippy-security-auditor`.**
>
> **Security verdict — 2026-08-24.** Confirmed on dev: `anon` executes `is_list_experience_member`
> and it answers a real membership question (TRUE for a member, FALSE for a non-member); both
> siblings refuse `anon`. This is **already the security lane's open F-283** (a hazard, not accepted)
> — the fix is the sibling's two lines (`revoke … from public, anon` / `grant … to authenticated`),
> whose blast radius is narrow (two shopping policies) and testable on dev, so it should simply be
> closed rather than left here. This entry's own scope (the two policy-wide helpers) is unchanged.

**Amended 2026-08-03 (F-082).** That trigger fired: the F-057 migration
(`20260803181440_revoke_anon_rpc_execute.sql`) revoked `anon` EXECUTE on all seven client-callable
RPCs, applied to dev first and verified by probe. These two were **excluded on purpose** — they are
not client-callable, they are helpers evaluated inside nearly every policy, and F-057's probe
technique (call the RPC as `anon`, expect `permission denied for function`) cannot cover them,
because nothing calls them directly. So the "test it against dev first" condition is satisfied for
RPCs but *not* for these: the test that would de-risk them is a full read-path exercise, not a
probe. Still open, now for a stated reason rather than by omission.

> **The stated blocker has dissolved — 2026-08-07.** That amendment's reason was that no test
> existed which would catch a broken read path. There are now three, built for other findings and
> each exercising the policies these two helpers are evaluated inside, across multiple real accounts:
> `invite-flow-e2e.mjs` (22 assertions, three accounts), `member-removal-e2e.mjs` (17) and
> `edit-permissions-e2e.mjs` (15). A grant that broke the read path would fail all three loudly.
>
> This is therefore no longer "not worth the blast radius blind" — it is not blind any more. What
> remains is a judgement about whether the change is worth making at all, given the entry's own
> observation that there is **no exploit path** behind it: the two helpers are not client-callable,
> and F-057 revoked `anon` EXECUTE on everything that is. Left accepted on that basis alone, which is
> a narrower and more honest footing than the one it stood on before.

---

## `NgOptimizedImage` is not used

**What:** Audit L6 added `loading="lazy"` and intrinsic `width`/`height` to the timeline grid,
dashboard cards, calendar and map rows, but did not adopt `NgOptimizedImage`.

**Why:** It wants a stable loader and a predictable URL shape. These are one-off Supabase Storage
signed URLs that expire, plus `picsum.photos` fallbacks — the directive's benefits don't apply and
its constraints do.

**Revisit when:** images move to a CDN, a public bucket, or any stable-URL scheme.

> **PARTLY FIRED, and the entry is now only half right — 2026-08-07.** The `avatars` bucket is
> `public: true` (`schema.sql`) and objects live at the stable path `<user_id>/avatar`. That is
> precisely the "public bucket / stable-URL scheme" this trigger names, and it has been true since
> avatars shipped.
>
> The reasoning survives for the **timeline and covers**, which is where the argument was actually
> about: `media` is private, read through expiring signed URLs, and `NgOptimizedImage` genuinely
> cannot help there. It does **not** survive for avatars, where the only thing standing between the
> current markup and the directive is the `?t=` cache-buster appended on upload — a deliberate choice
> to defeat caching on a stable path, which is the opposite of what the directive wants.
>
> Narrowed rather than reversed: adopting it for avatars alone would mean two image idioms in one
> app for a handful of 28–64px images, which is a worse trade than the one it fixes. But the entry
> may no longer be cited as "no image in this app has a stable URL", because one class of them does.

---

## `ItineraryStore` is deliberately not split

**What:** Audit M10 split a 1,213-line store into six files and stopped with itinerary as one unit.

> **No line count in the title, deliberately (F-322, 2026-08-24).** It read "665 lines"; the
> 2026-08-07 note inside already corrected that to 816 and left the heading alone; `wc -l` now
> returns **1,023**. Twice wrong in the same direction is the shape this file's preamble warns
> about, so the number is gone from the title rather than corrected a third time. The growth since
> the correction is travel-plan row derivation, agenda/calendar view state and the feed sheet — none
> of which introduced the seam this entry says would justify a split. **Judge the seam, not the
> number:** the trigger below is unchanged and is the thing to argue with.

**Why:** Conflict detection spans items *and* attendee status, and the item detail modal drives
joining, leaving, deleting and inviting from the same shared state. Splitting further means inventing
a mediator between the halves rather than following a seam that's actually there — more structure
than the problem justifies.

**Revisit when:** a genuine seam appears — most likely if item editing lands (audit I2) and brings
its own modal state, or if attendee management grows past what the item modal covers.

> **FIRED — item editing landed 2026-08-05 (F-145). Re-argued 2026-08-07, and the answer is still
> "don't split", but the entry could not keep resting on a condition that had been met.**
>
> Two corrections first. The file is **816 lines**, not 665 — a 23% growth the entry never recorded.
> And the predicted trigger happened exactly as written: item editing landed *and* brought its own
> modal state.
>
> What did not happen is the thing that would justify a split. That modal state went into
> `ExperienceDetailComponent`, not the store: the edit form's four fields, its validation, and (since
> F-221) five focus-management methods all live in the component, because the item modal renders in
> the *shell's* template rather than the itinerary tab's. The store gained the write path and the
> conflict check, which is the same reasoning that kept it whole in the first place — conflict
> detection spans items and attendee status together.
>
> So the seam is still not there, and the growth is in a file whose cohesion did not change. Re-argued
> rather than re-asserted, and with a sharper trigger: **split it when a change needs to touch the
> itinerary half without understanding the attendee half, or vice versa.** Line count alone is not
> the signal — 816 lines that read in one pass beat two files with a mediator between them.

---

## Being removed from an experience revokes writes to content you authored

**What:** A member removed from an experience can no longer edit or delete their own rows in it —
comments and media (F-064, 2026-08-03), and ideas, idea votes, expenses, itinerary items and their
own itinerary attendance (F-193, 2026-08-12). Authorship stops conferring rights the moment
membership ends. The rows themselves stay: nothing is deleted on removal, and a removed member's
photo, expense and comment history remain visible to the group.

**Why:** The alternative is worse in both directions. Letting authorship outlive membership means
someone removed from a trip can still reach into it — F-064 measured exactly that, an owner removed
a member and that member's `delete_comment` call still succeeded from outside the experience. And
cascading their content out on removal would rewrite what everyone else owes, with nothing left to
explain it; that is the same arithmetic that made account deletion anonymise rather than cascade
(F-243).

**This entry was owed since 2026-08-03 and was not written.** F-064's migration says in as many
words *"Recorded in `audit/ACCEPTED.md`"*, and it was not — found while adding the F-193 half. The
consequence was real: for nine days ten audit lanes were told to read this file before reporting,
and the deliberate half of a deliberate decision was not in it.

> **Three later tables do not follow this rule (F-323, measured 2026-08-24).** Every DELETE policy
> on member-authored content was checked for a membership clause. Following it and added since:
> `chat_message_reactions` (2026-08-21). **Not following it:** `shopping_lists` and
> `shopping_items` (2026-08-10) and `travel_plans` (2026-08-21) — their DELETE policies key on
> authorship alone, so a removed member can still delete rows in a trip they are no longer in.
>
> Those three are **explicitly not covered by this acceptance**, so a lane that finds them should
> report rather than skip. **Referred to `trippy-security-auditor`.** The general sentence above
> ("authorship stops conferring rights the moment membership ends") is the rule this project
> intends; it is not currently true everywhere.
>
> **Security verdict — 2026-08-24 (F-324).** Executed both ways. Through the PostgREST client a
> removed member's write does **not** take effect: a filtered `.delete()/.update()` references a
> column so the SELECT policy is applied and matches 0 rows, and a filterless write is refused by
> PostgREST — so there is no exploit path today. But a `set role authenticated` + `request.jwt.claims`
> impersonation shows the writes WOULD fire at the DB, and a filterless `delete from shopping_lists`
> cascades an OWNER-authored item away. So the three tables are a genuine **latent** hazard (plus
> `itinerary_items` UPDATE and `shopping_lists` UPDATE, found by enumeration — the same table F-193
> fixed the DELETE on). Filed as F-324, LOW; the fix is to add `is_experience_member(...)` to each,
> matching the eight sibling policies.

**Scope:** covers the *write* revocation on removal, for the nine objects named above. It does not
accept a removed member losing *read* access to anything they are still entitled to see elsewhere,
and it does not accept content being destroyed on removal — that would be a separate decision
nobody has made.

**Revisit when:** a "your content stays, you keep managing it" model is ever wanted — most plausibly
if someone leaves a trip voluntarily (F-236) and wants to withdraw an expense they entered by
mistake. Today they must ask a remaining member, which is a real rough edge and the strongest
argument against this entry.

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

**On mobile, the hazard is a different one entirely — added 2026-08-07.** Two things replace the CSP
worry above the day this ships in a native shell, and neither fails a build:

- **The CSP is gone.** `public/_headers` is a Netlify response header; a WebView serving bundled
  assets gets none of it. So `form-action` stops being a risk to these links — and every *other*
  protection that header provides stops applying too, which is the larger point (F-196).
- **Custom schemes must be declared or the links fail silently.** `venmo://`, `cashapp://` and the
  PayPal equivalents need `LSApplicationQueriesSchemes` in `Info.plist` on iOS and `<queries>`
  entries on Android 11+. Undeclared, the navigation is refused by the platform with no error the app
  can see — the settle-up buttons simply do nothing. Verify against current Capacitor docs; the
  mobile evaluation is explicit that plugin and platform specifics there are not pinned.

**The Scope line above is also the App Store answer**, and worth knowing it is: peer-to-peer
reimbursement between users is an established pattern, and "these are `<a href>` navigations, trippy
handles no funds, no credentials, and calls no payment API" is the sentence a reviewer needs. Keeping
that Scope line true is therefore a store-review concern as well as a security one.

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
exercised.

**Both triggers have now fired, and the entry survives both (2026-08-10).** The privacy policy
shipped (F-172) and imposes no TTL, so the decision above stands rather than being overridden.
Account deletion shipped (F-243), and the cascade **has finally been exercised** — but note what
changed underneath it: `profiles` no longer has a foreign key to `auth.users`, and deletion now
*scrubs* the profile rather than removing it. So `deleted_comments` rows are **not** cascaded away
by a deletion any more; they stay pointed at the anonymous shell. The archived text outlives the
account it came from.

That is a real change to what this entry accepts, and it is accepted knowingly: the table has RLS
with zero policies, so no client role can read it in any case, and the alternative — deleting the
archive when its author leaves — would remove the only record of what a moderated or disputed
comment said. The retention promise in the privacy policy is worded as "an archive of deleted
comments is kept until the author's account is deleted", which is now **wrong**, and that wording
is the thing to fix rather than the design. Also if moderation lands, since `deleted_by` starts differing from `author_id` at that
point.

> **FIRED — the privacy policy shipped (F-172), recorded 2026-08-07. The acceptance survives; the
> assumption underneath it does not.**
>
> The policy does not impose a TTL, and it describes this archive accurately: *"an archive of deleted
> comments is kept until the author's account is deleted."* So the two agree, which is the outcome
> this trigger was watching for.
>
> What the trigger did not anticipate is that the clause it depends on has no implementation.
> **There is no account-deletion path** — F-129 and F-162 are both open — so "until the author's
> account is deleted" currently evaluates to *indefinitely*. The privacy policy's answer is a manual
> one: email `privacy@itrippy.net` and it happens within 30 days.
>
> That is workable for a website and **is not sufficient for an app store.** Apple's guideline
> 5.1.1(v) and Google Play's data-deletion policy both require an app that supports account creation
> to offer account deletion *in the app*. Since native apps are the stated end goal, this stops being
> a deferred nicety and becomes a **release prerequisite** — and the retention model in this entry is
> one of the things that has to work when it is built, because the cascade it relies on
> (`20260803185117_deleted_comments_cascade_on_account_deletion.sql`) has still never been exercised.
> Filed as **F-243** so it is tracked somewhere other than the bottom of an acceptance.
>
> **Measured the same day, and this entry comes out well while the schema does not.** `schema.sql`
> declares **28 foreign keys to a user identity; 22 declare no `ON DELETE` at all**, which is
> `NO ACTION` — they *refuse* the delete. The archive's two are among the six that cascade, so the
> sentence above ("the archive no longer blocks a future account-deletion path") is **true and was
> 2 of 28**. Every deliberate cascade in the schema post-dates F-060; every blocker is from the
> baseline. The lesson this entry taught was applied only to tables written afterwards and never
> backfilled — which is worth knowing before anyone reads this entry as evidence that account
> deletion is nearly ready. See the account-deletion section in `audit/fixes/2026-08-07.md` for the inventory and
> the four decisions inside it.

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

> **THE SECOND TRIGGER FIRED TOO — F-126 was fixed 2026-08-07. Every stated reason for the one-hour
> window is now gone, and this needs a decision rather than another amendment.**
>
> The clause above ends "Re-decide this when F-126 lands — at that point the objection is only
> latency, and 15 minutes is worth costing." It landed. `TOKEN_REFRESHED` no longer re-reads the
> profile at all — reads are keyed on identity, and a new token is not a new user — so quartering the
> expiry no longer quadruples anything except the refresh call itself, which is one request that
> returns a token.
>
> Adding up what is left of the original three reasons: "zero production users" was false from
> 2026-08-04; "F-126 makes it four times as wasteful" was false from 2026-08-07. The only survivor is
> *"no client change can close it"* — and that is an argument for shortening the window, not for
> leaving it at an hour.
>
> **Mobile sharpens it further.** A stolen or borrowed phone is the dominant threat model for a
> native app, session storage in a WebView is item 1 on `docs/mobile-evaluation.md`'s blocking list,
> and F-123's fix means signing out now revokes only the device you are holding — deliberately, but
> it does mean the *global* revocation path is password change alone, which is exactly the path this
> hour-long window blunts.
>
> **Recommended: shorten JWT expiry to 15 minutes** in both projects' dashboards, and re-measure with
> `audit/probes/suites/password-change.mjs`, which reports the window as a number. Not done here
> because it is a dashboard change, not a repository one. Until it is made, this entry is a
> *deferral* rather than an acceptance, and an auditor may say so.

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
behaviour changes — re-measure with `audit/probes/archive/auth/2026-08-04-redirect-boundary.mjs` for
the full 60-candidate characterisation, or `npm run check:auth` (F-179), which now asserts the
boundary daily and reports a loopback change as a **NOTICE** rather than letting it pass silently.

> **The "when trippy ships a native app" clause was wrong, and is withdrawn — 2026-08-07.**
>
> It read: *"trippy ships a native app, at which point the exemption stops being purely a liability
> and starts being the thing it exists for."* That assumed trippy would use the pattern RFC 8252
> §7.3 was written for — a native app that spins up a **local HTTP listener on 127.0.0.1** and
> catches the redirect on a port it cannot predict. That is the desktop OAuth pattern. It is not what
> a Capacitor app does.
>
> A Capacitor build serves from the **hostname** `localhost` (`capacitor://localhost` on iOS,
> `https://localhost` on Android by default), and hostname-`localhost` is a *different rule* — rule 4
> in `CLAUDE.md`, which admits it only when the Site URL's own host is `localhost`. Production's is
> `itrippy.net`, so it is refused: **measured 2026-08-07**, production rejects `http://localhost:3000/`,
> and `check:auth` asserts that on every run.
>
> So the exemption trippy inherits is not the one a native build would use. It stays a pure
> liability, and email links back into the app still need universal links / app links, or an explicit
> `capacitor://localhost/**`-shaped entry in the Redirect URLs allow-list — which is a widening of
> the boundary and therefore a decision this entry does **not** cover.
>
> *(The rejection of hostname-`localhost` is measured. The claim about Capacitor's default origin is
> from documentation knowledge, and `docs/mobile-evaluation.md` is explicit that platform specifics
> there must be re-verified against current docs before anyone plans work from them.)*

---

## `trippy-theme` survives sign-out on a shared device

**What:** `clearUserScopedStorage()` removes `trippy-itinerary-filter*` on sign-out and deliberately
leaves `trippy-theme` behind, so the next person to use the browser inherits the previous user's
theme until they sign in.

**Why (decided 2026-08-04):** the key is the pre-auth fast path. `index.html` runs a synchronous
script before first paint that reads it and applies `.dark`/`.trippy`, which is what stops every cold
load flashing the wrong theme before the profile arrives. Clearing it was judged to make F-089 worse
for everyone in order to fix a cosmetic leak for a few.

**Recorded here 2026-08-07, and it should have been here from the start.** This decision lived only
in a comment in `auth.service.ts` — a deliberate tradeoff, with a stated revisit condition, written
down nowhere a lane would read it. That is exactly the shape F-081 was filed for ("referred to as
deliberate in three audit reports and in an agent definition, and was written down nowhere"), and it
means the trigger below fired without anyone noticing.

> **FIRED — F-089 was fixed 2026-08-07, and its own revisit clause says that "removes the
> objection".**
>
> It does. The fix put `background-color` and `color-scheme` on `html`, keyed off the `.dark` class
> the pre-paint script sets. With no stored value that script falls back to
> `prefers-color-scheme`, and the background applies either way — so **clearing the key no longer
> causes a flash**. What a signed-out user loses is their last chosen theme reverting to the system
> one, which is arguably the correct behaviour after signing out rather than a regression.
>
> The leak it was paying for is the shared-device case F-127 is about, and F-127 is fixed for
> everything *except* this key.
>
> **Recommended: clear `trippy-theme` on sign-out**, closing the last of F-127's residue. Not done in
> the same change that recorded this entry, because it is a behaviour change to a deliberate decision
> and belongs to whoever owns the call — but the reason for the decision is gone, and until it is
> re-made this is a deferral rather than an acceptance.

**Scope:** covers leaving one theme preference in `localStorage`. It does **not** accept any other
app-owned key surviving a sign-out — F-127 established that rule and this is its single exemption.

**Revisit when:** re-decided per the note above; or if theme preference ever stops being purely
cosmetic (a high-contrast or reduced-motion setting stored the same way would carry an accessibility
signal about the previous user, which is a different trade).

## An invite link tells a stranger what they were invited to

**What:** `preview_experience_invite(p_token)` is executable by `anon`. Given a valid invite token
it returns the experience name, the inviter's `display_name`, and how many members the experience
has — to a caller with no account and no session.

**Why:** the invite link is the app's only growth loop, and the alternative was the state F-245
described: a stranger following one was bounced to a sign-in screen that named nothing, and was
asked to sign in to an account they by definition did not have. Naming the trip and the person who
sent it is the difference between an invitation and a login wall.

**Why it is not a leak.** The token is `encode(gen_random_bytes(16), 'hex')` — **128 bits** — so
guessing is not a threat model. And anyone holding a valid token can already call
`join_experience_by_token` and read the *entire* experience: every photo, every expense, every
message. A trip name and a display name are therefore **strictly less than the capability the link
already grants**. This is a smaller version of an existing power, not a new one.

**Scope:** covers disclosing *those three fields for a valid, unexpired token*. It does **not**
accept disclosing anything else, and the probe pins that: the function returns exactly four columns
and no ids. It does not accept disclosure on a dead token either — an **expired** token returns its
status and nulls for everything else, deliberately, so a link that no longer works stops answering
questions about the trip. The friendlier "your invite to Tahoe Trip 2026 has expired" was
considered and rejected on that basis.

Real names are never returned. `first_name`/`last_name` are outside the `profiles` select grant by
decision (F-235), and a `security definer` function is precisely how that decision would get
quietly undone.

**Revisit when:** invite tokens ever become short, guessable, or user-chosen — the whole argument
rests on 128 bits; or if the preview is ever asked to return more than these four fields, at which
point "strictly less than a join" stops being true and this entry stops covering it.

## Location autocomplete sends keystrokes to komoot's Photon, from the browser

**What:** as someone types a trip's location (create form and edit dialog), each debounced state of
the text — three characters and up, at most one request per 300ms pause — is sent to
`photon.komoot.io`, komoot's free OSM geocoder, identified only by the browser's default Referer
(added 2026-08-13, `src/app/shared/location-search.service.ts`).

**Why not Nominatim, which the app already trusts:** its usage policy forbids exactly this — "you
must not implement such a service on the client side using the API". Photon is *built* for
search-as-you-type, keyless, free within reasonable limits — the same no-account, no-key posture as
every other third party here. Nominatim keeps its existing job (the map's one-shot geocode of
free-typed locations).

**What leaves the app, honestly:** partial location text is more granular than Nominatim's one-shot
— komoot sees "Fus", "Fushimi In", "Fushimi Inari" rather than one final string. It is still only
the location field, never tied to an account (no key, no cookie), and the privacy policy names it
in the third-party list. Coordinates come back and are stored on the experience row via the
existing `set_experience_coordinates` — no new write surface.

**Availability is explicitly best-effort**, and the design absorbs that: every failure path renders
nothing and the field remains the plain text input it replaced (the HIBP fail-open shape, applied
to a nicety). Photon is open source with the same API self-hosted, so being throttled for real is a
URL change, not a rewrite.

**Scope:** covers the location fields sending typed text to Photon for suggestions. It does **not**
accept any other field's text leaving the app this way, nor attaching any identifier to the
queries.

**Revisit when:** ~~a server tier exists~~ — **that fired 2026-08-15 (F-317)**; four Edge Functions
now exist, so the Nominatim entry's expired premise applies here identically and a proxy is one
function rather than an architecture. Still declined on request volume. What remains as a live
trigger: if the request volume ever stops being personal-project-sized.

## Daily counts of invite-funnel events, with no identifiers

**What:** `funnel_counters` records a running total per day per event —
`invite_preview_valid`, `invite_preview_expired`, `invite_preview_invalid`, `invite_join`.
Incremented inside the RPCs that already serve those actions.

**Why:** the invite loop is the only growth channel and had been rebuilt three times without
anything able to say whether it worked. "14 previews, 6 joins" is the smallest fact that turns the
next decision from a guess into a measurement.

**What is deliberately not collected**, which is the entire design: no user id, no session id, no
IP, no user agent, no experience id, and **not even a row per event**. There is nothing to
correlate because there is nothing to correlate with. This is not anonymised data — it is data that
was never personal. The table cannot answer "did this person convert" and is not capable of being
made to.

**Scope:** covers keeping aggregate daily totals for that closed list of four events. It does
**not** accept per-user or per-session event logging, a third-party analytics script, cookies, or
any identifier joined to a count — and `scripts/promised-capabilities.test.mjs` fails if the table
gains a `user_id`, `session`, `ip_`, `user_agent` or `experience_id` column.

**The privacy policy was changed to match**, not the other way round. It previously said "we run no
analytics"; it now describes the counting plainly and still promises no third-party analytics, no
advertising and no tracking cookies. A biconditional guard fails if the counters exist without the
disclosure, or the disclosure without the counters.

**Revisit when:** anyone wants funnel *attribution* (which channel an arrival came from) or
step-level drop-off for an individual. Both need an identifier, both are tracking, and both would
put this entry and the privacy policy back on the table rather than extending quietly.

## An anonymous caller can ask how stale the newest backup is

**What:** `hours_since_last_backup()` is executable by `anon` (added 2026-08-13, F-169). It returns
one integer: whole hours since the newest row in `backup_runs`, or 999999 when no run was ever
recorded.

**Why:** it is the read side of the backup dead-man's switch. The nightly backup runs unattended on
one machine, and an automated backup that silently stops is worse than a manual one you know you
are skipping — so `uptime.yml` alarms when the age passes 48h. That workflow holds only the
publishable key by decision (F-178: real credentials do not go into CI, F-191: nor into jobs that
run dependency scripts), which makes anon-EXECUTE the price of the alarm. This is the **second**
deliberate exception to the no-anon-EXECUTE rule, on exactly the footing of the first
(`recent_client_report_count`, F-180): a bare integer, granted for one CI step.

**What it discloses, honestly:** that this project takes backups, and roughly when the last one
ran — from which an attacker could infer the backup cadence, or notice the machine that takes them
has been off. That is operational metadata, not user data: no row contents, no counts of anything a
user owns, no ids. The table itself stays unreadable (RLS on, zero policies, client privileges
revoked — the F-276 pattern), and only the direct-postgres backup script can write it.

**Scope:** covers exposing *that one integer* to anonymous callers. It does **not** accept exposing
the run rows themselves, the dump sizes, row totals, or the offsite flag — anything beyond age
needs its own argument here.

**Revisit when:** the backup runner moves somewhere with a secrets store CI could share (at which
point the RPC could require `authenticated` or better), or if anyone proposes widening the return
beyond a single age.

## An anonymous caller can ask how many push notifications went undelivered

**What:** `stalled_push_count(p_hours, p_grace_minutes)` is executable by `anon` (added 2026-08-17,
F-300). It returns one integer: notifications in the window that are settled (past the grace
period), not F-296-throttled, and have no `push_send_runs` row.

**Why:** it is the read side of the push pipeline's liveness alarm. `push_notification_webhook`
fails open — a broken vault/VAPID config makes it return before calling the sender, so a real
outage writes *zero* `push_send_runs` rows and an error count never sees it. The liveness signal is
the only one that catches that, and `uptime.yml` alarms at ≥ 3 in 24h. That workflow holds only the
publishable key (F-178/F-191), so anon-EXECUTE is the price of the alarm. This is the **third**
deliberate exception to the no-anon-EXECUTE rule, on exactly the footing of the first two
(`recent_client_report_count`, F-180; `hours_since_last_backup`, F-169): a bare integer, granted
for one CI step.

**What it discloses, honestly:** that this project sends push notifications, and a count of how many
recently failed to reach the sender — operational health metadata. No row contents, no user ids, no
notification bodies, no recipient information: `notifications` itself stays recipient-only (its
select policy is unchanged), and `push_send_runs` stays unreadable (RLS on, zero policies, client
privileges revoked). The function only counts; it returns nothing about *whom* a notification was
for or *what* it said.

**Scope:** covers exposing *that one integer* to anonymous callers. It does **not** accept exposing
the notifications, their bodies or recipients, the `push_send_runs` rows, or a per-user breakdown —
anything beyond an aggregate health count needs its own argument here.

**Revisit when:** push moves to a monitoring path that can hold a real credential (the RPC could
then require `authenticated`), or if anyone proposes returning more than a single aggregate count.

## An anonymous caller can ask how a list of migrations compares to production

**What:** `migration_gap(p_versions text[])` is `security definer` and executable by `anon`. It
takes the migration versions the caller already holds and returns two integers — how many of them
this database has not applied (`missing`), and how many it has applied that the caller did not name
(`unknown`). `uptime.yml` calls it against production every 15 minutes with the publishable key.

**Why:** F-170 stayed open for three weeks on its structural half — *"nothing enforces parity, the
client deploys itself from `main` while migrations go by hand, and every migration is
forward-only."* `db:check-parity` measures it correctly and **cannot run unattended**, because it
needs both database passwords (F-178). Twice in one week the drift was real and was caught only
because somebody ran the command by hand.

The obvious alternative is a GitHub secret and a scheduled `db:check-parity`. That puts a
full-access production database password into Actions, where a compromised workflow or a malicious
dependency install script would reach it — the exact class this repo has spent real effort
avoiding (`--ignore-scripts`, `persist-credentials: false`, the move off legacy JWT keys, all of
F-191). Weighed against that, two integers is the cheaper exposure by a wide margin.

This is the **fourth** deliberate exception to the no-anon-EXECUTE rule, on exactly the footing of
the first three (`recent_client_report_count`, `hours_since_last_backup`, `stalled_push_count`):
a definer function returning counts, no user data, granted for one alarm.

**What it does NOT disclose, which is the reason it takes an argument rather than returning a
list:** it never enumerates anything. An anonymous caller learns only how a list they already held
compares — strictly less than "how many migrations exist", and nothing at all about what any
migration contains. The repo is public-ish in shape but the migration filenames are not published,
and this does not publish them.

Cost of the information itself: knowing a deployment is mid-rollout. That is already inferable
from the app, and it buys an attacker nothing they could act on — every schema object it might
reveal the existence of is still behind RLS.

**Bounded on purpose.** The comparison is O(caller list × applied), and the function is
anon-callable, so an unbounded array is a cheap way to burn database CPU. It raises above 1000
versions — F-296/F-173's cost-DoS lesson applied before it was needed rather than after.

**Scope:** covers exposing *those two counts* to anonymous callers. It does **not** accept
exposing the version list itself, the migration contents, or any other `supabase_migrations`
column, and it does **not** widen the no-anon-EXECUTE rule for anything else.

**Revisit when:** the repo gains a way to run credentialed checks unattended that does not put a
production database password in CI — a read-only role with access to nothing but
`supabase_migrations`, say. At that point this function has a strictly better replacement and
should be dropped rather than kept alongside it.

---

## A calendar feed URL is a bearer capability, served by a public function

**What:** `itinerary-feed` is the project's first Edge Function deployed with JWT verification OFF
(`--no-verify-jwt`, mirrored in `supabase/config.toml`). Its only credential is the `?token=` in
the URL — a per-user, per-experience 128-bit value from `itinerary_feed_tokens`, minted and
rotated by two member-gated definer RPCs. Anyone holding the URL can read, without signing in, the
titles/dates/times of the itinerary events THAT USER attends on THAT trip, for as long as the
token stands and the user remains a member.

**Why:** the caller is Google's/Apple's/Outlook's calendar poller, which cannot authenticate to
anything — a capability URL is the only mechanism a subscribed calendar supports, and it is the
same trust shape as the invite link (a 128-bit URL that grants more: full membership). Scope is
deliberately minimal: attended events only (never the whole itinerary, never another member's
private items — proven by `audit:e2e:itinerary-feed`, fail-first against the deployed function),
no attendee emails (F-186's boundary — the ICS carries no ATTENDEE lines), and membership is
re-checked on EVERY fetch, so leaving or removal kills the feed even though the row survives.
Unknown token, malformed token and lost membership all answer an identical 404, so the endpoint is
not a membership oracle. Rotation is revocation and is offered in the UI beside a warning that the
link is a key; `delete_my_account` clears the tokens.

**Scope:** accepts the capability-URL mechanism and its consequence (a leaked URL reads that one
member's attended events until rotated). It does NOT accept any widening — a feed that served the
whole itinerary, other members' private items, attendee identities, or anything beyond
title/date/time must come back through review. If tokens ever need hashing at rest (they are
plaintext in a policyless, client-revoked table today), that is a hardening, not a revisit of this
entry.

**Date:** 2026-08-21. **Lanes:** security, collab, production.

## The demo account's GoTrue self-service is not blocked

**What:** Demo mode (2026-08-27) signs every portfolio visitor in as one shared account. Anyone
holding such a session can, through GoTrue directly, set a password on it, enrol an MFA factor, or
issue a global sign-out. None of this is prevented.

**Why:** none of it grants a write. `deny_demo_writes` makes the account inert on every public table
whoever holds a session and however they got it; the storage policies and the receipt meter refuse
the uid, not the session. A password lets a visitor sign in later as the same inert account, which
the `demo-session` function already does for anyone. MFA on the account changes nothing the app
checks. A global sign-out ends other visitors' sessions within the hour, and they click *Demo the
app* again. An email change cannot complete: secure email change needs the old inbox to confirm and
`demo@itrippy.local` has none — and `demo-session` looks the protagonist up by **id**, so even a
completed change would not break the demo for the next visitor.

**Scope:** covers self-service on the *demo* auth user only. It does **not** accept any of those
actions granting a write, and it does not accept the same for any real account.

**Revisit when:** GoTrue grows a per-user "no self-service" switch or a before-user-updated hook, or
if the demo is ever allowed to write (MZ-42's per-visitor sandbox).

## The demo uid is public by construction

**What:** every demo session reveals the protagonist's user id (it is `session.user.id`), and the
cast's ids are in every roster the demo sees.

**Why:** they are meant to be identifiable; `is_demo_user(uuid)` answers for any uid on purpose.
What a known uid could be used for is closed off individually: a friend request naming it is
refused by `normalize_friendship_pair`, a member invite needs an accepted friendship, `search_users`
never returns the cast, and the account can be written to by nobody. Knowing the id buys a read the
demo already gives away.

**Scope:** the ids only. Not the cast's emails (`*.demo@itrippy.local` is a convention, not a
secret, but nothing returns them), and not any real user's id.

**Revisit when:** a new write path keys on a target uid without a membership or friendship check —
the pattern that would make a public uid a lever.

## The client's demo interceptor is UX, not the boundary

**What:** in demo mode the client short-circuits every non-read request in `SupabaseService`'s fetch
wrapper with a synthetic `demo_read_only` refusal, and pre-checks a handful of actions. Neither is
security, and the ledger will not carry a finding for a path that "bypasses" them.

**Why:** the boundary is the trigger, the storage policies and the function guards, proven by
`audit:e2e:demo` attempting every write kind against the live database without the client. The
interceptor exists so a visitor sees one sentence instead of a server error, and so no request is
spent on a refusal the app already knows the answer to.

**Scope:** covers the client half being bypassable. It does **not** accept any server-side path
admitting a demo write — that is a finding, HIGH, whichever layer it is found in.

**Revisit when:** never; this is a statement of which layer is load-bearing.
