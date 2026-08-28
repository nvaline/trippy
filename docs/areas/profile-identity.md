# Profile, identity, blocking and account deletion

The profile screen and its sheets (name, appearance, security, blocked), plus the identity rules the
rest of the app depends on.

Full story: `docs/build-log/2026-08.md` — "The profile screen is grouped, autosaved, and has real
names now", "The password has its own sheet", "The blocked list moves to its own sheet too", "A
member can block another member", "Account deletion shipped the same day".

## Names

`first_name` and `last_name` are **required and private**, read by the owner through
`own_profile_names()`; other members see `display_name` only, because real names are **not in the
`profiles` select grant**. `display_name` is never an address.

- **`first_name` is required, `last_name` is not — matching the database, not any mock.** A
  pre-migration single-token name had no surname to give, so only `first_name` carries a not-blank
  check. The old flat form over-enforced both.
- **`ProfileUpdate.display_name` is optional.** `updateProfile()` was always a genuine partial
  `.update()`; only the TypeScript pretended otherwise, which is what makes each autosaving row a
  one-field call.
- **The name sheet re-checks `namesLoaded()` inside `saveNameSheet()`**, not just at open — nothing
  otherwise stops the sheet being opened and saved before names arrive, sending blanks over real
  values.
- **The auto-suggest effect must read `.value`, not the `toSignal` values.** `firstNameLive` /
  `lastNameLive` are `toSignal(control.valueChanges)` and are deliberately invisible to
  `{emitEvent:false}` writes, which is what keeps the sheet's own seed from being mistaken for
  typing — but using their *values* to compute the suggestion breaks on reopen-then-type-one-field,
  because the other field's signal never saw an emission. Use the signals only to decide *when* to
  recompute.

## Payment handles

Set/Not-set cards, one row open at a time (`editingHandle`, the same single-active-state shape as
itinerary's `editingItemId`), autosaving on blur and **closing only on a truthy save** — a rejected
or invalid save leaves the row open with the typed value and its error, never silently discarding.

`handleDraft` is one reusable control whose validator is swapped per provider on open, because
Zelle's rules are not the other three's. See `docs/areas/expenses.md` for why Zelle is not a
`PaymentProvider`.

## The security sheet

- **The gate measures length, not truth.** The two new-password fields are disabled until the current
  password reaches `MIN_PASSWORD_LENGTH`. The copy never says "confirmed" or "verified" and **a spec
  asserts that absence** — nothing on the screen has asked the server anything yet.
- **The gate and `currentPassword`'s `minLength` validator are one mechanism.** Angular excludes a
  *disabled* control from its group's validity, so with the new fields disabled and empty the form
  would report **valid** and submit with nothing to change the password to. Removing either alone
  breaks the other, and only one spec notices.
- **It cannot lock anyone out, but that is a property of two other files** — signup and reset both
  enforce the same minimum. Raise the constant above what the dashboard enforces and this starts
  refusing people who did nothing wrong.
- **Closing the gate keeps what was typed behind it.** Clearing would destroy a new password already
  entered, in the one form where nothing on screen is readable.
- **A real `disable()`, not a `[disabled]` binding.** Reactive forms own that property; the binding
  both warns and leaves `control.disabled` disagreeing with the DOM.

`AuthService.changePassword` already verifies the current password against the server on an isolated
client before it writes — that is the whole check.

## The blocked sheet

**A row that summarises a list must say what is KNOWN, not what is convenient.** `blockedSummary()`
reports "Checking…" while a read is in flight and "Couldn't load this list" when one failed, and only
then a count.

That matters more here than almost anywhere: **`BlocksService` deliberately keeps its previous list
on a failed refresh** rather than emptying it — a block list that silently emptied would unhide
everything it exists to hide — so an empty signal is genuinely not evidence of an empty list.

**The retry calls `load()`, not `refresh()`**, because the moment a user presses Try again is exactly
inside the window the gate would swallow.

## Blocking

A directed blocker→blocked table, **silent by design** (the blocked party's view is unchanged),
filtered **client-side at the stores' computed seams** rather than by an RLS rewrite. The schema
comment records the tradeoff and the e2e suite pins it: blocked-author content is *asserted* to stay
server-readable, so a future security pass finds a decision rather than a surprise.

Hidden: chat, photos, comments, ideas, friend requests, experience invites, and **notifications** —
seven seams. The delivery half is suppressed server-side too (`push-sender` records
`suppressed_block`), which is why `notifications.actor_id` exists at all. **Visible on purpose:
itinerary, shopping, the roster, travel plans, and above all expenses** — hiding a blocked member's
splits would corrupt what everyone else owes.

**`BlocksService` throws the RAW Supabase error**, not a prose wrapper, so callers can route through
`describeWriteError`/`isStaleStateError` — which need the code a wrapper strips.

## Account deletion

**The demo account can do none of what this file describes** (2026-08-27): no name or handle
writes, no avatar, no password change, no blocking, no reporting, no role change, no ownership
transfer, and `delete_my_account()` refuses it by name before touching `auth.users` — the shared
account would otherwise be one click from ending the feature for everyone. `docs/areas/demo.md`.

**`profiles` has no foreign key to `auth.users`, and that absence IS the mechanism.** Deletion
destroys the auth user and leaves the profile as a scrubbed shell, so the ~26 other FKs to
`profiles(id)` never come into play. Do not restore that FK — `promised-capabilities.test.mjs` fails
if anyone does.

**Anonymise, not cascade**, and the reason is arithmetic: deleting an expense the departing user paid
rewrites what every other member owes with nothing left to explain it. The load-bearing e2e assertion
is therefore *"the survivor still owes exactly what they owed"*, not "the account is gone".

Owned experiences pass to the earliest-joined member — **both `created_by` and the `owner` role**,
because `isCreator` and `is_experience_admin` read different ones. One with nobody left to inherit is
deleted.

**Storage is cleared by the client, before the RPC**, since SQL cannot see storage objects.

The `deleted_comments` archive **outlives the account**: the profile is scrubbed rather than removed,
so nothing cascades it away. The privacy policy was corrected when this was noticed.

## Roles

`set_experience_member_role` is owner-only and refuses the owner row by name;
`transfer_experience_ownership` moves `created_by` **and** the owner role atomically, dropping the
old owner to admin.

**"Refuses to move the last owner" is enforced by construction, not by counting**: with a single
owner, the role RPC can neither write `'owner'` nor touch an owner row, and the transfer RPC always
leaves exactly one.

**Trip editing and deletion stay with `created_by`, re-affirmed deliberately** — an admin moderates
content and the roster; they do not own the trip.
