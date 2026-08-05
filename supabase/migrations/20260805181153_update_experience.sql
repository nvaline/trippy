-- F-142: an experience could never be edited — MVP item 1's "CRUD" had no U.
-- No UPDATE path existed at all, so a typo'd name was permanent and a
-- rescheduled trip bricked the itinerary day grid (which is generated from
-- start_date..end_date), with the only correction being to delete the
-- experience and lose every photo, expense and message in it.
--
-- Built the way the `experiences` comment already prescribed: a security
-- definer RPC that whitelists the editable columns, exactly as
-- set_experience_coordinates does. Still NO row-level update policy, and this
-- is the reason — a row-level policy grants the whole row, so an admin-gated
-- one would have let an admin reassign created_by, which is what the delete
-- policy keys off. Whitelisting in a function is what makes "edit the trip"
-- express less authority than "own the trip".
--
-- Creator-only, matching the delete policy rather than the broader admin
-- gate: `admin` is currently an unreachable role (F-144) so an admin-gated
-- check would be untestable, and widening later is a one-line change to this
-- function while narrowing later would be taking something away.
create function public.update_experience(
  p_experience_id uuid,
  p_name text,
  p_location text,
  p_start_date date,
  p_end_date date
)
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  v_name text := btrim(p_name);
  -- '' and NULL both mean "no location"; the column stores NULL so the
  -- location-changed test below doesn't see '' and NULL as different.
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

  if v_name is null or v_name = '' then
    raise exception 'An experience needs a name';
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
  set name = v_name,
      location = v_location,
      start_date = p_start_date,
      end_date = p_end_date,
      -- Coordinates are a cache of the OLD location string (see
      -- set_experience_coordinates). Keeping them across a location change
      -- would pin the map to the previous place with no way to notice;
      -- clearing them makes the next map view re-geocode.
      latitude = case when v_location is distinct from v_previous_location then null else latitude end,
      longitude = case when v_location is distinct from v_previous_location then null else longitude end
  where id = p_experience_id;
end;
$$;

-- The length checks (name <= 120, location <= 200) are table constraints and
-- apply to this UPDATE unchanged, so they are deliberately not repeated here.

revoke execute on function public.update_experience(uuid, text, text, date, date) from public, anon;
grant execute on function public.update_experience(uuid, text, text, date, date) to authenticated;
