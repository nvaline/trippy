-- F-289: an idea can be promoted to the itinerary once, not once per member.
--
-- `source_idea_id` had no unique constraint and `itinerary_items_source_idea_idx`
-- is not unique, so nothing server-side refused a second promotion. Executed in
-- `audit/probes/archive/collab/2026-08-14-race-catalogue.mjs` S8: both inserts
-- returned ok and two itinerary items ended up pointing at one idea.
--
-- **This is not a millisecond race.** `IdeasStore.itineraryItemIdForIdea` reads
-- `ItineraryStore.itinerary()`, which refreshes on tab entry and on visibility
-- change — so the real window is "B's tab has not been re-entered since A
-- promoted it", which is minutes wide. The collab lane measured it as larger
-- than any true race in its round.
--
-- What the group sees: a duplicate event on the calendar, and — because
-- `itineraryItemIdForIdea` returns the first match — deleting the item the
-- "already scheduled" link points at leaves the OTHER one on the calendar with
-- the idea still reading as scheduled.
--
-- Partial, because `source_idea_id` is null for every event created directly
-- and a plain unique index would allow exactly one of those in the whole table.
--
-- Safe to create: both projects were counted first
-- (`audit/probes/archive/collab/2026-08-25-f289-duplicate-promotions.mjs`) and
-- neither holds a single promoted item, let alone a duplicate. A unique index
-- FAILS on violating data, and discovering that mid-migration against real user
-- data is not the place to learn it — reconciling would mean deleting somebody's
-- calendar event, which is an owner's decision and not a migration's.
--
-- `itinerary_items_source_idea_idx` is left in place deliberately. It is now
-- largely redundant with this one, but dropping an index is its own decision
-- with its own risk, and widening a defect fix into an optimisation is how a
-- small change acquires a large blast radius.

create unique index itinerary_items_one_per_idea
  on itinerary_items (source_idea_id)
  where source_idea_id is not null;
