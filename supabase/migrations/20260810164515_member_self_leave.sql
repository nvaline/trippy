-- A member may leave an experience (F-236).
--
-- Membership was a one-way door outward: experience_members has no DELETE
-- policy, and this function checked is_experience_admin() BEFORE it looked at
-- whether the caller was removing themselves — so a plain member removing
-- their own row got "Only admins can remove members". A invites B, B accepts,
-- and B can never withdraw while A keeps naming them in expenses B cannot
-- delete (paid_by), cannot settle (mark_split_paid is payer-only) and cannot
-- escape. That is verbatim the harm the experience_members comment gives as
-- F-187's reason for existing, reached through a legitimate join instead of a
-- forced insert.
--
-- Self-leave was already ANTICIPATED here: the removal-record insert below is
-- guarded by `p_user_id <> auth.uid()`, so a voluntary departure deliberately
-- writes no experience_member_removals row and the invite link keeps working.
-- Leaving is reversible and being removed is not, and that distinction was
-- built before anything could reach it. Only the gate was wrong.

create or replace function public.remove_experience_member(p_experience_id uuid, p_user_id uuid)
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  v_removed uuid;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  -- THE change: removing yourself needs no admin rights; removing anyone else
  -- still does. Note the order — asking "is this me?" first is what makes the
  -- rest of the function reachable for a plain member.
  if p_user_id <> auth.uid() and not is_experience_admin(p_experience_id) then
    raise exception 'Only admins can remove members';
  end if;

  -- A message, not a rule. The owner is already pinned by `role <> 'owner'` in
  -- the DELETE below, but an owner who tried to leave fell through to
  -- "No removable member", which explains nothing and reads like a bug. The
  -- rule itself is unchanged: an experience must not be left ownerless, and
  -- handing ownership to someone else is a feature that does not exist yet
  -- (the `admin` role is still unreachable — F-144).
  if p_user_id = auth.uid() and exists (
    select 1 from experience_members
    where experience_id = p_experience_id
      and user_id = auth.uid()
      and role = 'owner'
  ) then
    raise exception 'The owner cannot leave their own experience';
  end if;

  delete from experience_members
  where experience_id = p_experience_id
    and user_id = p_user_id
    and role <> 'owner'
  returning user_id into v_removed;

  if v_removed is null then
    raise exception 'No removable member';
  end if;

  -- Unchanged, and the reason leaving differs from being removed: only an
  -- involuntary removal is recorded, and only a recorded removal blocks the
  -- shared invite token (F-190).
  if p_user_id <> auth.uid() then
    insert into experience_member_removals (experience_id, user_id, removed_by)
    values (p_experience_id, p_user_id, auth.uid())
    on conflict (experience_id, user_id)
      do update set removed_by = excluded.removed_by, removed_at = now();
  end if;
end;
$$;
