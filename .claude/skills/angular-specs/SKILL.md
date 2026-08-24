---
name: angular-specs
description: Writing, fixing or trusting trippy's Angular specs — the Karma/Jasmine suite run by npm run test:ci, store-stubs.ts and its typed factories, mutation verification, the traps that make a spec pass for the wrong reason, and what a real ChromeHeadless can and cannot exercise. Use when adding or changing a .spec.ts, when specs break after a store or component gains a member, when a spec passes but you are not sure it would fail, when a suite times out or flakes, or when deciding whether a red run is a product bug or a harness bug.
---

# Angular specs

`npm run test:ci` runs the suite headless, once, in **random order**. It prints
`Jasmine spec order seed: N`; replay a red run with `JASMINE_SEED=N npm run test:ci`.

`npm run typecheck` covers the app, **not** the specs and **not** the templates. Run
`npx tsc -p tsconfig.spec.json --noEmit` for a spec-only change, and remember only a real build
compiles templates — `tsc` green is not "the templates compile".

## A spec is not done until you have watched it fail

**Run the mutation even when you are sure which specs cover it.** That rule was written after a
mutation run found a coverage hole in code that looked obviously covered: inverting a store
computed's predicate turned *zero* specs red, because the component spec stubbed the computed and
the pure function was pinned only in a math spec — so the glue between them was covered by nothing.

Four rules for doing it properly, each paid for:

- **Mutate from a committed tree, or the revert is a deletion.** A `git checkout --` reverting a
  mutation once discarded the uncommitted template half of a feature, and the suite then failed in a
  way that read exactly like a product bug. Three wrong theories were tried before reading the file
  on disk.
- **Assert each replacement individually, and normalise line endings first.** This repo checks out
  CRLF on Windows and LF on the Mac, so a `\n` pattern silently no-ops. One run applied 2 of 5
  mutations while a blanket "the file changed" check passed; two of the three "misses" were
  therefore not evidence of anything.
- **A mutation must still typecheck.** Inverting a discriminated-union check (`kind !== 'prepared'`)
  breaks narrowing at the next line, so the build fails and *nothing runs*. Pick mutations that
  change behaviour, not types.
- **Some mutations mask each other.** Two breaks in the same mechanism can leave one spec dying on
  the other's symptom. When a mutation is not cleanly attributed, **re-run it alone** before
  concluding anything.

## Assertions that cannot fail

Two instances in two consecutive features, so treat this as the default suspicion:

- **An assertion is worthless if any path other than the one under test can satisfy it.**
  `expect(refresh).toHaveBeenCalled()` after opening a sheet could not fail, because the component's
  constructor already called `refresh()` on page entry — the spy was dirty before the sheet existed.
  Deleting the sheet's own call left the suite green. **Reset spies immediately before the act:
  measure the press, not the lifetime.**
- **A property guaranteed by two independent paths is invisible to a spec watching only their shared
  effect.** A "forgets the password when the sheet closes" spec asserted something the *open* path
  already guaranteed, so deleting the close-side reset turned nothing red. Split it: one spec per
  path, and reach past the DOM to the form controls when the DOM has unmounted.

## `store-stubs.ts`

Typed factories, one per widely-injected store. **Add the factory rather than hand-writing `useValue`** — `PublicSurface<T>`
makes the compiler enumerate every call site the moment a store changes, which is the whole point:
the breakage belongs at the moment the service changes, not scattered across unrelated suites.

This has now recurred three releases running. `ExperienceService` gaining one method broke **92
specs across 12 files** with `refresh is not a function`, in suites about clipboards and focus traps.
`ExperienceChatStore` gaining one signal broke 12 more, eight of which had hand-written a `refresh`
the store does not even have, copied from a sibling.

**Never let a spec construct a real Supabase client.** Its timers make every `whenStable()` time
out, and it surfaces as anonymous 5s timeouts in a distant suite or a disconnected Karma runner —
never as anything naming the cause. Any new root service injected into a store needs a stub in every
suite that mounts a real store.

## Timing traps

- **NgModel writes a changed bound value to the DOM on a microtask AFTER the change-detection pass
  that noticed it.** A spec asserting the input's value one drain too early reads `''` and looks
  exactly like the feature not working. `whenStable()` between renders, then dispatch.
- **An event dispatched into a freshly rendered input is silently dropped** for the same reason.
- **`afterRenderEffect` needs its post-render flush awaited.** A spec that asserts immediately after
  a background signal re-emit passes even with the guard deleted entirely.
- **Never poll and then return silently.** A helper that polled 40 × 10 ms for a real
  `createImageBitmap` decode and gave up quietly surfaced three assertions later as "no preview" on
  a loaded CI runner, while every local run stayed green. Make the ceiling generous and **throw with
  your own name on it** when it is hit.

## What a real browser gives you, and what it does not

Karma runs real ChromeHeadless, so `scrollIntoView`, `scrollBy`, scroll-snap and layout maths are
genuinely exercised — several suites drive real scrolling rather than stubbing it.

But specs can be **blind to the property you care about**. Every pre-existing spec in
`photo-detail-pager.spec.ts` navigated by keyboard, chevron or route, so the pager could have
reverted from vertical to horizontal with all of them green. If a spec cannot fail when the property
is removed, it does not cover the property.

**A narrow element is not a narrow viewport.** Media queries key off the viewport; use
`src/testing/viewport.ts`. A fixture host narrowed to 390px measures a desktop layout crammed into a
phone-width box — a layout no device renders — and a pixel assertion that passes by 0px on one
machine's system font is a CI failure on another's.

## Red locally, green in CI (or the reverse)

**Verify the harness before believing what it says about the product.** A timeout, a race, or a
stale cache reads exactly like the defect you are hunting. Before filing a product bug from a spec:
replay the seed, check whether the assertion could be racing its own setup, and confirm the thing
under test is actually reachable in the fixture.

Known-good diagnoses from this repo: a CI-only failure caused by a font-width difference; four
cover-photo specs red on a loaded runner from a silent poll timeout; realtime assertions timing out
at a 15s ceiling under load, raised to 30s.
