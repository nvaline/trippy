-- `media.sort_at` can never be null; say so, so the generated types stop lying.
--
-- It is `coalesce(taken_at, created_at)` and `created_at` is NOT NULL, so the
-- expression has no null case. Postgres does not infer that for a generated
-- column, and PostgREST reported the column as nullable — which meant every
-- consumer had to carry a null branch that can never run. Dead defensive code
-- around an impossibility is worse than none: it implies a case a reader will
-- waste time reasoning about.
--
-- A separate migration rather than an edit to the one that added the column,
-- which is already applied: editing an applied migration leaves the file
-- describing something other than what ran. Forward-only is the honest shape.
--
-- Safe on existing data by construction — every row already has the value,
-- because the column is generated and was populated when it was added.

alter table media
  alter column sort_at set not null;
