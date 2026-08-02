-- Fixes the policy added one migration ago, which never granted anything.
--
-- It read:
--
--   where e.id = (storage.foldername(name))[1]::uuid
--
-- inside `select 1 from public.experiences e`. `name` is ambiguous there, and
-- the innermost scope wins — so it resolved to experiences.name, the trip's
-- title, not storage.objects.name. storage.foldername('Kyoto Autumn 2026')
-- has no path separator, so [1] is NULL, `e.id = NULL` is never true, and the
-- policy silently granted nothing. No error, no match, no clue.
--
-- The pre-existing storage policies dodge this only by accident: they join to
-- public.media, which has no `name` column, so the reference could only ever
-- mean storage.objects.name.
--
-- Qualifying the column is the fix. Caught by testing that a file with no media
-- row — the case only this policy can authorise — was still undeletable.

drop policy if exists "experience creator can delete its media files" on storage.objects;

create policy "experience creator can delete its media files"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'media'
    and exists (
      select 1 from public.experiences e
      where e.id = (storage.foldername(storage.objects.name))[1]::uuid
        and e.created_by = auth.uid()
    )
  );
