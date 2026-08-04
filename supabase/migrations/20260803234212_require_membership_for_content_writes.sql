-- F-064: a non-member must not be able to mutate an experience's content.
--
-- The INSERT policies have always carried is_experience_member(); the
-- UPDATE/DELETE paths only checked authorship, treating "I wrote this" as
-- permanent. The collab audit proved that reachable: `admins can remove
-- non-owners` exists with no UI, so an owner removed a member from a devtools
-- console and that removed member's delete_comment call still succeeded —
-- body cleared and archived, from outside the experience.
--
-- Two of the four below were already unreachable through PostgREST for a
-- removed member, because a filtered UPDATE is scoped by the SELECT policy and
-- that does check membership. They are fixed anyway: relying on the shape of
-- someone else's query planner is not a security boundary. delete_comment is
-- the one that was genuinely open — a security-definer RPC does its own lookup
-- and never passes through the SELECT policy at all.
--
-- Consequence, deliberate: a removed member can no longer delete their own
-- photos or edit their own comments in that experience. "Removed" now means
-- removed for writes in both directions. Recorded in audit/ACCEPTED.md.

drop policy "author can edit their comment" on public.comments;

create policy "author can edit their comment" on public.comments
  for update to authenticated
  using (author_id = auth.uid() and deleted_at is null and is_experience_member(experience_id))
  with check (author_id = auth.uid() and deleted_at is null and is_experience_member(experience_id));

drop policy "uploader can edit their media caption" on public.media;

create policy "uploader can edit their media caption" on public.media
  for update to authenticated
  using (uploaded_by = auth.uid() and is_experience_member(experience_id))
  with check (uploaded_by = auth.uid() and is_experience_member(experience_id));

drop policy "uploader can delete their media" on public.media;

create policy "uploader can delete their media" on public.media
  for delete to authenticated
  using (uploaded_by = auth.uid() and is_experience_member(experience_id));

-- The live one. is_experience_member is itself security definer, but it reads
-- auth.uid() — the calling user — so it answers the right question here.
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
    and author_id = auth.uid()
    and deleted_at is null
    and is_experience_member(experience_id)
  for update;

  if not found then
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
