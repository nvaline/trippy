-- Audit M1: deleting an experience orphaned every one of its photo files.
--
-- The client deleted the experiences row and nothing else. The cascade takes
-- the media rows and the experience_members rows; the storage objects under
-- "<experience_id>/…" survive it. From that instant
-- is_experience_member(<experience_id>) is false for everyone, so nobody can
-- read the files, and "uploader can delete their media file" keys off a media
-- row that no longer exists, so nobody can delete them either. Permanently
-- stranded bytes, still billed, removable only with the service_role key or
-- from the dashboard.
--
-- The client-side half of the fix sweeps the storage objects before deleting
-- the row. This policy is what lets that sweep succeed: an experience's creator
-- is not necessarily every photo's uploader, and the existing delete policy is
-- scoped to the uploader.
--
-- Additive — policies are OR'd, so "uploader can delete their media file"
-- still applies and an uploader can still remove their own photo from an
-- experience they don't own.
--
-- This grants the creator strictly less than they already have: they can delete
-- the entire experience, and every file in it along with it. It opens nothing
-- that wasn't already reachable.
--
-- Note the cleanup cannot be done in SQL. Supabase keeps object metadata in
-- storage.objects and the bytes in S3; deleting the row leaves the bytes, which
-- would hide the problem rather than fix it. Removal has to go through the
-- Storage API, which is why this is a policy enabling a client sweep rather
-- than a trigger or a security-definer function.

create policy "experience creator can delete its media files"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'media'
    and exists (
      select 1 from public.experiences e
      where e.id = (storage.foldername(name))[1]::uuid
        and e.created_by = auth.uid()
    )
  );
