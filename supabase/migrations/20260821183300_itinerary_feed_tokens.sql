-- ============================================================
-- itinerary_feed_tokens: live calendar subscription (webcal)
-- ============================================================
--
-- A calendar app polling a subscribed feed cannot sign in, so the feed URL
-- itself is the credential: a per-user, per-experience 128-bit token that the
-- `itinerary-feed` Edge Function (deployed with JWT verification OFF — the
-- first public function in this project) exchanges for that user's ATTENDED
-- items in that experience, as ICS. The token is therefore a bearer
-- capability exactly like an invite link, and is recorded as such in
-- audit/ACCEPTED.md.
--
-- The boundary is NOT this table — it is the function, which re-checks
-- experience membership on EVERY fetch, so leaving a trip (or being removed)
-- kills the feed even though the row survives. Unknown token and lost
-- membership both answer 404 identically, so the endpoint cannot be used as a
-- membership oracle.
--
-- RLS on, zero policies, all client access revoked (the F-276 pattern): the
-- two definer RPCs below are the only client path, and the function reads it
-- with the service role. A direct select would let any signed-in user scan
-- for tokens; there is no reason for any client to read a token it did not
-- just mint.

create table itinerary_feed_tokens (
  -- No cascade from profiles: the profile is scrubbed on account deletion,
  -- never removed (F-243), so delete_my_account clears this table explicitly
  -- below — the same arrangement as user_blocks.
  user_id uuid not null references profiles (id),
  experience_id uuid not null references experiences (id) on delete cascade,
  token text not null unique default encode(extensions.gen_random_bytes(16), 'hex'),
  created_at timestamptz not null default now(),
  primary key (user_id, experience_id)
);

alter table itinerary_feed_tokens enable row level security;

revoke select, insert, update, delete on table public.itinerary_feed_tokens from anon, authenticated;

-- Get-or-create, so the UI can always show "your feed URL" idempotently:
-- opening the subscribe sheet twice must not rotate the token that a
-- calendar is already polling.
create function public.itinerary_feed_token(p_experience_id uuid)
returns text
language plpgsql
security definer set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_token text;
begin
  if v_user is null then
    raise exception 'Not authenticated';
  end if;
  if not is_experience_member(p_experience_id) then
    raise exception 'Not a member of this experience';
  end if;

  insert into itinerary_feed_tokens (user_id, experience_id)
  values (v_user, p_experience_id)
  on conflict (user_id, experience_id) do nothing;

  select token into v_token
  from itinerary_feed_tokens
  where user_id = v_user and experience_id = p_experience_id;

  return v_token;
end;
$$;

-- Rotation IS revocation: the old URL dies the moment this returns, which is
-- the only remedy for a feed URL that leaked (pasted into the wrong chat,
-- left on a shared machine's calendar).
create function public.rotate_itinerary_feed_token(p_experience_id uuid)
returns text
language plpgsql
security definer set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_token text := encode(extensions.gen_random_bytes(16), 'hex');
begin
  if v_user is null then
    raise exception 'Not authenticated';
  end if;
  if not is_experience_member(p_experience_id) then
    raise exception 'Not a member of this experience';
  end if;

  insert into itinerary_feed_tokens (user_id, experience_id, token)
  values (v_user, p_experience_id, v_token)
  on conflict (user_id, experience_id) do update set token = excluded.token;

  return v_token;
end;
$$;

revoke execute on function public.itinerary_feed_token(uuid) from public, anon;
grant execute on function public.itinerary_feed_token(uuid) to authenticated;
revoke execute on function public.rotate_itinerary_feed_token(uuid) from public, anon;
grant execute on function public.rotate_itinerary_feed_token(uuid) to authenticated;

-- delete_my_account learns to clear feed tokens — the profiles FK above has no
-- cascade to ride (the profile is scrubbed, not deleted), and a dead account's
-- feed must stop serving. Full recreate; the only change is the one
-- itinerary_feed_tokens line in the "purely theirs" block.
create or replace function public.delete_my_account()
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_experience record;
  v_heir uuid;
begin
  if v_user is null then
    raise exception 'Not authenticated';
  end if;

  -- Owned experiences: transfer to the earliest-joined remaining member, or
  -- delete when nobody is left to inherit.
  for v_experience in
    select e.id
    from experiences e
    join experience_members em on em.experience_id = e.id and em.user_id = v_user
    where em.role = 'owner'
  loop
    select em.user_id into v_heir
    from experience_members em
    where em.experience_id = v_experience.id
      and em.user_id <> v_user
    order by em.joined_at asc, em.user_id asc
    limit 1;

    if v_heir is null then
      delete from experiences where id = v_experience.id;
    else
      -- Both: created_by and the owner role are read by different code paths
      -- (isCreator vs is_experience_admin).
      update experience_members
      set role = 'owner'
      where experience_id = v_experience.id and user_id = v_heir;

      update experiences
      set created_by = v_heir
      where id = v_experience.id;
    end if;
  end loop;

  -- Attributions that would render as ghosts.
  update shopping_items set assigned_to = null where assigned_to = v_user;
  delete from itinerary_item_attendees where user_id = v_user;

  -- Purely theirs. experience_member_removals and deleted_comments are NOT
  -- here: both cascade off profiles, the profile survives, and a removal record
  -- naming this account still has to block the invite token it holds.
  delete from experience_member_invites where invitee_id = v_user or invited_by = v_user;
  delete from experience_invites where created_by = v_user;
  delete from notifications where recipient_id = v_user;
  delete from device_push_tokens where user_id = v_user;
  delete from friendships where user_id_1 = v_user or user_id_2 = v_user;
  delete from user_blocks where blocker_id = v_user or blocked_id = v_user;
  delete from itinerary_feed_tokens where user_id = v_user;
  delete from experience_members where user_id = v_user;

  -- The shell. first_name/last_name are NOT NULL, so emptied rather than
  -- nulled; last_name's missing non-blank check is what makes '' legal.
  update profiles
  set display_name = 'Deleted user',
      first_name = 'Deleted',
      last_name = '',
      avatar_url = null,
      venmo_handle = null,
      cashapp_handle = null,
      paypal_handle = null,
      zelle_handle = null
  where id = v_user;

  delete from auth.users where id = v_user;
end;
$$;
