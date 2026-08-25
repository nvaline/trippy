# Shopping lists

Per-experience lists and items, quantities, assignment, and Shop mode (design 5a/5b/4g).

Full story: `docs/build-log/2026-08.md` — "Late the same day (UTC 2026-08-10), dev moved one ahead
again", "Then dev moved ahead once more", "The shopping tab is design 5a/5b/4g".

## The column grant is the whole trap

`shopping_items` is column-pinned: `checked_at`/`checked_by` are writable only through
`set_shopping_item_checked()`, after a `revoke update … / grant update (name, assigned_to)`.

**A column added later inherits the revoke and gets no grant of its own.** That is why the quantities
migration had to include `grant update (quantity, unit)` — without it every quantity edit fails with
a permission error that reads exactly like an RLS bug. This could not have been a client-only change.

Each refusal in `audit:probe:shopping` is asserted to **name its own constraint**, because "denied"
alone would also be satisfied by a missing grant.

## Assign-as-you-add is one insert

The `shopping_items` INSERT policy has always validated `assigned_to` membership on insert — only the
UPDATE path is column-pinned — so `addItem` takes an optional `assignedTo` and the
assignment-notification trigger fires exactly once. Same shape as chat's share-an-event: the schema
already anticipated it.

## The tab

- **Shop mode shows exactly `canCheck()`'s set** — assigned to me, plus unassigned items I added.
  The mock's broader "anyone" list would have shown rows the server then refuses to check.
- **Quantity is folded into the item name** rather than a badge, and its editor opens from the
  name·qty text. Delete stays the adder-only ✕.
- **The "Added ✓" flash is cleared by the next keystroke, not a timer** — and the reason is the
  harness, stated in the code. `whenStable()` waits out zone macrotasks, so a 1500ms flash timer
  would hold every sheet spec open for 1.5s *and* clear the flash before the assertion. "Visible
  until you start the next item" is also the honest lifetime. Found by the spec failing.
- **The commit label is computed from four signals** — "Add 12 eggs · you're buying" — with a bare
  count rendered as a plain number rather than the row-badge "12×", because a badge convention is
  not a sentence convention. Assignee survives across commits within one sheet opening (batches skew
  to one buyer); quantity clears per item.
- **List cards got the same pass**: header 69→61px, item rows 54→48px, collapsed card 71→63px,
  expanded 292→262px. Text sizes were left alone here — the title is a heading at 16px and the rows
  are already 15px. **The item row stops at `py-2`**: the assignee button is `h-11` (44px, the iOS
  floor) pulled in by `-m-1.5`, so it occupies 32px of layout while keeping its full hit area. At
  48px rows that box still fits inside the row; tighter and adjacent rows' targets overlap, so a
  mis-tap assigns the wrong item. The spec asserts target height ≤ row height — the invariant, not a
  number someone picked.
- **Each aisle folds**, and Shop stores the COLLAPSED set rather than the expanded one — it opens
  with everything visible, the inverse of the Lists view where collapsed headers are the landing
  summary. In an aisle you want the items; folding is for departments already done. Component-scoped
  like `expandedListIds`, so arriving starts from open. **The heading carries its count**
  (`done/total`) and that count lives outside the part that folds — it is the reason you would open
  the aisle again. `aria-controls` is deliberately absent: the list is removed rather than hidden,
  and a control pointing at an absent element is worse than none, which is the trade the list cards
  already make.
- **Shop groups by grocery department, derived rather than stored** (`grocery-departments.ts`).
  The vocabulary already carried 12 aisles as section comments; it is keyed by department now and
  `GROCERY_TERMS` is DERIVED from it, so the suggestion ranking and the aisle headings cannot
  disagree. `departmentOf()` runs exact → folded (lowercase, parentheticals dropped, digits as gaps,
  words singularised) → longest-containment, in that order because containment is the pass that can
  be wrong. Unknown entries reach **Other**, which renders last by owner decision.
  **Nothing is stored on the row**, so there is no migration, no round trip in a shop with bad
  signal, and every member on a version sees the same grouping. The price: a user cannot correct one
  item — that is a vocabulary edit and a deploy. If people start trying, the shape is a `department`
  column on `shopping_items`, written at add time and editable.
  Departments are the OUTER order and the frozen sequence the inner one, so grouping and
  [the frozen order] coexist: checking still dims in place.
  The match rate was measured before building (81% on 47 realistic entries); the misses drove a deli
  aisle and ~20 terms. **The sample now scores 100% and the spec says plainly that this is a
  regression guard, not a coverage estimate** — the vocabulary was tuned against that sample, so it
  cannot also measure it. A separate holdout of unlisted entries asserts they reach Other rather
  than being guessed into an aisle.
- **Shop freezes its row order on arrival** (`shopDisplayOrder`, owner request 2026-08-25). The
  store still sorts checked items to the bottom — right when you arrive, wrong in an aisle, where
  every check made the list jump under the thumb that had just tapped it. The view holds the order
  for the life of the component, so a check dims a row in place; the component is built per
  navigation (F-113), so coming back re-sorts. It lives in the component and not the store for
  exactly that reason — the store outlives the tab, and the ring, the counts and Lists all still want
  the sorted `myItems`. The sequence only ever APPENDS, so an item arriving mid-shop lands last
  instead of displacing a row you are about to tap. **The unseen-sorts-last rank is only observable
  in the one change-detection pass before the recording effect runs**, and a spec reads the computed
  directly to pin it — a mutation that made unseen items sort first passed everything else.
- **Shop rows are ~61px, and that is measured rather than styled by feel.** They were 75.5px (six
  filled 493px at 390px), which is a lot of scrolling for a list worked through one item at a time;
  now ~386px for six. The checkbox stops at **24px** deliberately — the whole row is the tap target,
  so the box is an indicator, not the hit area, and shrinking it further eats affordance rather than
  padding. The list-name caption is what makes a row two lines and it stays: Shop spans several
  lists, so "which list is this from" is a real question in an aisle. A spec measures the rendered
  row (both bounds — an unstyled row would pass an upper bound alone for the wrong reason).
- **A suggestion chip FILLS the field; the commit button is the only control that writes** (owner
  decision 2026-08-25, reversing the original). Tapping used to add immediately, which was fewer
  taps and also committed whatever quantity, unit and assignee happened to be set at that instant —
  so the sheet's own detail controls were unreachable on its fastest path. A chip changes the name
  and nothing else, so details already set survive it. The label is "Use <term>", not "Add <term>";
  two spec helpers selected on that exact string and matched nothing when it changed.
- **Errors render beside the sheet's own form**, and the top-of-tab copy hides while a sheet is open,
  so one refusal is never two simultaneous alerts.

## Two testing notes

- **A truncating span defeats a bounding-rect overflow check.** The phone-containment helper measures
  `getBoundingClientRect().right` of descendants, and the quantity suffix lives *inside* an
  `overflow:hidden` truncate span, so its rect legitimately extends past the clip and reads as
  overflow. The row spec measures controls only — clipped-by-design text is not an escape.
- **This tab guards loading at the template** (`loading() && rows.length === 0`) rather than in the
  store, which is why it never had the loud/quiet disease the other stores did. Same contract,
  different mechanism; don't "unify" it without checking the rendered behaviour.

## Deliberately not built

Swipe or long-press item actions (none exist anywhere here), expense linking (no such link exists),
ghost autocomplete inside the input (the chips beneath deliver the same completions from the same
source, and a text overlay aligned with an input is a rendering hazard across four themes), and
drag-down sheet dismissal (house sheets dismiss via ✕, backdrop and Escape — a cosmetic handle
renders, with no gesture code behind it).
