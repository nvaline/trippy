-- A trip's cover is one of its own photos (F-086).
--
-- Every experience rendered an unrelated stranger's stock photograph — on the
-- dashboard, the calendar, the map and the detail hero — because
-- `cover_photo_url` was written by nothing and the client fell back to
-- picsum.photos. That cost two img-src entries in the CSP and a request to a
-- third party, carrying an experience id, on every dashboard load.
--
-- The photo is already uploaded, downscaled and thumbnailed, so this is a
-- foreign key rather than a feature: no upload path, no bucket rule, and no
-- second copy of an image the album already holds.

alter table public.experiences
  -- ON DELETE SET NULL is the design, not housekeeping. Delete the photo and
  -- the cover un-sets itself; a cover pointing at a row that is gone would
  -- render as a permanently broken image that nobody could clear.
  --
  -- The constraint is NAMED rather than left to Postgres, even though the
  -- auto-generated name would be this exact string. The name is load-bearing:
  -- experiences now has two paths to media, and PostgREST silently resolved
  -- `media ( count )` from a to-many count into a to-one join the moment this
  -- column appeared. The client disambiguates both embeds by constraint name,
  -- so a future migration recreating this FK under a different name would
  -- break the dashboard's photo counts with nothing failing at build time.
  add column cover_media_id uuid
    constraint experiences_cover_media_id_fkey
    references media (id) on delete set null;

-- Setting it. Two rules, and only the first is obvious.
create function public.set_experience_cover(p_experience_id uuid, p_media_id uuid)
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  v_owns boolean;
begin
  -- 1. The creator only, matching update_experience. Combining "no such
  --    experience" with "not yours" is deliberate there and here: the error
  --    must not confirm that an experience the caller cannot see exists.
  select exists (
    select 1 from experiences
    where id = p_experience_id and created_by = auth.uid()
  ) into v_owns;

  if not v_owns then
    raise exception 'Only the creator can set this experience''s cover';
  end if;

  -- 2. The photo must BELONG to this experience. Without this clause the cover
  --    column becomes a way to read across an experience boundary: a trip's
  --    owner could point their cover at a photo from a trip they are not in,
  --    and every member of the first trip would then be served a signed URL
  --    for it. No client would ever attempt that, which is exactly why it is
  --    checked here and probed rather than left to the UI.
  --
  --    Null is allowed through, deliberately: it is how a cover is cleared.
  if p_media_id is not null and not exists (
    select 1 from media
    where id = p_media_id and experience_id = p_experience_id
  ) then
    raise exception 'That photo is not part of this experience';
  end if;

  update experiences set cover_media_id = p_media_id where id = p_experience_id;
end;
$$;

revoke execute on function public.set_experience_cover(uuid, uuid) from public, anon;
grant execute on function public.set_experience_cover(uuid, uuid) to authenticated;
