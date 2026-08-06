-- F-190: removal from an experience was undone by the invite link the removed
-- member already held. join_experience_by_token gated on token validity alone —
-- no record that anyone was ever removed, and no check against one — so a
-- removed member re-inserted themselves by revisiting the URL, for as long as
-- the token lived. Revoking the link worked but revoked it for everyone, so the
-- owner's choice was "keep them out" or "keep the share link working", not both.
--
-- The fix records removals and makes the token path check the record:
--
--   1. experience_member_removals — written when an admin removes a member.
--      RLS on, zero policies (the deleted_comments pattern): definer-only.
--   2. remove_experience_member() — the definer RPC that is now the ONLY way
--      to remove a member; the raw DELETE policy is dropped (nothing in the
--      client used it). Same move F-187 made for INSERT: a roster write with
--      a side condition is not expressible as a row policy.
--   3. join_experience_by_token() refuses a caller with a removal record. The
--      share link keeps working for everyone else.
--   4. accept_experience_invite() clears the record — a directed, member-
--      vouched invite is the deliberate re-admit path. This means any member
--      (not only an admin) can re-admit a removed friend; the ban targets the
--      self-service token path, not a member vouching with their name on it.
--
-- Removals that happened before this migration left no record and are not
-- retroactively blocked.

create table public.experience_member_removals (
  experience_id uuid not null references public.experiences (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  removed_by uuid not null references public.profiles (id) on delete cascade,
  removed_at timestamptz not null default now(),
  primary key (experience_id, user_id)
);

alter table public.experience_member_removals enable row level security;

create index experience_member_removals_user_idx
  on public.experience_member_removals (user_id);
create index experience_member_removals_removed_by_idx
  on public.experience_member_removals (removed_by);

-- The only client-writable operation experience_members had. Dropping it makes
-- the roster definer-only in BOTH directions: in via the trigger /
-- join_experience_by_token / accept_experience_invite, out via
-- remove_experience_member below.
drop policy "admins can remove non-owners" on public.experience_members;

-- Admin removes a member, and the removal is remembered. Owner rows are not
-- removable (same guard the dropped policy had). An admin deleting their own
-- row is leaving, not banning, so no record is written for it.
create function public.remove_experience_member(p_experience_id uuid, p_user_id uuid)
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

  if not is_experience_admin(p_experience_id) then
    raise exception 'Only admins can remove members';
  end if;

  delete from experience_members
  where experience_id = p_experience_id
    and user_id = p_user_id
    and role <> 'owner'
  returning user_id into v_removed;

  if v_removed is null then
    raise exception 'No removable member';
  end if;

  if p_user_id <> auth.uid() then
    insert into experience_member_removals (experience_id, user_id, removed_by)
    values (p_experience_id, p_user_id, auth.uid())
    on conflict (experience_id, user_id)
      do update set removed_by = excluded.removed_by, removed_at = now();
  end if;
end;
$$;

revoke execute on function public.remove_experience_member(uuid, uuid) from public, anon;
grant execute on function public.remove_experience_member(uuid, uuid) to authenticated;

-- Same body as before, plus the removal check. The error message is distinct
-- from 'Invalid or expired invite' on purpose — the client currently shows one
-- generic message for any join failure, but the distinction is server truth
-- and should not be erased where it is known.
create or replace function public.join_experience_by_token(p_token text)
returns uuid
language plpgsql
security definer set search_path = public
as $$
declare
  v_experience_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  select experience_id into v_experience_id
  from experience_invites
  where token = p_token
    and expires_at > now();

  if v_experience_id is null then
    raise exception 'Invalid or expired invite';
  end if;

  if exists (
    select 1 from experience_member_removals r
    where r.experience_id = v_experience_id
      and r.user_id = auth.uid()
  ) then
    raise exception 'Removed from this experience';
  end if;

  insert into experience_members (experience_id, user_id, role)
  values (v_experience_id, auth.uid(), 'member')
  on conflict (experience_id, user_id) do nothing;

  return v_experience_id;
end;
$$;

-- Same body as before, plus clearing any removal record: accepting a directed
-- invite is the deliberate re-admit path, and once re-admitted the member is
-- a member — the old record must not block a future token join after a second
-- removal cycle writes (or doesn't write) its own.
create or replace function public.accept_experience_invite(p_invite_id uuid)
returns uuid
language plpgsql
security definer set search_path = public
as $$
declare
  v_experience_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  delete from experience_member_invites
  where id = p_invite_id
    and invitee_id = auth.uid()
  returning experience_id into v_experience_id;

  if v_experience_id is null then
    raise exception 'No invite to accept';
  end if;

  delete from experience_member_removals
  where experience_id = v_experience_id
    and user_id = auth.uid();

  insert into experience_members (experience_id, user_id, role)
  values (v_experience_id, auth.uid(), 'member')
  on conflict (experience_id, user_id) do nothing;

  return v_experience_id;
end;
$$;
