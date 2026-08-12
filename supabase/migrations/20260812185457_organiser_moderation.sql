-- F-275: an organiser can remove reported content, not just the person who
-- posted it.
--
-- ## What was actually missing
--
-- Five kinds are reportable (`media`, `comment`, `message`, `idea`, `member`)
-- and only two had a remedy an organiser could reach: `member` via
-- `remove_experience_member`, and `message` via `delete_chat_message`, which
-- F-146 authorised for the trip creator. For a photo, a comment or an idea the
-- only remedy was removing its author from the trip — a sledgehammer for one
-- bad photo, and F-271's shipped copy promised otherwise until it was corrected
-- on 2026-08-12.
--
-- "creator can delete their own idea" and "uploader can delete their media"
-- mean the ROW's author, not the trip's organiser. The one object whose name
-- suggests otherwise — the `experience creator can delete its media files`
-- storage policy — grants delete on `storage.objects` for the sweep that runs
-- when a whole experience is deleted, and says nothing about `media` rows.
--
-- ## Gated on is_experience_admin(), deliberately, and not on created_by
--
-- `delete_chat_message` authorises `experiences.created_by`. This does not, and
-- the difference is forward-compatibility: `is_experience_admin()` is true for
-- the `owner` role today and would extend by itself if F-144's role-management
-- work ever makes `admin` reachable, where a `created_by` check would have to be
-- found and rewritten four times.
--
-- It is a definer function, so calling it inside a policy is safe — F-193's trap
-- is a *subquery* over an RLS-protected table, which this is not.
--
-- ## The storage policy moves with it, and that is the point
--
-- Row authority and object authority have to agree. Deleting the `media` row
-- while the bytes stay reachable by signed URL is not moderation, it is a
-- broken thumbnail — so `experience creator can delete its media files` is
-- rebuilt on the same predicate. Today the two are equivalent (the creator is
-- the owner); F-243 established they CAN diverge, since account deletion moves
-- `created_by` and the `owner` role together precisely so they do not.
--
-- SQL cannot delete a storage object (F-266: the platform raises "Use the
-- Storage API instead"), so the client still removes the bytes and this policy
-- is what permits it.

-- --- media -------------------------------------------------------------------

drop policy "uploader can delete their media" on media;

create policy "uploader or organiser can delete media" on media for delete to authenticated
  using (
    (uploaded_by = auth.uid() or is_experience_admin(experience_id))
    and is_experience_member(experience_id)
  );

-- The membership clause is kept for BOTH branches on purpose: a removed member
-- must not reach back into an experience's content (F-064), and an organiser
-- who has left is no longer an organiser.

drop policy "experience creator can delete its media files" on storage.objects;

create policy "experience organiser can delete its media files" on storage.objects for delete to authenticated
  using (
    bucket_id = 'media'
    and is_experience_admin((storage.foldername(storage.objects.name))[1]::uuid)
  );

-- storage.objects.name stays qualified even though the subquery is gone. The
-- old form needed it because public.experiences has its own `name` column and
-- an unqualified reference resolved to that, silently matching nothing; keeping
-- the qualification means the next person to add a subquery here inherits the
-- safe spelling rather than rediscovering the trap.

-- --- ideas -------------------------------------------------------------------

drop policy "creator can delete their own idea" on ideas;

create policy "creator or organiser can delete an idea" on ideas for delete to authenticated
  using (
    (suggested_by = auth.uid() or is_experience_admin(experience_id))
    and is_experience_member(experience_id)
  );

-- --- comments ----------------------------------------------------------------
--
-- Already an RPC with an archive, so the organiser branch costs one predicate
-- and the audit trail comes free: `deleted_comments.deleted_by` already records
-- WHO removed it, which is exactly the column that matters once it can be
-- someone other than the author.
--
-- The lookup is split in two so the refusal can stay indistinguishable: a
-- caller who may not delete this comment gets the same message whether it does
-- not exist or simply is not theirs, rather than an oracle for which comment
-- ids are real.

create or replace function public.delete_comment(p_comment_id uuid)
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  v_comment comments%rowtype;
begin
  select * into v_comment
  from comments
  where id = p_comment_id
    and deleted_at is null
    -- Current membership, not just authorship: a definer function does its own
    -- lookup and never passes through the SELECT policy, which is why this was
    -- the one path a removed member could still use (F-064).
    and is_experience_member(experience_id)
  for update;

  if not found then
    raise exception 'No comment of yours to delete';
  end if;

  if v_comment.author_id <> auth.uid() and not is_experience_admin(v_comment.experience_id) then
    raise exception 'No comment of yours to delete';
  end if;

  insert into deleted_comments (
    comment_id, experience_id, media_id, author_id, body, comment_created_at, deleted_by
  )
  values (
    v_comment.id, v_comment.experience_id, v_comment.media_id, v_comment.author_id,
    v_comment.body, v_comment.created_at, auth.uid()
  );

  update comments
  set body = null,
      deleted_at = now(),
      deleted_by = auth.uid()
  where id = p_comment_id;
end;
$$;

revoke execute on function public.delete_comment(uuid) from public, anon;
grant execute on function public.delete_comment(uuid) to authenticated;
