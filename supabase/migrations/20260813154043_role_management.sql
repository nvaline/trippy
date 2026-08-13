-- F-144: the role-management RPC the roster has described since round 3 —
-- "role changes belong in a definer RPC that refuses to move the last owner,
-- written alongside the member-management UI that needs it". This is that RPC,
-- and the UI (the Members sheet) now exists to carry it.
--
-- Two functions rather than one, because the two operations have different
-- blast radii and the argument list should say so:
--
--   * set_experience_member_role moves a member between 'member' and 'admin'
--     and can never touch an owner row — so "refuses to move the last owner"
--     is enforced by construction under the single-owner model, not by
--     counting.
--   * transfer_experience_ownership is the only way an 'owner' value moves,
--     and it moves BOTH halves of ownership atomically: the owner role row
--     (what is_experience_admin and the roster read) and experiences.created_by
--     (what edit/delete/cover and delete_chat_message's creator branch read).
--     F-243's inheritance already had to move both for the same reason —
--     isCreator and is_experience_admin read different columns, and an
--     experience where they disagree has two half-owners and no whole one.
--
-- What promoting to 'admin' grants was decided before this migration, by
-- F-275: the media/ideas DELETE policies, delete_comment's organiser branch,
-- the storage delete policy and remove_experience_member all gate on
-- is_experience_admin(), which has carried an unreachable 'admin' branch since
-- the roster was written. This migration makes the branch reachable; it widens
-- nothing else. Trip editing and deletion stay with created_by, deliberately —
-- an admin moderates content and the roster, they do not own the trip.

-- Owner-only, deliberately narrower than is_experience_admin(): admins
-- moderate content and remove members, but cannot mint peers — an admin who
-- could promote would grow the admin set without the owner's say, and the
-- trust chain stays rooted in the one person every member chose to join.
create function public.set_experience_member_role(
  p_experience_id uuid,
  p_user_id uuid,
  p_role text
)
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  v_updated uuid;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  if not exists (
    select 1 from experience_members
    where experience_id = p_experience_id
      and user_id = auth.uid()
      and role = 'owner'
  ) then
    raise exception 'Only the owner can change roles';
  end if;

  -- The argument list is the whitelist (update_experience's rule): 'owner' is
  -- not a value this function will ever write, so promotion to owner cannot
  -- happen by accident here — transfer_experience_ownership is the explicit
  -- path, and it demotes the old owner in the same statement's transaction.
  if p_role not in ('admin', 'member') then
    raise exception 'Role must be admin or member';
  end if;

  -- Named refusal rather than falling through to "No such member": the owner
  -- demoting themselves would strand the experience with no owner at all,
  -- which is the "last owner" this function exists to refuse to move.
  if exists (
    select 1 from experience_members
    where experience_id = p_experience_id
      and user_id = p_user_id
      and role = 'owner'
  ) then
    raise exception 'The owner''s role cannot be changed; transfer ownership instead';
  end if;

  -- role <> 'owner' is pinned again in the WHERE despite the check above —
  -- the same belt remove_experience_member wears, so a future edit to the
  -- branch above cannot silently make owner rows writable.
  update experience_members
  set role = p_role
  where experience_id = p_experience_id
    and user_id = p_user_id
    and role <> 'owner'
  returning user_id into v_updated;

  -- Covers "not a member" and "no such experience" alike, so the error cannot
  -- confirm the existence of an experience the caller can't see.
  if v_updated is null then
    raise exception 'No such member';
  end if;
end;
$$;

revoke execute on function public.set_experience_member_role(uuid, uuid, text) from public, anon;
grant execute on function public.set_experience_member_role(uuid, uuid, text) to authenticated;

-- The only way an 'owner' value moves, and the feature that lets an owner
-- leave: hand over first, then remove_experience_member admits them like any
-- other member. The new owner is not asked — precedent is F-243's inheritance,
-- which already passes ownership without consent when an account is deleted;
-- ownership grants rights rather than debts, and the new owner can transfer
-- it on or leave nothing worse off than the trip they already joined.
create function public.transfer_experience_ownership(
  p_experience_id uuid,
  p_new_owner uuid
)
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  v_new_owner uuid;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  -- Both halves of ownership must belong to the caller before either moves.
  -- Asserted together because they move together below: a caller holding only
  -- created_by (or only the owner row) is an experience already in the
  -- half-owned state this function must not make worse.
  if not exists (
    select 1
    from experiences e
    join experience_members em on em.experience_id = e.id
    where e.id = p_experience_id
      and e.created_by = auth.uid()
      and em.user_id = auth.uid()
      and em.role = 'owner'
  ) then
    raise exception 'Only the owner can transfer ownership';
  end if;

  if p_new_owner = auth.uid() then
    raise exception 'You already own this experience';
  end if;

  update experience_members
  set role = 'owner'
  where experience_id = p_experience_id
    and user_id = p_new_owner
  returning user_id into v_new_owner;

  -- Membership is the consent boundary (F-187): ownership can only land on
  -- someone who already chose to join. Covers "no such user" alike, so the
  -- error confirms nothing about accounts outside the experience.
  if v_new_owner is null then
    raise exception 'The new owner must already be a member';
  end if;

  -- The old owner keeps organiser rights rather than dropping to member:
  -- they arranged the trip and a handover is not a resignation. The new owner
  -- can demote them with set_experience_member_role if that is wanted.
  update experience_members
  set role = 'admin'
  where experience_id = p_experience_id
    and user_id = auth.uid();

  update experiences
  set created_by = p_new_owner
  where id = p_experience_id;
end;
$$;

revoke execute on function public.transfer_experience_ownership(uuid, uuid) from public, anon;
grant execute on function public.transfer_experience_ownership(uuid, uuid) to authenticated;

-- Chat joins the other three content kinds (F-275's convention): the
-- organiser branch reads is_experience_admin() instead of created_by, so an
-- admin can moderate a reported message the same as a reported photo, comment
-- or idea. delete_chat_message predates that convention (F-146 shipped hours
-- before F-275 was decided); with 'admin' reachable, the difference stops
-- being latent — an admin who can delete anyone's photo but not their chat
-- message is an incoherence users would hit.
create or replace function public.delete_chat_message(p_message_id uuid)
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  v_message chat_messages%rowtype;
begin
  select * into v_message
  from chat_messages
  where id = p_message_id
    and deleted_at is null
    and author_id is not null
  for update;

  if not found then
    raise exception 'No such message to delete';
  end if;

  if not is_experience_member(v_message.experience_id) then
    raise exception 'No such message to delete';
  end if;

  if v_message.author_id <> auth.uid() and not is_experience_admin(v_message.experience_id) then
    raise exception 'No such message to delete';
  end if;

  insert into deleted_chat_messages (
    message_id, experience_id, author_id, body, message_created_at, deleted_by
  )
  values (
    v_message.id, v_message.experience_id, v_message.author_id,
    v_message.body, v_message.created_at, auth.uid()
  );

  update chat_messages
  set body = null,
      deleted_at = now(),
      deleted_by = auth.uid()
  where id = p_message_id;
end;
$$;

-- create or replace preserves existing grants, but the pair is restated
-- because F-057's lesson is cheap to keep and expensive to relearn.
revoke execute on function public.delete_chat_message(uuid) from public, anon;
grant execute on function public.delete_chat_message(uuid) to authenticated;
