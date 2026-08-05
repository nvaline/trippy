-- Product decision 2026-08-05, the day after F-142 shipped: an experience's
-- **name is not editable**. Only its location and dates are.
--
-- The name is how every member refers to the trip — it is in the chat they
-- have already read, in the invite they accepted, and in the dashboard card
-- they recognise. Letting the creator rename it after people have joined
-- changes a shared reference point underneath everyone else, silently and with
-- no history.
--
-- Consequence, recorded so it is a decision rather than a surprise: a
-- misspelled name is now permanent for the life of the experience. The only
-- correction is to delete and recreate, which is exactly the workaround F-142
-- and F-145 were filed to remove. If that turns out to bite, the answer is
-- probably a rename that is *visible* to the members (a system chat message,
-- the way an itinerary edit rewrites its own announcement) rather than
-- quietly re-adding the parameter.
--
-- The parameter is removed rather than ignored. A function that accepts a name
-- and silently discards it is a trap for the next caller, and the whole reason
-- this is an RPC instead of an UPDATE policy is that the argument list *is*
-- the whitelist. Dropping first because a signature change is not something
-- `create or replace` can do.
--
-- Safe to drop outright: update_experience exists only on dev — it shipped
-- yesterday and production has never had it — so there is no deployed caller
-- to break. The client is updated in the same commit.
drop function if exists public.update_experience(uuid, text, text, date, date);

create function public.update_experience(
  p_experience_id uuid,
  p_location text,
  p_start_date date,
  p_end_date date
)
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  -- '' and NULL both mean "no location"; the column stores NULL so the
  -- location-changed test below does not see them as different.
  v_location text := nullif(btrim(p_location), '');
  v_previous_location text;
begin
  select location into v_previous_location
  from experiences
  where id = p_experience_id and created_by = auth.uid();

  -- NOT FOUND covers both "no such experience" and "not yours", deliberately:
  -- distinguishing them would confirm the existence of an experience the
  -- caller cannot see.
  if not found then
    raise exception 'Only the creator can edit this experience';
  end if;

  if p_start_date is null or p_end_date is null then
    raise exception 'An experience needs a start and an end date';
  end if;

  -- The client validates this too; this is the copy that cannot be bypassed.
  -- end < start would generate an empty day list and an itinerary with
  -- nowhere to put anything.
  if p_end_date < p_start_date then
    raise exception 'The end date cannot be before the start date';
  end if;

  update experiences
  set location = v_location,
      start_date = p_start_date,
      end_date = p_end_date,
      -- Coordinates are a cache of the OLD location string (see
      -- set_experience_coordinates). Keeping them across a location change
      -- would pin the map to the previous place with no way to notice.
      latitude = case when v_location is distinct from v_previous_location then null else latitude end,
      longitude = case when v_location is distinct from v_previous_location then null else longitude end
  where id = p_experience_id;
end;
$$;

-- The location length check (<= 200) is a table constraint and applies to this
-- UPDATE unchanged, so it is deliberately not repeated here.

revoke execute on function public.update_experience(uuid, text, date, date) from public, anon;
grant execute on function public.update_experience(uuid, text, date, date) to authenticated;
