-- Thumbnails for the timeline grid (F-164).
--
-- The grid paints every photo into a ~113px cell on a phone but downloads the
-- full 1600px variant to do it. A ~400px thumbnail alongside each photo cuts
-- what the most-viewed surface in the app costs by roughly another 7x; the
-- full image is then only fetched when someone opens the photo itself.
--
-- Nullable, with no backfill: every existing row keeps working and the client
-- falls back to storage_path when thumb_path is null. Photos uploaded before
-- this migration simply keep serving the full image into the grid, as today.
--
-- `if not exists` is not defensive habit — it records a fact. When this
-- migration was first pushed, dev already had a `thumb_path` column that no
-- migration declared, that `schema.sql` did not mention, and that the committed
-- `database.types.ts` did not contain: a hand-applied change, invisible to
-- every check in CI, because db:check-sync compares schema.sql against the
-- migrations and tsc compares code against the generated types, and neither
-- one reads the live database. The guard lets the migrations reassert ownership
-- of the column on a database that already has it, without a manual drop.
alter table media add column if not exists thumb_path text;

comment on column media.thumb_path is
  'Storage path of the ~400px grid thumbnail, or null for rows predating thumbnails (the client then falls back to storage_path).';

-- Not added to the `grant update (caption)` column list on purpose: like
-- storage_path, thumb_path is written once at insert and must not be
-- rewritable afterwards. The existing column-level grant already denies it —
-- an UPDATE naming it fails with "permission denied" before RLS is consulted.

-- ---------------------------------------------------------------------------
-- The uploader's storage DELETE policy has to learn about the second object.
--
-- It matches storage.objects.name against media.storage_path, so a thumbnail
-- matches no media row at all and the uploader could not delete it: every
-- deleted photo would strand its thumbnail as a permanently undeletable,
-- quota-consuming orphan. Widening it to accept either column is what makes
-- the two-object write safe to ship.
--
-- storage.objects.name stays qualified for the reason the original policy
-- records: public.experiences has its own `name` column, and an unqualified
-- reference silently resolves to the wrong one inside a subquery.
--
-- The creator-side policy needs no change — it matches on the folder, so it
-- already covers every object in the experience, thumbnails included.
-- ---------------------------------------------------------------------------
-- `if exists` for the same reason as the column guard above: the live database
-- has already proven it can hold objects this repo never declared, so nothing
-- here may assume the policy is exactly as the migrations left it. Dropping and
-- recreating makes the definition deterministic whatever it was before.
drop policy if exists "uploader can delete their media file" on storage.objects;

create policy "uploader can delete their media file"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'media'
    and exists (
      select 1 from public.media
      where (media.storage_path = storage.objects.name or media.thumb_path = storage.objects.name)
        and media.uploaded_by = auth.uid()
    )
  );
