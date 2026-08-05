-- F-185 (CRITICAL): a member could destroy any experience's photos, including
-- after being removed from it.
--
-- Two policies were trusting each other in a circle. `media` INSERT pinned
-- experience_id and uploaded_by but said nothing about storage_path, so a
-- member could insert a row naming *another user's* storage object with
-- uploaded_by = self. The storage DELETE policy then authorized purely on
-- "a media row exists with this path and uploaded_by = me" — no folder check,
-- no membership check — so the forged row unlocked deletion of the real
-- object, and re-upload of different bytes at the same path.
--
-- The forged row's experience_id never had to match the folder in the path,
-- which is what let it reach across experiences: a member of *any* experience
-- could name a path in *any other*, and a removed member could keep doing it
-- indefinitely, since the fake row's membership check passed against the
-- experience they were still in.
--
-- Fixed on both sides rather than one, because either alone would close the
-- reported attack and leave the other half as a latent primitive for the next
-- one. This is the F-064 lesson applied a second time: that round fixed four
-- objects correctly and the property it established was still defeated later
-- by two it never touched.

-- Side 1: a media row may only ever name paths inside its own experience's
-- folder. The client already writes exactly this shape
-- ("<experience_id>/<uuid>.<ext>" and "<experience_id>/<uuid>.thumb.jpg", see
-- timeline-photo.store.ts), so no legitimate upload changes behaviour.
--
-- split_part rather than storage.foldername: this is a policy on a public
-- table and has no business depending on the storage schema's helpers.
drop policy if exists "members can upload media" on media;

create policy "members can upload media" on media for insert to authenticated
  with check (
    is_experience_member(experience_id)
    and uploaded_by = auth.uid()
    and split_part(storage_path, '/', 1) = experience_id::text
    and (thumb_path is null or split_part(thumb_path, '/', 1) = experience_id::text)
  );

-- Side 2: the storage object's own folder must agree with the media row that
-- claims it, and the caller must still be a member. Authorship is not
-- permanent — the same rule the public.media delete policy already applies
-- (F-064), which this policy was missing.
--
-- storage.objects.name stays qualified: public.experiences has its own `name`
-- column, and an unqualified reference binds to it inside the subquery,
-- silently matching nothing.
drop policy if exists "uploader can delete their media file" on storage.objects;

create policy "uploader can delete their media file"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'media'
    and exists (
      select 1 from public.media
      where (media.storage_path = storage.objects.name or media.thumb_path = storage.objects.name)
        and media.uploaded_by = auth.uid()
        and media.experience_id = (storage.foldername(storage.objects.name))[1]::uuid
        and is_experience_member(media.experience_id)
    )
  );
