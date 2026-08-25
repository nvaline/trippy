# Expenses

The expenses tab (design 3a, "the calm ledger"), the add-expense sheet (1g), the split math, and the
payment handover.

Full story: `docs/build-log/2026-08.md` — "The expenses tab is design 1f", "The expenses tab is
design 3a", "The add-expense flow is design 1g", "Zelle is a payment option now", "The delete confirm
re-reads before it speaks", "Expenses re-reads stopped unmounting the tab".

## The math lives in a pure module

`expense-math.ts` is TestBed-free and is where to argue about behaviour. Two rules that look like
details and are not:

- **`settleUpPairs()` never nets across directions.** A netted card would claim an amount no set of
  splits adds up to. `splitIds` preserves per-split granularity, so an aggregated card's Mark paid
  walks them through `markSplitsPaid()` **sequentially, stopping on the first failure** — parallel
  calls would race their re-reads — and the card recomputes with the remainder, self-healing.
- **"Fully settled" excludes the payer's own share on both sides** — from the progress bar's
  denominator (payer shares are no-op debts, so counting them means the bar can never fill) and from
  `isFullySettled` (a payer-only expense is vacuously settled).

**Net zero is not settled.** The headline can read $0.00 while both sections render, and a spec pins
that the tab never claims "everyone's settled up" in that state. The guard is on the PAIRS being
empty, never on the balance being zero.

## An expense carries ids, and its people are resolved where they are rendered

`paidById`, `splits[].memberId` — never captured objects. The eager version froze
`this.member(row.paid_by)` at map time while `balances` re-resolved in a `computed()`, so with the
roster arriving second the same person rendered as "paid by Unknown user" on the expense and by name
in the balances directly above it, and never self-corrected (F-293).

`MemberBalance.member` deliberately still holds the object — it comes from a `computed()` that
re-resolves each evaluation, which is the half that always worked.

**No expenses spec could have caught the original bug**, because every one of them stubbed a roster
that already contained everyone. `expenses-late-roster.spec.ts` starts with the payer absent.

## The delete confirm re-reads first

F-220's settled-expense warning was computed from a snapshot nothing refreshed, so a share settled on
your phone could be deleted on your laptop under a plain "Confirm delete" — destroying `is_paid`, the
only record anywhere that a debt was repaid.

Three decisions worth keeping (F-290):

- **`load()`, not `refresh()`** — the gate would swallow a re-read inside its 2s window.
- **Reveal the confirm after the read.** Opening instantly and correcting later flashes the unwarned
  confirm exactly long enough to press it.
- **Fail open on a failed load.** Blocking deletion on a network blip is the worse bug; the residual
  is recorded in the ledger row.

## `loading` means "nothing trustworthy to show", not "fetching"

This tab is where the loud/quiet contract was found, because it is the one with a re-read *inside a
gesture*: the F-290 check fired under the user's finger and blinked the whole tab into skeletons.

A re-read now keeps the rows already on screen. Two cases stay loud, each an invariant: a first-ever
load (rendering an empty store shows "$0.00 · settled up" built from nothing) and a re-read after a
FAILED load ("Balances unavailable" marks the rows stale, and a quiet retry would swap that marker
for the stale numbers themselves). The gate is `everLoaded && !loadFailed()`.

Only a real store over a **deferred** fetch can hold this contract — every component suite stubs
`loading`, so during-the-fetch assertions need a thenable whose resolve is held.

## Payment handover

- **The Pay button routes; it is not a link.** One deep-linkable handle → the existing "Leaving
  trippy" confirm. Only Zelle → the reveal panel. Several → **one sheet doing both jobs**, so it
  never becomes chooser-then-confirm.
- **`create_expense` hardcodes `paid_by = auth.uid()`.** There is no payer picker, and building one
  is a migration plus a decision about who may then delete the expense and mark its shares paid
  (both are payer-only today).
- **Zelle is deliberately not in the `PaymentProvider` union.** That type means "a provider we can
  build a payment URL for" and drives `PROVIDER_LABELS`, `PASTED_PREFIXES`, `HANDLE_RULES` and an
  exhaustive `profileUrl` switch. `zelle://` cannot carry a recipient or an amount. `PaymentHandles`
  gains the field instead, which is what keeps `payment-link-contract.test.mjs` green by
  construction rather than by exemption.
- **A Zelle contact is personal information**, unlike the three handles beside it — it is an email
  address or a US mobile number. It renders **only behind a tap**, and specs assert it is absent from
  `host.textContent` before the tap and after the panel closes.
- **The validator rejects only what is provably wrong.** A validator stricter than the provider
  blocks a real person from being paid.
- **`myHandlesMissing` enumerates nothing** — it is `Object.values(mine).every((h) => !h)`, so a
  fifth option cannot forget to appear there.
- **The Request link is the surviving real anchor.** Design 1f's pay pills were real `<a href>`s and
  a spec pinned that; 3a's Pay is necessarily a button. When a redesign removes a spec's subject,
  find where the property still holds before deleting the spec.

## The add-expense sheet

- **The commit button is disabled until valid, which forced the summary line to grow.** A disabled
  button beside a line that does not mention the actual blocker is a control refusing without saying
  why, so `commitProblem()` also names a missing amount or description, one at a time. Its tone is
  **muted, not rose** — nothing is wrong with a form nobody has filled in yet.
- **The member row is a button, not a checkbox**, because in By amount and By % the row also holds a
  numeric input, and interactive content inside a button is invalid HTML.
- **The discard confirmation is an in-sheet step, not a modal over a modal**, and every dismissal
  route — ✕, backdrop, Escape — runs through `closeAdd()`. A guard reachable around is not a guard.

## Known residual

`loadHandles` skips ids it already has, so handles changed after the page loaded are not picked up
until a reload. Pre-existing and unchanged by 3a; it bit a live walk once, correctly blamed on the
walk rather than the code.
