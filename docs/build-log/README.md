# Build log index

**Generated — do not edit.** Run `npm run build-log:index` after appending an entry;
`npm run test:scripts` fails if this file disagrees with the log.

Every entry in every log file has a row here. Line links open the entry on GitHub.
The numbers inside entries are point-in-time and are not maintained — run `npm run state`
for the current measured state.

## 2026-08.md

- [L25](2026-08.md#L25) — **§ Verified working**
- [L27](2026-08.md#L27) — Verified 2026-08-08 (on main at a559361 plus the uncommitted F-181 fix —
- [L36](2026-08.md#L36) — 2026-08-09, later: 563 specs, 40 script tests, and dev is three migrations ahead of production.
- [L46](2026-08.md#L46) — Both projects have all three, applied in that order on 2026-08-09, after a verified production
- [L54](2026-08.md#L54) — Late the same day (UTC 2026-08-10), dev moved one ahead again
- [L63](2026-08.md#L63) — Then dev moved ahead once more
- [L79](2026-08.md#L79) — Then F-263, and a new guard worth knowing about
- [L89](2026-08.md#L89) — Video shipped the same day (F-140), and dev is now two migrations ahead of production
- [L117](2026-08.md#L117) — A member can leave an experience (F-236), and dev is now three migrations ahead of production
- [L132](2026-08.md#L132) — 718 specs / 55 script tests
- [L134](2026-08.md#L134) — Account deletion shipped the same day (F-243), and dev is now four migrations ahead of
- [L142](2026-08.md#L142) — Anonymise, not cascade, and the reason is arithmetic
- [L163](2026-08.md#L163) — Production caught up the same day, and there is now a check that says so
- [L176](2026-08.md#L176) — F-170 stays open, reduced
- [L180](2026-08.md#L180) — SIGNED_URL_TTL_SECONDS is one hour, not twelve (F-189), and it is a revocation window rather
- [L187](2026-08.md#L187) — F-165 was fixed by the cache, not the TTL — path memoisation with a half-life re-sign is what
- [L193](2026-08.md#L193) — **§ Edge Functions (added 2026-08-10)**
- [L217](2026-08.md#L217) — The sweep is proven end to end (F-266 closed)
- [L221](2026-08.md#L221) — The caller check took FOUR attempts, and the failures are the useful part
- [L228](2026-08.md#L228) — Both projects moved off legacy JWT keys to revocable sb_secret_ keys the same day, after one
- [L256](2026-08.md#L256) — The invite link names what it invites you to (F-245 closed)
- [L267](2026-08.md#L267) — 740 specs / 74 script tests
- [L269](2026-08.md#L269) — Everything above is live as of 2026-08-10
- [L279](2026-08.md#L279) — The invite funnel is counted, and the privacy policy was corrected to match (F-247, reduced)
- [L292](2026-08.md#L292) — The uptime workflow's checks can now fail (F-171, reduced) — and one correction
- [L306](2026-08.md#L306) — Backups have a second copy (F-169, reduced)
- [L312](2026-08.md#L312) — BACKUP_PASSPHRASE must also live somewhere that is not this machine
- [L320](2026-08.md#L320) — A trip's cover is now one of its own photos (F-086 fixed), and dev is two migrations ahead of
- [L328](2026-08.md#L328) — Production caught up the same night
- [L364](2026-08.md#L364) — trippy is installable (F-249), and the service worker is deliberately NOT part of it
- [L405](2026-08.md#L405) — A video this browser can't play now says so — and the repair underneath it was looping (F-265,
- [L431](2026-08.md#L431) — 809 specs, 103 script tests, full gate green by exit code
- [L433](2026-08.md#L433) — The origin serves its own files now (F-194, F-250, F-183)
- [L461](2026-08.md#L461) — 809 specs, 112 script tests, full gate green by exit code
- [L475](2026-08.md#L475) — The write boundaries stopped leaning on PostgREST (F-237, F-193), and dev is one migration ahead
- [L499](2026-08.md#L499) — ACCEPTED.md was missing an entry F-064's migration claimed it had made — *"Recorded in
- [L506](2026-08.md#L506) — A chat message can be taken back (F-146), and dev is three migrations ahead of production
- [L539](2026-08.md#L539) — Every policyless table now revokes as well as denies (F-276), and a guard enforces the rule
- [L562](2026-08.md#L562) — Stored bytes are counted and bounded (F-258, F-173), and dev is one migration ahead of
- [L590](2026-08.md#L590) — 2026-08-12: every trigger function revokes EXECUTE from the client roles (F-277), on both
- [L608](2026-08.md#L608) — 2026-08-14: one restore rehearsal, four dormant defects — and then it passed. The first
- [L626](2026-08.md#L626) — 2026-08-14: the roster re-reads itself, and the one injectable without a stub factory cost 92
- [L658](2026-08.md#L658) — Verified in a real browser with two live clients the same day, which is the only place this bug
- [L681](2026-08.md#L681) — F-293 fixed the same day: an expense carries ids, and its people are resolved where they are
- [L703](2026-08.md#L703) — No expenses spec could have caught this, because every one of them stubbed a roster that already
- [L711](2026-08.md#L711) — A failed write now explains itself AND reconciles what it left on screen (F-287)
- [L746](2026-08.md#L746) — Verified live with two clients, running the finding's own sequence
- [L752](2026-08.md#L752) — Creating a trip now starts the group (2026-08-14)
- [L790](2026-08.md#L790) — 2026-08-15: the delete confirm re-reads before it speaks (F-290), and the realtime binding trap
- [L810](2026-08.md#L810) — Locations autocomplete as you type (2026-08-13), and a picked place carries its exact
- [L837](2026-08.md#L837) — 907 specs / 146 script tests, lint, both typechecks, build 580.45 kB / 144.45 kB,
- [L841](2026-08.md#L841) — F-144 closed 2026-08-13: the admin role is assignable, and an owner can hand a trip over and
- [L873](2026-08.md#L873) — F-144 reached production the same day — backup first
- [L896](2026-08.md#L896) — 886 specs / 146 script tests, build 580.10 kB raw / 144.43 kB transfer, full gate green by
- [L899](2026-08.md#L899) — The backup runs itself now (F-169, reduced again 2026-08-13), and a stopped backup pages
- [L915](2026-08.md#L915) — A member can block another member (2026-08-15, store roadmap AS-10 / Apple guideline 1.2), and
- [L952](2026-08.md#L952) — 986 specs / 160 script tests, lint, both typechecks, build, verify:deploy, db:check-sync,
- [L956](2026-08.md#L956) — Push delivery, web channel (2026-08-15, store roadmap AS-11 / WP-A2 phase 1), and dev is one
- [L1009](2026-08.md#L1009) — The dashboard is design 6a (2026-08-19), and the change is client-only
- [L1049](2026-08.md#L1049) — 1039 specs / 175 script tests, lint, both typechecks, build 592.22 kB raw / 148.76 kB
- [L1057](2026-08.md#L1057) — The experience screen is design 1d (2026-08-20), and it deleted more than it added
- [L1099](2026-08.md#L1099) — 1046 specs (two seeds), 175 script tests (the More sheet is the 15th appModal, built
- [L1168](2026-08.md#L1168) — 1098 specs / 175 script tests measured on the merge of this work with design 1d above, lint,
- [L1181](2026-08.md#L1181) — Zelle is a payment option now (2026-08-20), and it is the one with no link — dev is one
- [L1233](2026-08.md#L1233) — The migration must reach production before the client deploys (F-146's ordering)
- [L1237](2026-08.md#L1237) — The itinerary tab is agenda + calendar (2026-08-20), and the member-filter dots are gone
- [L1293](2026-08.md#L1293) — 1111 specs at the time this branch was written, against a main that did not yet have Zelle
- [L1306](2026-08.md#L1306) — The profile screen is grouped, autosaved, and has real names now (2026-08-20), and it is
- [L1394](2026-08.md#L1394) — 1143 specs at the time this branch was written, against a zelle-payment-option that did not
- [L1408](2026-08.md#L1408) — The chat tab is design 11a/11b (2026-08-20)
- [L1499](2026-08.md#L1499) — The migration reached production the same day — backup first
- [L1508](2026-08.md#L1508) — The dashboard's "Up next" section now holds every upcoming trip, not just the hero
- [L1542](2026-08.md#L1542) — 1163 specs (twice, different random orders), 179 script tests, lint, both typechecks,
- [L1551](2026-08.md#L1551) — The expenses tab is design 1f (2026-08-20)
- [L1621](2026-08.md#L1621) — The shopping tab is design 5a/5b/4g (2026-08-20)
- [L1683](2026-08.md#L1683) — The photo viewer pages VERTICALLY (2026-08-21), and the axis is now pinned by tests that can
- [L1739](2026-08.md#L1739) — One live finding worth recording because it looks exactly like a bug and is not
- [L1752](2026-08.md#L1752) — The timeline FAB asks camera-or-library before the picker opens (2026-08-21), and the answer
- [L1805](2026-08.md#L1805) — The password has its own sheet, and the gate on it measures length rather than truth
- [L1844](2026-08.md#L1844) — A mutation exposed a spec that could not fail (kept from that draft, because the lesson
- [L1859](2026-08.md#L1859) — 1234 specs (up from 1223), 179 script tests, lint, both typechecks, build 601.88 kB raw /
- [L1869](2026-08.md#L1869) — The blocked list moves to its own sheet too (2026-08-21), and collapsing a list into a row is
- [L1890](2026-08.md#L1890) — A second vacuous assertion, found the same way as the first — and this is now a pattern worth
- [L1899](2026-08.md#L1899) — Mutation runs are themselves a thing to verify
- [L1908](2026-08.md#L1908) — 1243 specs (up from 1234), 179 script tests, lint, both typechecks, build 601.95 kB raw /
- [L1919](2026-08.md#L1919) — A trip can be created with a cover photo (2026-08-21) — client-only, and the constraint is the
- [L1962](2026-08.md#L1962) — 1258 specs (up from 1243), 179 script tests, lint, both typechecks, build 604.32 kB raw /
- [L1977](2026-08.md#L1977) — The add-expense flow is design 1g (2026-08-21)
- [L2021](2026-08.md#L2021) — 1269 specs (up from 1258), 179 script tests, lint, both typechecks, build 606.17 kB raw /
- [L2034](2026-08.md#L2034) — Itinerary events export to calendars (2026-08-21), and the feed half is the project's first
- [L2089](2026-08.md#L2089) — 1249 specs / 181 script tests, lint, both typechecks, build 601.85 kB raw / 150.25 kB
- [L2109](2026-08.md#L2109) — 2026-08-21, the six-PR merge train, re-measured on the result
- [L2125](2026-08.md#L2125) — The expenses tab is design 3a (2026-08-21)
- [L2165](2026-08.md#L2165) — 1307 specs (up from 1304), 181 script tests, lint, both typechecks, build 606.23 kB raw /
- [L2177](2026-08.md#L2177) — Expenses re-reads stopped unmounting the tab (2026-08-21, owner-reported) — client-only
- [L2207](2026-08.md#L2207) — 1311 specs (up from 1307), 181 script tests, lint, both typechecks, build 606.23 kB raw /
- [L2213](2026-08.md#L2213) — The loud/quiet contract went app-wide the same day (owner-requested "fix the others as well")
- [L2241](2026-08.md#L2241) — 1327 specs (up from 1311), 181 script tests, lint, both typechecks, build 606.48 kB raw /
- [L2248](2026-08.md#L2248) — "Getting there" exists (design 12a, 2026-08-21) — PR A of three, and dev is one migration ahead
- [L2308](2026-08.md#L2308) — Getting there surfaces (PR B, 2026-08-21)
- [L2367](2026-08.md#L2367) — Getting there completes (PR C, 2026-08-21)
- [L2412](2026-08.md#L2412) — 2026-08-22: the Getting-there train reached production, and the deploy count was 11 of 3.
- [L2455](2026-08.md#L2455) — 2026-08-09, the spec count only
- [L2487](2026-08.md#L2487) — Probed 2026-08-07, late — every suite, after the day's 37 commits
- [L2494](2026-08.md#L2494) — One suite is not in that total and did not pass
- [L2501](2026-08.md#L2501) — Run 2026-08-09, for the first time from this machine
- [L2510](2026-08.md#L2510) — Migration parity IS verified as of 2026-08-09
- [L2541](2026-08.md#L2541) — The live site is current again as of 2026-08-09
- [L2559](2026-08.md#L2559) — 2026-08-27: emailed links land on /auth/confirm, because Yahoo and Hotmail were filing the confirmation mail as spa…
- [L2601](2026-08.md#L2601) — Proven on dev without sending a mail — npm run audit:e2e:email-confirm, 12/12
- [L2612](2026-08.md#L2612) — The rollout order is the inverse of the migration rule, and it is now a House rule
- [L2620](2026-08.md#L2620) — What this does not claim. Domain reputation — a domain registered this month, tiny volume,
- [L2634](2026-08.md#L2634) — Same day, found mid-test: the return-path MX had been gone for sixteen days with check:dns green (F-333).

_111 entries across 1 log file(s)._
