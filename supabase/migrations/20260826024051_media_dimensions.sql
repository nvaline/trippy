-- Capture time and dimensions for photos, and a sort key the timeline can
-- actually paginate on.
--
-- `media.taken_at` needs no migration — it has existed since the table did and
-- was simply never written (F-056), which is why the "chronological" timeline
-- has always been ordered by UPLOAD time: a photo taken on Saturday and
-- uploaded on Tuesday lands under Tuesday's day header.
--
-- ## Why a generated column rather than an expression index
--
-- The obvious move is `order by coalesce(taken_at, created_at)` with a matching
-- expression index. It orders correctly and BREAKS PAGINATION: the timeline
-- pages with a keyset cursor (`.lt('created_at', oldest)`), and PostgREST can
-- filter on a column, not on an expression. The cursor would still be comparing
-- upload times against a list ordered by capture time, which skips and repeats
-- rows at every page boundary — a bug that only appears past the first page.
--
-- `sort_at` makes the expression a real column: indexable, orderable, and
-- usable as a cursor, and Postgres keeps it correct with no trigger and no way
-- for it to drift from its inputs.

alter table media
  -- Oriented pixel size, free at capture: downscaleImage already decodes the
  -- file and returns the fitted dimensions. Lets the VIEWER reserve its box
  -- instead of reflowing when the image lands; the grid is aspect-square with
  -- object-cover and has no shift to fix.
  add column width integer,
  add column height integer,
  -- What "chronological" means. Generated and stored, so every existing row
  -- gets its upload time for free and nothing has to backfill.
  add column sort_at timestamptz
    generated always as (coalesce(taken_at, created_at)) stored;

comment on column media.width is
  'Stored pixel width, oriented. Null for rows predating capture and for video.';
comment on column media.height is
  'Stored pixel height, oriented. Null for rows predating capture and for video.';
comment on column media.sort_at is
  'Capture time when known, upload time otherwise. The timeline orders and pages on this.';

-- A dimension is either absent or a real measurement. Zero and negatives are
-- neither, and a check is cheaper than finding one inside a layout calculation.
alter table media
  add constraint media_width_positive check (width is null or width > 0),
  add constraint media_height_positive check (height is null or height > 0);

-- Serves the timeline's real query: filter by experience, order by sort_at,
-- page with a cursor on the same column. The existing
-- media_experience_type_created_idx stays for anything still asking by
-- created_at.
create index media_experience_sort_idx
  on media (experience_id, sort_at desc);
