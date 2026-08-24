# The dashboard and the experience shell

The signed-in home screen (design 6a) and the per-trip shell with its bottom tab bar (design 1d).

Full story: `docs/build-log/2026-08.md` — "The dashboard is design 6a", "The experience screen is
design 1d", "The dashboard's 'Up next' section now holds every upcoming trip", "The roster re-reads
itself".

## Ordering lives in dashboard computeds, never the service

The service sorts plain ascending and calendar/map consume that, so `heroExperience`,
`upcomingRestExperiences` and `pastExperiences` re-order a **copy** — upcoming soonest-first, past
most-recent-first. Search filters the hero exactly like the rows, since both derive from the filtered
list.

"Up next" holds the hero **and** every other upcoming trip; "Past Experiences" holds the rest.
Splitting one list into two changed what "no section" means, so the fallback case (nothing upcoming)
asserts an empty upcoming list *and* the past rows — two independently breakable things where there
used to be one.

**`locationForCard()` strips exactly a trailing `, United States`**, never a mid-string match, and is
**scoped to the small cards only** — the hero keeps the full string. A spec pins that split so a
future "let's just always use this" pass has to argue with it.

## The invite carousel

Count badge, "N of M" and dots all derive from **one clamped index signal**, so a handled invite
leaving the list can never strand the position.

## The experience shell

- **The bottom bar is an in-flow `shrink-0` flex child of the `h-screen` column, NOT `position:
  fixed`** — chat's bottom-anchored composer sits above it by construction. The camera FAB is the
  only fixed element, and it is rendered by the **timeline tab**, because
  `promised-capabilities.test.mjs` hard-codes that the `accept=` input lives in
  `timeline-tab.component.html`. Hoisting the FAB into the shell fails that guard by design.
- **Zero store-surface changes, deliberately.** `moreOpen` lives on the shell component,
  `expandedDays` on the tab. Seven shell suites hand-stub `TimelinePhotoStore` as `{ refresh }`, so
  the shell must never read anything new off it; the bar reads only `ExpensesStore.myBalanceCents()`.
- **The balance dot hides while the Expenses tab is active** — the dot reflects the balance state,
  not the act of viewing it.
- **`moreActive` reads the URL's last segment**, seeded at construction and refreshed by the existing
  NavigationEnd subscription, which also closes the More sheet and resets scroll.
- **The timeline grid's "+N" counts beyond the six shown** — the sixth photo is visible, dimmed under
  the overlay, and NOT counted. One helper (`timelineDayView`) owns the window, the ≥3 featured
  threshold and the count wording.
- **F-264's inert-on-fade invariant retired with the fade itself.** A fixed banner never hides
  chrome, so nothing is left to keep out of the tab order. Stated so it disappears deliberately
  rather than silently.

## The roster is the dataset that is about other people

`ExperienceService` is `providedIn: 'root'` and was loaded once per signed-in user, then again only
for whoever *caused* a roster change — so another member joining or leaving never reached this client
until a full page reload (F-285). It now has a `RefreshGate` driven from the shell's `ngOnInit`, each
NavigationEnd inside it, `onVisibilityChange`, and the dashboard.

Three things worth not rediscovering:

- **Realtime is the obvious mechanism and is a trap here.** `experience_members` is not in the
  `supabase_realtime` publication, so one binding on it would silence chat's entire channel. A live
  roster costs a migration; rejected deliberately.
- **Refreshing both halves is not enough.** The roster and the expenses referencing it are two
  independent fetches, so a departed marker still landed on a live member whenever the expenses query
  won. `isDeparted` withholds its verdict while a load is in flight; the cost is that a genuinely
  departed member's marker blinks off for one round-trip, **pinned by a spec** so nobody retires the
  guard by "fixing" the flicker.
- **Fixing a staleness bug makes every eager snapshot taken from that stale data newly visible.**
  F-293 surfaced immediately afterwards, and it was pre-existing — both surfaces had simply been
  consistently wrong before.

## Loading is quiet on re-read

Both root singletons (`ExperienceService`, `BlocksService`) **reset `everLoaded` on a user change**,
so the next account's first load is a *first* load — a quiet one would render the previous account's
rows for the length of the fetch. Shell-provided tab stores don't need this, because a user change
tears the shell down.

**`_loading` was moonlighting as `ExperienceService`'s double-fetch guard.** Quiet re-reads leave it
false, so the dedupe needs its own `inFlight` flag or it dies silently with the flash.

## Theming and layout

Every new accent surface is a **literal repainted class** (`bg-indigo-600`, `text-indigo-600
dark:text-indigo-400`), so all four themes work with zero theme-layer changes. The hero's avatar
stack rings `ring-black/50` because it sits on photos, where the usual white ring vanishes.

**`env(safe-area-inset-bottom)` reads 0 until the viewport meta carries `viewport-fit=cover`** —
added to `src/index.html` for the bottom nav's padding, the first safe-area usage in the app.

**A narrow element is not a narrow viewport.** `dashboard-header-fit.spec.ts` once narrowed the
fixture's *host* to 390px and measured a desktop header crammed into a phone-width box — a layout no
device renders. Media queries key off the viewport; use `src/testing/viewport.ts`.
