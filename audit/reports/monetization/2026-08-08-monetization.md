# trippy monetization audit — 2026-08-08

**Auditor:** trippy-monetization-auditor · **Mode:** full (first run of this lane, round 26)
**Commit:** `2ee2fd9` (clean tree) · **Verified by execution:** repo-wide greps for every billing,
subscription, entitlement and pricing primitive (zero hits); `grep -oE "^create table"` over
`supabase/schema.sql` (20 tables, no entitlement column); git archaeology against the frozen live
deploy `304ecf4`; `npm run audit:check-ledger` (254 rows green before this run's edit, re-run after);
and **17 live pricing / policy / store pages fetched today**, listed in the verification run below.
No production write of any kind, no checkout started anywhere, no dev database write.

## Summary

trippy earns nothing and, measured today, costs almost nothing to run — and the gap between those
two facts is not where the founding story says it is. **The cost ceiling that actually bit
(Netlify's free credits, exhausted 2026-08-05, deploys frozen since) is not a usage cost at all: it
meters 15 credits per production deploy against 300/month, so it scales with commits, not users, and
the cheapest thing that lifts it is Netlify's $9/month Personal plan.** Nothing in the repo prices
that. Meanwhile the per-user cost this lane was told to build its pricing on has moved by an order of
magnitude in the *other* direction: F-164's fix shipped, photos are downscaled at upload, and one
modelled trip now stores **~40 MB** rather than 630 MB — about **$0.00085/month** of Supabase
storage. The whole seam-plus-storage monetization thesis F-253 filed rests on a number that is
**15.8× stale**, which means the paid line it recommends has no willingness-to-pay hook: nobody pays
to relieve a limit they are 25 trips away from.

What that leaves is a clean, honest picture. trippy's costs are **fixed, small and platform-shaped**
— roughly **$36/month** for a properly-provisioned Netlify + Supabase Pro + domain — and its
marginal cost per active group is **under 3¢/month**. So the question is not "what usage do we
charge for", it is "what do 8–16 people pay for", which is the arithmetic at every comparator price
in this report. The single most valuable thing to do is also the cheapest and it is not a business
model: **the privacy policy and the terms of service are not on the live site** (`304ecf4` has no
`/privacy` or `/terms` route — verified), so the two sentences that constrain this entire option
space are still *unpublished*. Getting their wording right before the first post-freeze deploy costs
nothing; amending them after real users have read them is a trust event. That window closes with the
next deploy.

**Nothing here is a defect** except four small things: the unpriced freeze (M1), a stale cost premise
in the shared ledger (M2), an unrecorded same-commit rule on two published promises (L1), and the
absence of any byte metering, without which no storage tier can be measured or enforced (L2). The
catalog — 27 options, priced — is `INFO`, as it should be.

## Verification run

**Repo state — confirmed by execution, not read:**

```
$ grep -rniE "stripe|paddle|lemonsqueezy|revenuecat|braintree|chargebee|recurly|\bIAP\b|
    in-app purchase|subscription|entitlement|paywall|billing" src/ supabase/ scripts/ public/
    package.json angular.json netlify.toml
  → 16 hits, ALL of them RxJS/Supabase `subscription` objects and one realtime comment.
    Zero billing primitives of any kind.

$ grep -niE "price|plan|tier|quota|premium|trial|storage_limit|max_" supabase/schema.sql
  → 4 hits, all inside comments ("keep paying full price in the grid", "planned event", …)

$ grep -oE "^create table [a-z_.]+" supabase/schema.sql | wc -l
  → 20 tables: profiles experiences experience_members experience_invites media comments
    deleted_comments reactions expenses expense_splits chat_messages ideas idea_votes
    itinerary_items itinerary_item_attendees notifications friendships
    experience_member_invites experience_member_removals client_reports
    No entitlement, plan, tier, price or paid-until column in any of them.
    The only `expires_at` in the schema is `experience_invites`' 7-day token.

$ grep -niE "sum\(.*size|storage_usage|bytes_used|usage" supabase/schema.sql
  → nothing. No storage accounting exists at any grain (L2).

$ npm run audit:check-ledger
  audit/FINDINGS.md: 254 findings, one canonical row each (186 fixed, 59 open, 6 obsolete,
  2 accepted, 1 regressed).
```

**Git archaeology — the frozen deploy:**

```
$ git rev-list --count 304ecf4..HEAD           → 74
$ git show 304ecf4:src/app/app.routes.ts | grep -n "privacy\|terms"
  → (no output) — NO legal routes in the live deploy
$ git cat-file -e 304ecf4:src/app/experiences/image-downscale.ts
  → present: F-164's downscaler IS live
```

**Pages fetched today (2026-08-08). Every price in this report carries this date, because they rot:**

| what | URL |
|---|---|
| Netlify plans + credit costs | `https://www.netlify.com/pricing/` |
| Supabase plans + overage rates | `https://supabase.com/pricing` |
| Resend plans | `https://resend.com/pricing` |
| Stripe fees | `https://stripe.com/pricing` |
| Paddle fees + merchant-of-record | `https://www.paddle.com/pricing` |
| Apple Small Business Program | `https://developer.apple.com/app-store/small-business-program/` |
| Apple App Review Guidelines 3.1.1(a) | `https://developer.apple.com/app-store/review/guidelines/` |
| Google Play service fees | `https://support.google.com/googleplay/android-developer/answer/112622` |
| Splitwise Pro feature list | `https://www.splitwise.com/pro` |
| Splitwise IAP price ladder | `https://apps.apple.com/us/app/splitwise/id458023433` |
| Settle Up IAP price ladder | `https://apps.apple.com/us/app/id737534985` |
| Tricount (free, "tricount by bunq") | `https://www.tricount.com/en/`, `https://apps.apple.com/us/app/id349866256` |
| Wanderlog Pro IAP ladder | `https://apps.apple.com/us/app/id1476732439` |
| TripIt Pro price | `https://apps.apple.com/us/app/id311035142` |
| Partiful (site vs store listing) | `https://partiful.com/`, `https://apps.apple.com/us/app/id1662982304` |
| Google One storage plans | `https://one.google.com/about/plans` |
| Google Photos quality tiers | `https://support.google.com/photos/answer/6220791` |
| Chatbooks book prices | `https://chatbooks.com/products/photo-books` (read in a real Chrome tab) |
| Booking.com affiliate commission tiers | `https://affiliates.support.booking.com/kb/s/article/Commission-and-Payments` (article dated 4 Aug 2026; read in a real Chrome tab) |

**Not run, and why:** `lint`, `typecheck`, `test:ci`, `build`, `db:check-sync`, `audit:probe`. This
lane touched no code and its evidence is greps, git history and fetched price sheets; the toolchain's
state is `CLAUDE.md`'s 2026-08-08 entry (532 specs, 35 script tests, 560.82 kB initial), measured
against what is now `ba2e7d7`. **Not obtainable:** an exact `.net` renewal figure from Squarespace
(the domains page advertises domains "for only $10" and publishes no per-TLD renewal table), a
first-party travel-insurance affiliate rate (SafetyWing's affiliate pages 404'd), and Splitwise's
exact free-tier expense cap (its own pages state "Unlimited expenses" as a Pro feature and quantify
no free limit anywhere first-party). Each is labelled where it is used.

---

## Pass 1 — The denominator

### What trippy costs to run, today

| provider | plan | cash cost | what binds | fetched |
|---|---|---|---|---|
| **Netlify** | Free — 300 credits/mo | **$0** | **15 credits per production deploy → 20 deploys/month.** Exhausted 2026-08-05. Bandwidth is 20 credits/GB and compute 10 credits/GB-hour, both irrelevant here | 2026-08-08 |
| **Supabase** | Free | **$0** | 500 MB DB, 1 GB storage, 5 GB egress + 5 GB cached, 50k MAU, 200 realtime connections, 2M realtime messages, image transformations **not included**, and **the project pauses after 1 week of inactivity** | 2026-08-08 |
| **Resend** | Free | **$0** | 3,000 emails/month and **100/day** | 2026-08-08 |
| **GitHub** | Free (private) | **$0** | 2,000 Actions minutes/month against a 15-minute uptime cron (F-171's arithmetic) | — |
| **`itrippy.net`** | Squarespace | ~$20/yr est. | no first-party `.net` renewal figure published | 2026-08-08 |

**Total cash cost today: $0/month plus the domain.** trippy is not losing money. It is losing
*deploys* — which is the same thing wearing different clothes, because 74 commits including three
`fixed` HIGH rows (F-172's legal pages, F-180's client error reporting, F-181's stale-chunk recovery)
are on `main` and not in front of the real users production has held since 2026-08-04.

### The marginal cost of one active group

**This is the number that moved.** F-164 was filed at 3 MB/photo stored at full upload resolution.
Its fix shipped in `3957763` and is in the live deploy: `src/app/experiences/image-downscale.ts`
declares `FULL_IMAGE = { maxEdge: 1600, quality: 0.8 }` and `THUMBNAIL = { maxEdge: 400, quality:
0.75 }`, and `timeline-photo.store.ts:360,389` calls both on every upload. The file's own measured
comments give **~175 KB** for the full variant and **~19 KB** for the thumbnail — **~194 KB per
photo**, and the comment notes output size depends on output dimensions, not source size, so a 3 MB
phone photo and a 700 KB one both land there.

Keeping F-164's trip model exactly (8 members, 14 days, 15 photos/day = 210 photos):

| | F-164 as filed | today, measured from the shipped constants | ratio |
|---|---|---|---|
| storage per trip | 630 MB | **39.8 MB** | **15.8× less** |
| free 1 GB holds | ~1.5 trips | **~25 trips** | |
| egress, one full timeline view by all 8 members | 5.0 GB | **~32 MB** (grid serves the 19 KB thumb) | **~84× less** |
| + 20 full-size opens per member | — | ~28 MB | |
| **egress per trip per full-view round** | 5.0 GB | **~60 MB** | |
| free 5 GB egress supports | ~1 view round | **~85 view rounds/month** | |

Costed at Supabase's **Pro** overage rates (Free has no overage — it simply stops):

- storage $0.0213/GB-month → **$0.00085 per trip per month**
- egress $0.09/GB → **$0.0054 per full-view round**; at four rounds/month, **$0.022/trip/month**
- chat/API JSON, generously: ~36 MB/trip/month → **$0.003**

> **The marginal cost of one active group is under 3¢ per month.** One thousand stored trips is
> 39.8 GB — inside Pro's included 100 GB, i.e. **$0** of overage.

### Where each free tier actually breaks

| limit | free ceiling | first hit at | user-driven? |
|---|---|---|---|
| **Netlify credits** | 300/mo = 20 production deploys | **already, 2026-08-05** | **No — commits** |
| Supabase inactivity pause | 1 week idle | any quiet week | No |
| Resend | 100 emails/day | ~100 signups + resets in one day | Yes |
| Supabase storage | 1 GB | ~25 concurrent stored trips | Yes |
| Supabase egress | 5 GB/mo | ~85 trip-view-rounds/mo | Yes |
| Supabase realtime connections | 200 peak | ~25 groups of 8 with Chat open | Yes |
| Supabase DB | 500 MB | years out (scale lane) | Yes |

The founding fact of this lane, re-read: **trippy hit a cost ceiling with under a hundred users, and
that ceiling had nothing to do with users.** Every user-driven ceiling is 25× further out than it was
four days ago.

### The floor, and the break-even

To be *operationally* sound rather than merely free — deploys working, no inactivity pause, real
headroom:

| | | why |
|---|---|---|
| Netlify **Personal** | **$9/mo** | 1,000 credits = 66 production deploys/month. Lifts the freeze. |
| Supabase **Pro** | **$25/mo** | Removes the 1-week pause; 100 GB storage; 250 GB egress. |
| Resend | $0 | until >100/day; then Pro at $20/mo for 50,000/month |
| domain | ~$1.70/mo | amortised |
| **floor** | **≈ $36/month** | |

Net of processor fees, fetched today (Stripe 2.9% + $0.30 domestic, plus Stripe Billing 0.7% of
billing volume; Paddle 5% + 50¢ as merchant of record including VAT registration, filing and
remittance; Apple/Google 15% under $1M):

| price point | comparator it comes from | Stripe net | subs/passes to cover $36/mo | Paddle net | store-IAP net |
|---|---|---|---|---|---|
| **$2.99/mo** | Splitwise IAP floor | $2.58 (13.6% fee) | **14** | $2.34 (21.7%) | $2.54 |
| **$4.99/mo** | Splitwise IAP top monthly | $4.51 (9.6%) | **8** | $4.24 | $4.24 |
| **$29.99/yr** | Splitwise IAP annual floor | $28.61 → $2.38/mo | **16** | $27.99 (6.7%) | $25.49 |
| **$39.99/yr** | Wanderlog / Settle Up annual | $38.25 → $3.19/mo | **12** | $37.49 | $33.99 |
| **$9.99 one-time pass** | between Partiful's $4.95 and Settle Up's $14.99/month pass | $9.33 | **4 passes/mo** | $8.99 | $8.49 |
| **$4.95 one-time add-on** | Partiful, exactly | $4.47 | **9 passes/mo** | $4.20 | $4.21 |

Three things fall out of that table and they are the whole pricing argument:

1. **Break-even is 8–16 paying users.** Not a venture number. A number a few hundred real users could
   plausibly produce, and one that would be *knowable* if anything were instrumented (F-247).
2. **Fixed per-transaction fees punish small recurring charges.** At $2.99/month Stripe takes 13.6%
   and Paddle 21.7%; the same annual revenue billed once takes 4.6% and 6.7%. **Annual and one-time
   pricing are 2–3× more fee-efficient at these amounts**, which is why every comparator in this
   report leads with an annual price.
3. **The store tax is worst exactly where the money is.** At $2.99/month Apple's 15% ($0.4485) is
   barely worse than Stripe's $0.4076; at $29.99/year it is $4.50 against $1.38 — **3.3× worse**. And
   App Review Guidelines **3.1.1(a)**, fetched today, says entitlements "are not required for
   developers to include buttons, external links, or other calls to action in their **United States
   storefront apps**" — so a US-first iOS build can keep web-billing economics, and everywhere else
   must use IAP. Web billing taken before the store route is strictly cheaper and is not gated by
   F-243 (account deletion).

---

## Findings

### MEDIUM

#### M1. The only cost ceiling trippy has ever hit is priced at $9/month, and nothing in the repo says so · F-255

- **Where:** `.claude/skills/deploy/SKILL.md:20-33` (the freeze, recorded as a *state*);
  `CLAUDE.md` "Deploy and database tripwires" (same); `https://www.netlify.com/pricing/` (fetched
  2026-08-08).
- **Evidence:** the skill records the mechanism exactly — *"Netlify's free plan meters ~15 credits
  per production deploy against 300/month (~20 deploys), and the auto-deploy-on-push default consumed
  all of August's allowance in the first four days"* — and then frames the remedy as a hosting
  re-decision: *"worth re-weighing only if this recurs after the cadence changes."* Netlify's pricing
  page, fetched today, lists a **Personal** plan at **$9/month with 1,000 credits** — 66 production
  deploys/month at the same 15 credits each. `git rev-list --count 304ecf4..HEAD` → **74** commits
  stranded behind the freeze, including the `fixed` HIGH rows F-172, F-180 and F-181, and F-234's
  HIGH fix is waiting on the same Sunday pass.
- **Why it matters:** the freeze is filed everywhere as an ops state and nowhere as a *price*. Read as
  an ops state it looks like a platform-migration question (change hosts? change cadence?); read as a
  price it is a **$9/month line item against 74 stranded commits and three HIGH fixes users cannot
  reach**, which is the cheapest decision in this entire report and the only one that unblocks every
  other option in the catalog — you cannot ship a paywall to a site you cannot deploy to. It is this
  lane's finding rather than production's precisely because production owns *how* to deploy and this
  lane owns *what it costs and whether to pay it*.
- **Fix sketch:** record the price, not just the state. One row in the deploy skill:
  *"Unfreeze costs $9/month (Netlify Personal, 1,000 credits = 66 deploys/mo, fetched 2026-08-08); the
  free tier's 20 deploys/month is a development-cadence budget, not a usage budget."* Then decide.
  The two cadence-side alternatives are worth naming in the same place because they are also cheap
  and are *not* alternatives to each other: batch merges so `main` takes one deploy a day rather than
  fifteen, and use branch/preview deploys (which the skill already documents) for everything that is
  not a release. Either keeps the free tier viable; neither un-strands the 74 commits sitting behind
  the current freeze, which needs one deploy today.
- **Confidence:** CONFIRMED — pricing page fetched 2026-08-08; commit count executed; freeze state read
  from the repo's own runbook rather than assumed.
- **Effort:** S (recording it). The decision is the owner's.

#### M2. The paid line F-253 recommends is priced against a number that is 15.8× stale — the willingness-to-pay hook does not exist yet · F-256

- **Where:** `audit/FINDINGS.md` F-253 (open, marketing's, filed 2026-08-08): *"the viable line is the
  one Splitwise and Google both use — keyed to the resource that costs money, i.e. storage and trip
  history (F-164's 630 MB/trip)"*; against `src/app/experiences/image-downscale.ts:12-33` and
  `src/app/experiences/timeline-photo.store.ts:355-405`. Also inherited by this lane's own agent
  definition, which states "F-164: ~630 MB/trip" as a fact to consume without re-measuring.
- **Evidence:** F-164 is `fixed`, and the fix is in the live deploy (`git cat-file -e
  304ecf4:src/app/experiences/image-downscale.ts` → present). Every upload now re-encodes:
  `FULL_IMAGE` 1600 px q0.80 (**~175 KB**, per the file's measured comment) plus `THUMBNAIL` 400 px
  q0.75 (**~19 KB**), and the grid serves the thumbnail. On F-164's own unchanged trip model that is
  **39.8 MB/trip stored** against 630 MB filed — **15.8×** — costing **$0.00085/month** at Supabase
  Pro's $0.0213/GB (fetched 2026-08-08). The free 1 GB now holds **~25 trips**, not 1.5.
- **Why it matters:** F-253's monetization posture is the seed row this lane inherits, and it is about
  to be acted on. Its argument is structurally right — *charge for the resource that costs money* —
  and its premise is now wrong by an order of magnitude, in the direction that makes the recommended
  model look viable when it is not. A storage or photo-count cap set anywhere a user would notice
  would be relieving a cost of **less than a tenth of a cent per trip per month**: not a paywall, a
  toll booth on an empty road. Anyone pricing from that row without re-measuring builds a tier nobody
  feels the pain of, and then concludes that willingness to pay is low when what was actually low was
  the pain. Two things are worth carrying forward rather than discarded: the *pillar* argument
  survives (storage and trip history is still the one thing the free incumbents do not solve for a
  group), and F-164's fix incidentally made a **photo-count** cap meaningful for the first time —
  because every photo is now ~194 KB regardless of source, a count is a proportional proxy for bytes,
  which it was not when sources ranged 1–15 MB.
- **Fix sketch:** amend nothing in F-253's row (its status is marketing's and its other halves stand);
  this row is the correction, cross-referenced both ways. The number to carry forward is
  **~40 MB/trip and under 3¢/month all-in**, and the *event* that restores the original argument is
  F-140 — video, scoped 2026-08-07 and deferred, whose own scope note reads *"videos skip the
  downscaler"* with a 50 MB per-file cap and *"free tier 1 GB ≈ 20 videos"*. Ten videos in one trip is
  **500 MB**, more than 12× that trip's entire photo footprint. **Video is the tripwire for every
  storage-keyed price in the catalog**, and it is the one line the F-140 scope note does not contain.
- **Confidence:** CONFIRMED — constants and call sites read at HEAD, fix confirmed present in the live
  deploy by `git cat-file`, provider rates fetched today. The per-photo byte figures are the shipped
  code's own measured comments, not a fresh measurement: re-measuring would mean uploading real
  photos to dev, and the constants plus their recorded measurements answer the pricing question
  without it.
- **Effort:** S

### LOW

#### L1. Charging falsifies three published sentences — and none of them is published yet, which is a window that closes with the next deploy · F-257

- **Where:** `src/app/legal/terms.component.html:69` (*"trippy is provided \"as is\", **free of
  charge**, without warranties of any kind"*) and `:80` (*"our total liability … is limited to the
  amount you've paid us to use the service — **which, today, is nothing**"*);
  `src/app/legal/privacy.component.html:38` (*"We run no analytics, no advertising, and no tracking
  cookies"*) and `:48` (*"We don't sell your data or use it for advertising"*);
  `src/app/legal/privacy.component.html:93` (*"Your data is kept for as long as your account
  exists"*). Against `git show 304ecf4:src/app/app.routes.ts | grep privacy\|terms` → **no output**.
- **Evidence:** F-172 is `fixed` and both pages exist at HEAD — and **neither route exists in the live
  deploy**. The frozen `304ecf4` has no `/privacy` and no `/terms`, so *the live site has no published
  privacy policy and no published terms at all*, and has not since signups opened on 2026-08-04. Four
  distinct amendments are required by four different options in the catalog: the two ToS money
  sentences by **any** charge; the analytics sentence by the counters **any** price needs to be
  evaluated (F-247, marketing's); the advertising sentence by the ad model; the retention sentence by
  a trip-history tier.
- **Why it matters:** two things, and the second is the useful one. First, the same-commit rule —
  *a wording change ships in the same commit as the thing that makes it necessary* — is recorded
  nowhere, and F-247 already identified the failure mode ("shipping counters under the current wording
  would make the published privacy policy false, which is a worse finding than this one"). Second, and
  new: **F-247's premise is currently softer than it reads, because there is nothing published to
  falsify.** The first version of these pages that any real user ever sees has not shipped. Writing
  them to accommodate anonymous first-party counters, and to leave a paid tier possible, is **free
  today** and becomes a visible amendment to a document users have read the moment the freeze lifts.
  That is not a defect — it is an open window with a deadline, and the deadline is the next production
  deploy (M1's $9).
- **Fix sketch:** three lines, all in `src/app/legal/`, and all cheaper before publication than after.
  (a) In `terms.component.html`, replace "free of charge" with "free of charge for the features
  described as free" and make `:80`'s liability clause read "the amount you have paid us in the twelve
  months before the claim" — which is correct at zero and stays correct at $2.99. (b) In
  `privacy.component.html:38`, if counters are ever wanted, the honest wording is the one F-247's fix
  sketch already describes: no third-party analytics, no advertising, no tracking cookies, plus
  first-party anonymous counts. (c) Leave `:93`'s retention sentence alone unless a history tier is
  actually chosen — it is the sentence that makes option 16 in the catalog *strained*. **None of this
  is a reason to delay the freeze fix:** shipping the pages as written is strictly better than the
  current state of no pages at all.
- **Confidence:** CONFIRMED — every quoted sentence read at HEAD with line numbers; the absence of both
  routes in the live deploy verified with `git show`.
- **Effort:** S

#### L2. Nothing counts bytes at any grain, so no storage tier can be measured, communicated or enforced · F-258

- **Where:** `supabase/schema.sql` — `grep -niE "sum\(.*size|storage_usage|bytes_used|usage"` returns
  nothing; the only storage bounds in the schema are the two per-object `file_size_limit` values on
  the buckets (media **15728640** = 15 MB, avatars **5242880** = 5 MB, `schema.sql:1895,1929`).
- **Evidence:** none of the 20 tables carries a byte counter, and no view, function or trigger
  aggregates `storage.objects.metadata->>'size'` by user or by experience. All 28 RPCs are read/write
  paths for content; none reports usage.
- **Why it matters:** every option in the catalog keyed to storage — the byte cap, the fidelity tier,
  the video tier, and the "you are at 80% of your free space" message that makes any of them convert
  — needs a number that does not exist. You cannot price, cap, warn about or enforce what you cannot
  count. This is deliberately **not** F-173 (prod's, open), which is the *abuse* half — one member
  filling the shared bucket; this is the *metering* half, and its consumer is a price rather than a
  policy. It is filed LOW because it is cheap and nothing is broken today; it is filed at all because
  it is the one prerequisite that is invisible until the moment it blocks a launch.
- **Fix sketch:** one definer function, no schema change and no new write path:
  ```sql
  create or replace function my_storage_bytes()
  returns bigint language sql security definer set search_path = public, storage, pg_temp as $$
    select coalesce(sum((o.metadata->>'size')::bigint), 0)
    from storage.objects o
    join experiences e on e.id = (storage.foldername(o.name))[1]::uuid
    where o.bucket_id = 'media' and e.created_by = auth.uid();
  $$;
  revoke execute on function my_storage_bytes() from public;
  grant execute on function my_storage_bytes() to authenticated;
  ```
  Note two things before writing it: the `revoke`/`grant` pair is F-057's rule and is not optional,
  and *which* aggregate is a product decision — per-creator (above), per-experience, or per-member —
  because it decides who the bill lands on and therefore which of catalog options 6–9 is even
  expressible. Deciding that is a prerequisite of the function, not a detail of it.
- **Confidence:** CONFIRMED — greps executed against `schema.sql` at HEAD; bucket limits read.
- **Effort:** S

### INFO

#### I1. The options catalog — 27 models, priced, including the five that should be rejected on the record · F-259

The mandatory artifact for this lane, below under "The options catalog". Verdict distribution:
**4 candidate-now, 13 candidate-later, 5 strained, 5 ruled-out.**

#### I2. Comparator business models, fetched — and three corrections to F-253 · F-260

Full table below under "Comparator business models". Three findings in it deserve calling out,
because each contradicts something this lane or F-253 believed:

1. **Settle Up already sells a per-group pass**, in the closest adjacent category, with the exact
   duration-scoped shape a trip wants: *Group Premium for 1 week $5.99 / 2 weeks $9.99 / 1 month
   $14.99 / 2 months $14.99 / 1 year $39.99 / one-time $39.99 / **Lifetime Group Premium $149.99***
   (`apps.apple.com/us/app/id737534985`, 2026-08-08). This lane's own brief asserts "No comparator
   does this; trippy is structurally positioned to." **That is false.** It matters in trippy's favour:
   per-group pricing is not an untested novelty to be discounted for risk, it is a proven pattern in
   group expense-splitting — and what remains genuinely un-done by any comparator is the *split*
   (option 5), not the per-group price.
2. **Partiful is no longer free, and its own two surfaces disagree.** `partiful.com` says *"100% free,
   no paywalls"* while its App Store listing carries **Premium Add-On $4.95** and **Premium Add-On
   (2 Pack) $9.90**, plus event ticketing ("Add ticket tiers, use QR code check-in, and track
   sales"). F-253 recorded the website claim, correctly for the source it read. The VC-funded
   free counter-example has started charging **per event** — which is the same shape as option 2 — and
   has moved into the money flow for tickets.
3. **Splitwise's price ladder is $2.99 / $3.99 / $4.99 / $29.99 / $39.99**, read from Apple's own
   listing rather than from a blog. Third-party sources for this number disagreed with each other by
   25% during this run, which is exactly why the convention says fetch it.

#### I3. The denominator, the break-even, and the cheapest first dollar · F-261

Pass 1 above and Pass 4 below. Headlines: platform floor **≈$36/month** properly provisioned;
marginal cost of an active group **under 3¢/month**; break-even **8–16 paying users**; the cheapest
first dollar is a **Stripe payment link in a "support trippy" row** (no schema change, no
entitlement, no metering — an `<a href>`, the same architecture as the payment deep-links already
accepted); and the tripwire that says when to take the *real* path is **F-140 shipping video**.

---

## The options catalog

**Verdict vocabulary.** `candidate-now` — buildable against today's constraints. `candidate-later` —
viable, with a named gate. `strained` — viable only if the owner changes a stated posture, named.
`ruled-out` — violates a published promise or the no-funds line, kept here so the rejection is on
record. One row (27) is marked ruled-out on *strategy* rather than a promise, and says so.

**The distinction this table depends on:** *charging money is not handling money.* Options 1–20 have
trippy as a **merchant** billing its own users for its own service through a billing provider — a
different thing, legally and architecturally, from being in the flow of the group's expenses. Only
options 23 and 24 touch the group's money, and both are ruled out.

| # | option | who pays, for what | comparator evidence (fetched 2026-08-08) | requires building | constraint it strains | available | verdict |
|---|---|---|---|---|---|---|---|
| 1 | **Tip jar / pay-what-you-want** | any user, voluntarily, for nothing | none in category; Tricount's *"100% free"* (`tricount.com/en`) is the counter-model — free here is funded by **bunq**, which the site brands directly ("tricount by bunq") | a Stripe payment link and one row of UI — an `<a href>`, zero backend, zero schema | none. ToS "free of charge" (`terms:69`) survives a gift; nothing else moves | **now** | **candidate-now** |
| 2 | **Per-experience one-time trip pass** | the creator (or any member) once, per experience, to lift that trip above the free shape | **Settle Up "Group Premium (one-time) $39.99", "Lifetime Group Premium $149.99"** (`apps.apple.com/.../id737534985`); **Partiful "Premium Add-On $4.95" / "2 Pack $9.90"** (`apps.apple.com/.../id1662982304`) | billing + an entitlement keyed to `experiences.id` + a gate at one write path | none published. Fits the "nobody subscribes for two trips a year" objection head-on | **now** | **candidate-now** |
| 3 | **Per-experience duration pass** | same, scoped to the trip's dates | **Settle Up: 1 week $5.99, 2 weeks $9.99, 1 month $14.99, 2 months $14.99, 1 year $39.99** — the trip-pass shape, already shipping | as 2; `experiences.start_date/end_date` already exist | none | **now** | **candidate-now** |
| 4 | **Premium: spending charts / analytics** | subscriber, for insight on data already held | **Splitwise Pro** gates *"Charts and graphs"* (`splitwise.com/pro`); **Settle Up Premium** gates spending analytics with charts | UI only — no new data, no new egress, no new provider | none | **now** | **candidate-now** |
| 5 | **The pass, split across members as an expense** | all members, each paying their share via the existing deep links | **none.** Settle Up's group pass is bought by one person; no comparator splits its own fee | option 2 first, then a synthetic `create_expense` row and a decision about `is_paid` semantics | nothing published — but note it puts trippy's own invoice inside the group's ledger, which is a *new kind* of row in a table whose invariants are probe-guarded (F-217's neighbourhood) | after 2 | **candidate-later** (gate: a working per-experience pass) |
| 6 | **Freemium: photo-count cap per experience** | creator, to exceed N photos | **Splitwise Pro** gates *"Unlimited expenses"*; **Google One** 15 GB free → 100 GB **$1.99/mo** (`one.google.com/about/plans`) | count query + entitlement + billing + an at-cap UI | none | after the cap binds | **candidate-later** (gate: **F-140 video**, or evidence from F-247 that any real trip approaches a cap; today the relieved cost is $0.00085/trip/mo — M2) |
| 7 | **Freemium: total bytes per account** | account holder, to exceed N GB | **Google One**, exactly this model | **L2's meter first**, then entitlement + billing | none | after L2 + F-140 | **candidate-later** (gate: L2 metering, then F-140) |
| 8 | **Freemium: experiences-per-account cap** | account holder, to create the N+1th experience | Splitwise's "Unlimited expenses" is the nearest analogue | a `count(*)` — countable **today**, no metering needed | none | **now**, technically | **candidate-later** (gate: F-247 — with nothing instrumented, nobody knows whether any user has ever hit any N) |
| 9 | **Paid "keep originals" fidelity tier** | subscriber, so uploads are not downscaled | **no comparator gates fidelity behind a plan.** Google Photos' Storage saver resizes >16 MP to 16 MP and video >1080p, and *both* quality tiers count against the 15 GB (`support.google.com/photos/answer/6220791`) — Google sells **quantity**, not fidelity | an upload branch, L2's meter, entitlement, billing | none published — it re-creates ~15× the storage cost per paying user *on purpose*, which is the honest version of a paid tier | after L2 | **candidate-later** (gate: L2; and it is the prerequisite for options 17–18) |
| 10 | **Premium: AI receipt scanning** | subscriber | **Splitwise Pro** gates *"Receipt scanning"*; `trippyapp.app` ships it (F-252) | the deferred AI work, an AI provider, and a **server tier** | `ACCEPTED.md`'s publishable-key entry — its revisit trigger is *"a server/edge-function tier that holds real credentials"*, which this fires; per-call COGS becomes a real variable cost, the first in the app | post-AI-decision | **candidate-later** (gate: AI provider + server tier) |
| 11 | **Premium: AI captions / search / highlights** | subscriber | **Wanderlog Pro** gates its AI assistant and unlimited AI messages (`apps.apple.com/.../id1476732439`) | as 10, plus embeddings storage | as 10; also the first time user *content* leaves for a third party (F-196) | post-AI-decision | **candidate-later** (gate: as 10) |
| 12 | **Premium: multi-currency** | subscriber, for a trip abroad | **Splitwise Pro** gates *"Currency conversion"*; `trippyapp.app` ships multi-currency (F-252) | a currency column on `expenses` (absent), an FX source, and `create_expense`'s money invariant re-derived per currency | `expense_splits`' sum-to-total invariant is the schema's most carefully guarded rule (F-217) — multi-currency is the single largest change to it | after schema work | **candidate-later** (gate: currency modelling + the invariant) |
| 13 | **Premium: self-serve export (CSV / PDF / photo zip)** | subscriber | **Settle Up** gates *"Excel export"* while free keeps CSV — i.e. the paid/free export split is an established shape | an export path | **F-196 explicitly warns** export-as-definer-RPC is an exfiltration primitive, and F-172 shipped export deliberately as a manual email. A *paid* self-serve export is fine only if the **free** manual route stays — a data-access right cannot sit behind a paywall | after a safe design | **candidate-later** (gate: F-196's constraint; free manual route must remain) |
| 14 | **Founding-member lifetime deal** | early user, once, forever | **Settle Up "Lifetime Group Premium $149.99"** | entitlement + billing, and a promise that must be honoured indefinitely | none published; the risk is that it prices a product that does not exist yet | after a tier exists | **candidate-later** (gate: a defined paid tier) |
| 15 | **Premium: video length / count** | subscriber or pass-holder | **Google Photos** caps free video at 1080p in Storage saver | **F-140** (open, scoped, deferred) | none | post-F-140 | **candidate-later** (gate: **F-140** — and this is the one option whose cost basis is real: 50 MB/file, "free tier 1 GB ≈ 20 videos" per F-140's own scope) |
| 16 | **Trip-history retention cap** (free keeps N months; paid keeps forever) | account holder, to keep old trips | **Google One**'s tiers are the storage analogue; no comparator in this category gates *history by age* | a retention job, entitlement, and a deletion-warning path | **the published privacy policy**: *"Your data is kept for as long as your account exists"* (`privacy:93`). Deleting a group's photos on a clock contradicts it | posture change | **strained** (posture: the retention sentence — L1) |
| 17 | **Physical: printed memory book** | any member, after the trip, per book | **Chatbooks Classic 6×6" softcover: $22.66 ≤60 pp, $33.66 ≤120 pp, $66.55 ≤366 pp; Luxury Layflat from $115; Monthbooks from $15/book; Monthly Minis $10/book; "Free standard shipping, always"** (`chatbooks.com/products/photo-books`) | a print-fulfilment partner, a layout engine, a checkout with a **shipping address** (new personal data + sales tax), returns/reprints — **and full-resolution originals, which trippy no longer keeps** | **F-164's fix.** 1600 px long edge is ~267 DPI at 6×6" (usable), ~200 DPI at 8×8" (soft), ~160 DPI at 10×10" (visibly soft). Selling anything larger than a 6×6" book means keeping originals — i.e. reversing the fix that made storage nearly free | posture change | **strained** (posture: re-introducing full-resolution storage — option 9 is its prerequisite) |
| 18 | **Physical: prints / tiles / calendars** | any member, per item | **Popsa** ships photo books, calendars, tiles, prints, boxes, magnets (`popsa.com/en-us` — products listed, no prices published on the page) | as 17 | as 17, and worse: a 6×6" print ceiling rules out wall-format products entirely | posture change | **strained** (posture: as 17) |
| 19 | **B2B: weddings & event planners** | a planner or venue, per event or per seat | **Chatbooks** markets Occasions → Wedding as a segment; no group-hub B2B comparator found | multi-experience admin, branding, invoicing, contracts, a sales motion | it changes the buyer from a friend to a business, and therefore the product: SLAs, support, and a liability clause that cannot say "which, today, is nothing" (`terms:80`) | posture change | **strained** (posture: who the customer is. `CLAUDE.md`'s own example is "Sarah's Wedding", so the wedge is real) |
| 20 | **B2B: team offsites / white-label / API** | a company, per offsite or per licence | none obtained | as 19, plus SSO, tenancy, and an API surface trippy does not have (there is no backend — `AUDITOR-CONVENTIONS.md`) | as 19, plus every RLS assumption is written for consumer membership, not tenancy | posture change | **strained** (posture: as 19) |
| 21 | **Booking / activity affiliate** | nobody directly; the operator pays trippy a share | **Booking.com affiliate, first-party:** Stays **25%** of Booking.com's revenue at 1–50 stayed reservations/mo (rising to 40% at 500+); their own example — *"if a reservation is worth 100 EUR and Booking.com earns 15 EUR from it, a Tier 1 partner would earn 3.75 EUR"*, i.e. **~3.75% of booking value**. Attractions 30%, Car rental 40%, **Flights a fixed 2.00 per reservation**. Commission only on **materialised** bookings; **paid monthly only once the unpaid balance exceeds 100 EUR**, with a **two-month** materialisation lag then 2–3 weeks to pay (`affiliates.support.booking.com/kb/s/article/Commission-and-Payments`) | an affiliate account, links in the itinerary, FTC-style disclosure, and a new entry in the privacy policy's third-party list | the privacy policy's "Services we rely on" list needs a row; a reasonable reader may hear an affiliate link as the "no advertising" sentence's neighbour, and the honest answer is to say so rather than argue it | after a user base | **candidate-later** (gate: **~27 completed hotel stays per payout cycle** to clear €100 — orders of magnitude past today's base, and the money arrives ~3 months after the trip) |
| 22 | **Travel insurance referral** | the insurer, per policy | **no first-party rate obtained this run** (SafetyWing's affiliate pages 404'd) | as 21 | as 21 | after a user base | **candidate-later**, **unpriced** — do not plan from it until a rate is fetched |
| 23 | **Payment-provider referral (Venmo / Cash App / PayPal)** | the provider, for sending it settle-up traffic | **no developer revenue-share program found.** PayPal's only Venmo developer program is *merchant checkout* — "add Venmo as a payment button to existing Checkout integrations" (`developer.paypal.com/v5/venmo/overview`), which is being in the money flow | — | the no-funds line: the only program that exists is the one it forbids | never, as designed | **ruled-out** (no program exists; the available one is option 24) |
| 24 | **Settlement fees, float, interchange** | the group, on its own money | **Tricount's owner is a licensed bank** — the site brands as *"tricount by bunq"* with bunq-card auto-import. The settlement model in this category is executed by a bank, which is the price of entry | wallets, ledgers, KYC/AML, state money-transmitter licensing, dispute handling | **the no-funds posture**: `CLAUDE.md` Open decisions (*"trippy deliberately handles no funds and no credentials"*), `ACCEPTED.md`'s payment-link entry (whose Scope line is also the App Store answer), and `terms:56-63` (*"We never hold, transfer, or process money"*). It also forfeits the five security properties F-196 credits the string-builder design with | never, as posture stands | **ruled-out** (this is the option the posture exists to reject — it changes what company trippy is) |
| 25 | **Advertising / sponsored placement** | advertisers, for attention | **it demonstrably works here**: Splitwise Pro sells *"A totally ad-free experience"* and Settle Up Premium sells "ad-free" — both free tiers are ad-supported | an ad SDK or network | **`privacy.component.html:38`** (*"We run no analytics, no advertising, and no tracking cookies"*) and **`:48`** (*"We don't sell your data or use it for advertising"*). The live CSP would also block every network — `connect-src` admits only two Supabase origins and Nominatim (measured, F-247) | never, as promised | **ruled-out**. What amending would cost: this is the only sentence a competitor could quote against trippy, on a product holding other people's photos and financial records — and it is currently the *unpublished* version, which makes changing it cheap today and expensive later (L1) |
| 26 | **Data monetization / aggregate travel insights** | data buyers | none sought | a pipeline | the same two sentences, plus the whole privacy posture. The data is other people's photos and financial records | never | **ruled-out** |
| 27 | **Charging for invites / capping members** | the creator, to invite the Nth member | Partiful's ticketing is the nearest, and it charges *guests* for a paid event, not the host for inviting | entitlement on `experience_members` | no published promise — but it taxes **the only acquisition channel that exists** (F-245, F-254) and the loop is already broken at the pre-signup surface | never advisable | **ruled-out on strategy, not on a promise** — recorded so nobody proposes it as the obvious lever |

---

## Comparator business models

Every figure fetched **2026-08-08**. "Free" always has a mechanism; the mechanism is the lesson.

| product | model | price, as published | what it gates | what it tells trippy |
|---|---|---|---|---|
| **Splitwise** | freemium subscription + ads on free | IAP ladder **$2.99 / $3.99 / $4.99 / $29.99 / $39.99** (`apps.apple.com/us/app/splitwise/id458023433`) | *Unlimited expenses, Transaction import, Currency conversion, Charts and graphs, Receipt scanning, Itemization, Expense search, Default split settings, Early access, "A totally ad-free experience"* (`splitwise.com/pro`) | The category's reference model. It gates **volume** and **convenience**, not the core act. Users in this category do tolerate a paywall — on the second-order features. (Its exact free expense cap is not published first-party; treat blog figures as unverified.) |
| **Settle Up** | freemium, **two axes**: per-user *and* per-group | Monthly Premium **$3.99**, Yearly **$19.99**; **Group Premium 1 wk $5.99 / 2 wk $9.99 / 1 mo $14.99 / 2 mo $14.99 / 1 yr $39.99 / one-time $39.99 / Lifetime $149.99** (`apps.apple.com/us/app/id737534985`) | ad-free, receipt photos, recurring/future expenses, custom categories, Excel export, analytics; free keeps unlimited transactions and CSV export | **The most important row in this table.** Per-group and duration-scoped passes are *shipping today* in the adjacent category. It also shows the free tier can stay generous (unlimited transactions) while the paid tier sells storage-ish and convenience features. |
| **Tricount** | free, bank-funded | *"Free & unlimited – No subscription, no hidden fees, no limit on tricounts or expenses"*; **no in-app purchases listed at all**; site titled *"tricount by bunq"* (`tricount.com/en`, `apps.apple.com/us/app/id349866256`) | nothing | Free here is a **customer-acquisition channel for a bank**. trippy has no such parent, so "just be free like Tricount" is not a strategy trippy can copy — it is a strategy trippy is *competing against*. |
| **Google Photos / One** | storage subscription | **15 GB free**, **100 GB $1.99/mo**, 2 TB $9.99/mo, 5 TB $19.99/mo (`one.google.com/about/plans`) | quantity. Storage saver resizes >16 MP → 16 MP and video >1080p → 1080p, and **both quality tiers count against the quota** (`support.google.com/photos/answer/6220791`) | Sets the **price anchor trippy cannot beat on storage**: $1.99 for 100 GB is ~$0.02/GB/month retail, against Supabase's $0.0213/GB wholesale. trippy must never sell storage as storage — it must sell storage *organised by trip*, which is the thing Google does not do. |
| **The group chat** | free, pre-installed, platform-funded | $0 | nothing | The real incumbent. Cannot be beaten on price, reach or habit. Only beaten on the thing it cannot do: keep a trip's photos, money and plans together after the scroll. |
| **Wanderlog** | freemium subscription | IAP: **Monthly $5.99 / $16.99; Annual $31.99 / $39.99 / $49.99 / $59.99** (`apps.apple.com/us/app/id1476732439`); ToS confirms recurring subscriptions and non-refundable fees (`wanderlog.com/terms`) | *"export your trip to Google Maps and link your Gmail account"*; per the listing also offline access, AI assistant, route optimization, booking deals, unlimited attachments, ad-free | Region- and cohort-priced annual subscriptions in the $32–60 band. Its ToS **discloses no affiliate compensation**, so the "Wanderlog monetizes bookings" assumption in this lane's brief is **not first-party verifiable** — treat option 21 as anchored on Booking.com's own numbers, not on Wanderlog. |
| **TripIt** | freemium subscription, annual only | **TripIt Pro (1 Year) $48.99** (`apps.apple.com/us/app/id311035142`) | real-time flight alerts, fare-drop refunds, reward tracking, airport maps, disruption alerts | Annual-only, at the top of the category's range, for **live operational value during travel**. trippy has no live data feed and cannot reach this price band; it also shows annual-only billing is normal here (and, per Pass 1, 2–3× more fee-efficient). |
| **Partiful** | free, VC-funded — **now with a paid per-event add-on and ticketing** | site: *"100% free, no paywalls"* (`partiful.com`). Store: **Premium Add-On $4.95**, **Premium Add-On (2 Pack) $9.90** (`apps.apple.com/us/app/id1662982304`). Also ticket tiers + QR check-in | the add-on's contents are not described on either surface | The closest positioning comparator, and it moved. A **$4.95 per-event add-on** is a directly usable price anchor for options 2–3, and ticketing shows even a free product eventually reaches for the money flow. Its two surfaces disagree, which is itself the lesson about believing a homepage. |
| **Chatbooks** | physical goods + subscription | Classic 6×6" softcover **$22.66** (≤60 pp) / **$33.66** (≤120) / **$66.55** (≤366); Luxury Layflat **from $115**; Monthbooks **from $15/book**; Monthly Minis **$10/book**; *"Free standard shipping, always"* (`chatbooks.com/products/photo-books`) | nothing — it sells objects | The willingness-to-pay moment is real and the price points are 5–20× a monthly subscription. But it is a **manufacturing business**: COGS, fulfilment, returns, tax, addresses — and it needs pixels trippy discarded (option 17). |
| **Popsa** | physical goods | products listed (books, calendars, tiles, prints, boxes, ornaments, magnets); **no prices published on the page** | — | Confirms the product surface; provides no usable price. |
| **the two other Trippys** | per F-252 — `letsgetrippy.com` (group travel, voting, real-time splitting, AI itinerary) and `trippyapp.app` (itineraries, splitting, **receipt scanning**, **multi-currency**, both stores) | not obtained this run | — | Two same-named products already ship options 10 and 12. Those are not differentiators for trippy; they are table stakes in a namespace it shares (F-252). |

**Processor and channel economics, fetched today:**

| provider | fee | note |
|---|---|---|
| **Stripe** | **2.9% + $0.30** domestic card; +1.5% international; +1% currency conversion; **Stripe Billing 0.7%** of billing volume | cheapest at every price point above; **trippy is the merchant, so trippy owns VAT/sales-tax registration** |
| **Paddle** | **5% + 50¢** per checkout | **merchant of record**: *"Full tax registration, filing and remittance"* included. Costs ~8 points more at $2.99/mo, ~2 points more at $29.99/yr, and removes an entire compliance surface from a solo operator |
| **Apple App Store** | **15%** under $1M annual proceeds (Small Business Program; standard 30% above) | **Guideline 3.1.1(a): US-storefront apps may link out to the developer's own purchase site without an entitlement.** Outside the US, IAP is mandatory for digital content |
| **Google Play** | **15%** on the first $1M/yr, 30% above; **15% on auto-renewing subscriptions regardless of revenue**; the page also describes reduced EEA/UK/US rates (10% new installs, 20–25% existing) *"starting June 30, 2026"* | verify the regional rates against the console before planning from them — they post-date most secondary writing |

---

## Pass 4 — Fit, sequencing, and the cheapest first dollar

### What trippy actually has to sell

Grade the catalog against this product, not a generic one:

- **The wedge is the seam, and the seam is not built.** F-253's argument is right and F-149 is `open`:
  no expense↔itinerary, photo↔day or chat↔expense edge exists. The one thing that would justify a
  price *over* four free incumbents is the feature that does not exist. Everything else trippy sells
  is a worse version of something free.
- **The storage moat is real but currently costless.** M2: ~40 MB/trip, under 3¢/month. The pillar
  competitors do not solve (a trip's photos, kept with its money and its plans) is still trippy's, but
  it is not yet *expensive*, and a paywall on a costless resource has no story.
- **The user base cannot support a subscription and can support a tip.** Production has held real users
  since 2026-08-04; nothing counts them (F-247). Break-even is 8–16 subscribers. Nobody can currently
  say whether that is 5% or 50% of the base.
- **The channel is broken upstream of any price.** F-245: every invited stranger lands on
  *"Sign in — Welcome back, enter your details."* Monetizing a funnel whose first screen turns away
  the people it was built for is spending effort at the wrong end.
- **Nothing can ship.** M1. Every option in the catalog terminates in a deploy.

### The prerequisites every charging path shares

1. **A deploy path.** M1 — $9/month, or a cadence change. Everything else is downstream.
2. **A billing integration.** Zero exists. Stripe for margin (trippy owns tax); Paddle for
   compliance (≈2–8 points, VAT handled). For a solo operator selling worldwide, **Paddle's premium
   is the cheapest tax advice available** — say that out loud rather than defaulting to Stripe on rate.
3. **An entitlement primitive.** No column in any of 20 tables. Whatever it is, it must be
   **server-enforced**: `AUDITOR-CONVENTIONS.md`'s one fact is that there is no backend, so a paywall
   in TypeScript is a suggestion. A paid gate is an RLS policy or a definer RPC, or it is nothing.
4. **The legal wording, amended in the same commit** as the thing that requires it — L1, and cheapest
   before first publication.
5. **Counters, so a price can ever be evaluated** — F-247, marketing's, `open`.
6. **Metering, if the price is keyed to storage** — L2.
7. **Account deletion (F-243) and the store gates** — only if the store route is taken; web billing
   first avoids both, and in the US storefront can survive alongside an app (3.1.1(a)).

### The cheapest first dollar

**Today, in ascending order of cost to build:**

1. **A "support trippy" row with a Stripe payment link.** An `<a href>`, architecturally identical to
   the payment deep-links already accepted in `ACCEPTED.md`. No schema change, no entitlement, no
   metering, no policy amendment (a gift is not a charge, and `terms:69`'s "free of charge" stays
   true). Ceiling: low — a handful of dollars a month, plausibly enough to cover M1's $9. **This is
   the cheapest first dollar and it is not a business model; it is a way to stop the platform bill
   being a reason not to ship.**
2. **A per-experience pass** (options 2/3) at **$4.95–$9.99**, anchored on Partiful's $4.95 and
   Settle Up's $14.99/month group pass. Needs billing + one entitlement + one gate. **4–9 passes a
   month covers the entire platform floor.** No subscription machinery, no churn, no dunning, and it
   matches how the product is used — two or three trips a year, not a monthly habit.
3. **Everything else waits on a gate**, and the gates are named in the catalog.

### The tripwire

**Do not build a storage paywall yet, and here is the line that says when.**

> **When F-140 ships video, the storage denominator moves back by more than an order of magnitude —
> and that is the moment a paid storage tier acquires a real cost to relieve.** F-140's own scope note
> (2026-08-07) already says *"videos skip the downscaler"*, caps video at 50 MB/file, and estimates
> *"free tier 1 GB ≈ 20 videos"*. Ten videos in one trip is **500 MB** — more than 12× that trip's
> entire photo footprint, and 12× the number M2 corrects. The same note asks the scale lane to
> "measure storage burn before announcing"; the line it does not contain is that **the same
> measurement is the trigger for a price.**

Three subsidiary tripwires, so the conclusion is not just "wait":

- **Ship the legal wording before the freeze lifts** (L1). This window closes on the next production
  deploy and never reopens as cheaply.
- **Ship F-247's counters before pricing anything** (marketing's row). Any number in this report is a
  comparator-anchored hypothesis; the only way it becomes a forecast is a denominator of real users.
- **Decide the storage-aggregate grain before writing L2's function**, because it decides who the bill
  lands on and therefore which of options 6–9 is even expressible.

**And the honest headline conclusion: not yet.** trippy's costs are $0/month in cash, $36/month
properly provisioned, and under 3¢/month per group. It does not need revenue; it needs a **$9 deploy
plan**, the **seam** it claims (F-149), a **fixed funnel** (F-245), and **counters** (F-247). The
first dollar is worth taking now only in its cheapest form — a tip link that covers the hosting bill
— and the real model becomes both buildable and *sellable* at the moment video makes storage cost
something again.

---

## Regression pass

This lane owns no prior rows — first run. The one row it inherits by instruction:

| row | lane | what was re-verified | result |
|---|---|---|---|
| **F-253** (`open`, marketing) | marketing files it; its **monetization half is this lane's to regress** | its posture argument re-read against current code and today's provider rates | **Premise falsified, argument preserved.** "Handling no funds is a strength" — holds, verified against `terms:56-63` and `ACCEPTED.md`. "The viable line is storage and trip history (F-164's 630 MB/trip)" — the **cost basis is 15.8× stale**; F-164's fix shipped and is live. Filed as **F-256**, cross-referenced. "No billing integration of any kind exists, and host credits are already exhausted" — **both re-confirmed by execution** today. Status unchanged (not this lane's to change). |
| **F-164** (`fixed`, scale) | consumed, not re-measured | fix present at HEAD **and in the live deploy** (`git cat-file -e 304ecf4:…/image-downscale.ts`); constants and both call sites read | **holds.** Its numbers are superseded by its own fix, which is the fix working, not a regression. |
| **F-247** (`open`, marketing) | cited, not re-filed | the CSP and the policy sentence | holds — with one amendment recorded in **F-257**: its "would make the published privacy policy false" premise is currently soft, because `304ecf4` publishes no policy at all. |

## Handoffs

- **docs** — this lane's own agent definition states "F-164: ~630 MB/trip" and "Consume those numbers;
  never re-measure them", which is now 15.8× wrong and instructs future runs to price against it
  (`.claude/agents/trippy-monetization-auditor.md`). Same class as F-072/F-197: an agent file
  carrying a fact the ledger has moved past. F-256 is the finding; the file edit is docs'.
- **docs** — the same file asserts "No comparator does this" of the group-native/per-group model.
  Settle Up ships it (I2). Worth correcting in the same pass.
- **production** — the Netlify freeze's *price* is M1 (mine); the *decision to pay it*, the billing
  operations if a model is chosen, and the sales-tax/VAT surface are production's the moment a charge
  exists. Also: Supabase Free's **1-week inactivity pause** is an availability cliff on a project with
  real users and appears in no ledger row I could find.
- **marketing** — Partiful now carries a paid per-event add-on and event ticketing, against the
  "100% free, no paywalls" claim F-253 recorded from its homepage. Its alternatives table's Partiful
  row is stale in the direction that flatters the competitor.
- **feature** — F-149 (the seam) is the feature the entire monetization case rests on, and F-140
  (video) is the event that makes any storage-keyed price sellable. Both `open`. If either is
  prioritised, this lane's conclusion changes.
- **scale** — when video ships, the storage/egress model needs re-measuring at 50 MB/file; F-140's
  scope note already asks for it, and this lane needs the same number to price a tier.

## Since the last report

First report in this lane; nothing to delta. What existed before it: F-253's monetization half
(inherited, regressed above, premise corrected as F-256) and F-164's cost measurement (consumed, and
superseded by its own shipped fix). New this run: **F-255 … F-261** — two MEDIUM, two LOW, three
INFO. Nothing regressed.
