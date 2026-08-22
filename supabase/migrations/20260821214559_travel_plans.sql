-- ============================================================
-- travel plans ("Getting there", design 12a/12b/12c)
-- ============================================================
--
-- Members share how they arrive at and leave a trip — a flight or a drive —
-- so the group can coordinate landings, rides and pickups. One migration
-- carries the WHOLE feature's schema (tables, RPCs, triggers), including the
-- parts whose client ships in later PRs, so production is touched once.
--
-- Modeling decisions worth not re-litigating:
--
--  * `direction` is an explicit column, never inferred from dates: a red-eye
--    landing the morning after the trip starts is still an arrival, and any
--    date-window inference misfiles it.
--  * One plan per member per direction per travel day (the unique below).
--    A connection itinerary means "enter your final leg" — the board is about
--    when you land where the group is, not your routing.
--  * Times are AIRPORT-LOCAL wall clock (`time`, no zone) — the itinerary's
--    floating-time philosophy. Arrivals order correctly (everyone lands near
--    the same place); departure order across origin timezones is approximate,
--    and that is accepted.
--  * `shared = false` is a real privacy state, enforced HERE: the select
--    policy hides unshared plans from everyone but their owner, so "saved
--    privately" is a database fact rather than a client courtesy.
--  * Flight lookup/live status are deliberately absent (owner decision:
--    manual entry only; a status/lookup integration is its own later feature
--    with its own provider choice).

create table travel_plans (
  id uuid primary key default gen_random_uuid(),
  experience_id uuid not null references experiences (id) on delete cascade,
  -- No cascade from profiles: accounts are anonymised, never deleted (F-243);
  -- delete_my_account clears these explicitly below.
  user_id uuid not null references profiles (id),
  kind text not null check (kind in ('flight', 'driving')),
  direction text not null check (direction in ('arrival', 'departure')),
  travel_date date not null,
  -- Flight fields. Free-entry, so ceilings rather than format police: a
  -- validator stricter than the world blocks a real airline's oddity.
  flight_number text,
  airline text,
  origin_code text,
  origin_time time,
  dest_code text,
  dest_time time,
  -- Driving fields.
  arrive_place text,
  seats_offered int,
  shared boolean not null default true,
  created_at timestamptz not null default now(),
  unique (experience_id, user_id, direction, travel_date),
  constraint travel_plans_flight_number_length check (char_length(flight_number) <= 12),
  constraint travel_plans_airline_length check (char_length(airline) <= 40),
  constraint travel_plans_origin_code_length check (char_length(origin_code) <= 8),
  constraint travel_plans_dest_code_length check (char_length(dest_code) <= 8),
  constraint travel_plans_arrive_place_length check (char_length(arrive_place) <= 80),
  -- A flight must be plottable on the board; a drive needs only an arrival
  -- estimate, carried in dest_time.
  constraint travel_plans_flight_fields check (
    kind <> 'flight' or (origin_code is not null and dest_code is not null and origin_time is not null and dest_time is not null)
  ),
  constraint travel_plans_seats_range check (seats_offered is null or (seats_offered between 0 and 8)),
  constraint travel_plans_seats_driving_only check (seats_offered is null or kind = 'driving')
);

create index travel_plans_experience_idx on travel_plans (experience_id);

alter table travel_plans enable row level security;

create policy "members see shared plans, owners see their own"
  on travel_plans for select to authenticated
  using (is_experience_member(experience_id) and (shared or user_id = auth.uid()));

create policy "members add their own plan"
  on travel_plans for insert to authenticated
  with check (user_id = auth.uid() and is_experience_member(experience_id));

create policy "owners edit their own plan"
  on travel_plans for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid() and is_experience_member(experience_id));

create policy "owners delete their own plan"
  on travel_plans for delete to authenticated
  using (user_id = auth.uid());

-- ------------------------------------------------------------
-- Seat claims: riders on a driving plan. Readable by members (the board
-- renders "You're riding with Ben"), writable ONLY through the RPCs below —
-- "not the driver" and "seats remaining" are cross-row rules no policy can
-- express, and a direct insert would skip the driver's notification.
-- ------------------------------------------------------------

create table travel_seat_claims (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references travel_plans (id) on delete cascade,
  user_id uuid not null references profiles (id),
  created_at timestamptz not null default now(),
  unique (plan_id, user_id)
);

create index travel_seat_claims_user_idx on travel_seat_claims (user_id);

alter table travel_seat_claims enable row level security;

create policy "members see claims on plans they can see"
  on travel_seat_claims for select to authenticated
  -- The subquery runs under travel_plans' own RLS (the F-193 rule), which is
  -- correct here: claims only exist on shared driving plans, and a plan you
  -- cannot see should not leak its riders.
  using (exists (select 1 from travel_plans p where p.id = plan_id));

revoke insert, update, delete on table public.travel_seat_claims from anon, authenticated;

-- ------------------------------------------------------------
-- Nudges: "share your travel plans", at most once per member per travel day
-- (anyone's nudge counts — the point is the recipient hears it once, not
-- that everyone gets a turn). Readable by members so the board can disable
-- the button; writable only through the RPC, which is what notifies.
-- ------------------------------------------------------------

create table travel_nudges (
  id uuid primary key default gen_random_uuid(),
  experience_id uuid not null references experiences (id) on delete cascade,
  recipient_id uuid not null references profiles (id),
  nudged_by uuid not null references profiles (id),
  travel_date date not null,
  created_at timestamptz not null default now(),
  unique (experience_id, recipient_id, travel_date)
);

alter table travel_nudges enable row level security;

create policy "members see who has been nudged"
  on travel_nudges for select to authenticated
  using (is_experience_member(experience_id));

revoke insert, update, delete on table public.travel_nudges from anon, authenticated;

-- ------------------------------------------------------------
-- Chat linkage: the flight card. Same shape as itinerary_item_id — no FK, no
-- insert-policy constraint; the client resolves the plan through RLS at
-- render, so a deleted OR unshared plan resolves to nothing and the card says
-- so, with no deleted-marker columns needed (unlike the itinerary's, whose
-- modal must say who deleted what — this card has no modal).
-- ------------------------------------------------------------

alter table chat_messages
  add column travel_plan_id uuid;

-- The system line, written server-side so sharing cannot skip it: on sharing
-- a plan (insert-shared, or a later unshare→share flip) chat records the
-- itinerary hookup. F-145's discipline: an edit to the date REWRITES the
-- line in place rather than posting a second one.
create function public.notify_chat_of_travel_plan()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  v_name text;
  v_body text;
begin
  select display_name into v_name from profiles where id = new.user_id;
  v_body := v_name || case when new.kind = 'flight' then '''s flight' else '''s drive' end ||
    ' was added to the itinerary · ' || to_char(new.travel_date, 'FMDy, FMMon FMDD');

  if tg_op = 'INSERT' then
    if new.shared then
      insert into public.chat_messages (experience_id, author_id, body, travel_plan_id)
      values (new.experience_id, null, v_body, new.id);
    end if;
  else
    if new.shared and not old.shared then
      insert into public.chat_messages (experience_id, author_id, body, travel_plan_id)
      values (new.experience_id, null, v_body, new.id);
    elsif new.shared and new.travel_date is distinct from old.travel_date then
      update public.chat_messages
      set body = v_body
      where travel_plan_id = new.id and author_id is null and deleted_at is null;
    end if;
  end if;
  return new;
end;
$$;

revoke execute on function public.notify_chat_of_travel_plan() from public, anon, authenticated;

create trigger on_travel_plan_shared_chat_message
  after insert or update on public.travel_plans
  for each row execute procedure public.notify_chat_of_travel_plan();

-- ------------------------------------------------------------
-- claim_travel_seat / release_travel_seat: the rider mutations.
-- ------------------------------------------------------------

create function public.claim_travel_seat(p_plan_id uuid)
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_plan travel_plans%rowtype;
  v_claimed int;
  v_rider_name text;
  v_experience_name text;
begin
  if v_user is null then
    raise exception 'Not authenticated';
  end if;

  select * into v_plan from travel_plans where id = p_plan_id;
  if v_plan.id is null or not is_experience_member(v_plan.experience_id) then
    raise exception 'No such travel plan';
  end if;
  if v_plan.user_id = v_user then
    raise exception 'You are the driver';
  end if;
  if v_plan.kind <> 'driving' or not v_plan.shared or coalesce(v_plan.seats_offered, 0) = 0 then
    raise exception 'No seats offered on this plan';
  end if;

  -- Counted inside the definer so two riders racing both see honest numbers;
  -- the unique constraint is the final arbiter for the same rider twice.
  select count(*) into v_claimed from travel_seat_claims where plan_id = p_plan_id;
  if v_claimed >= v_plan.seats_offered then
    raise exception 'No seats left';
  end if;

  insert into travel_seat_claims (plan_id, user_id)
  values (p_plan_id, v_user)
  on conflict (plan_id, user_id) do nothing;

  select display_name into v_rider_name from profiles where id = v_user;
  select name into v_experience_name from experiences where id = v_plan.experience_id;

  insert into notifications (experience_id, recipient_id, actor_id, body)
  values (
    v_plan.experience_id,
    v_plan.user_id,
    v_user,
    v_rider_name || ' grabbed a seat with you for ' || v_experience_name
  );
end;
$$;

create function public.release_travel_seat(p_plan_id uuid)
returns void
language plpgsql
security definer set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;
  delete from travel_seat_claims where plan_id = p_plan_id and user_id = auth.uid();
end;
$$;

revoke execute on function public.claim_travel_seat(uuid) from public, anon;
grant execute on function public.claim_travel_seat(uuid) to authenticated;
revoke execute on function public.release_travel_seat(uuid) from public, anon;
grant execute on function public.release_travel_seat(uuid) to authenticated;

-- ------------------------------------------------------------
-- nudge_travel_plans: the once-per-day reminder. The unique constraint is
-- the dedupe; a second nudge the same day reports 'already nudged' so the
-- client can settle its button state rather than guess.
-- ------------------------------------------------------------

create function public.nudge_travel_plans(p_experience_id uuid, p_recipient_id uuid, p_travel_date date)
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_actor_name text;
  v_experience_name text;
begin
  if v_user is null then
    raise exception 'Not authenticated';
  end if;
  if not is_experience_member(p_experience_id) then
    raise exception 'Not a member of this experience';
  end if;
  if not exists (
    select 1 from experience_members
    where experience_id = p_experience_id and user_id = p_recipient_id
  ) then
    raise exception 'Not a member of this experience';
  end if;
  if p_recipient_id = v_user then
    raise exception 'You cannot nudge yourself';
  end if;

  begin
    insert into travel_nudges (experience_id, recipient_id, nudged_by, travel_date)
    values (p_experience_id, p_recipient_id, v_user, p_travel_date);
  exception when unique_violation then
    raise exception 'Already nudged today';
  end;

  select display_name into v_actor_name from profiles where id = v_user;
  select name into v_experience_name from experiences where id = p_experience_id;

  insert into notifications (experience_id, recipient_id, actor_id, body)
  values (
    p_experience_id,
    p_recipient_id,
    v_user,
    v_actor_name || ' asked you to share your travel plans for ' || v_experience_name
  );
end;
$$;

revoke execute on function public.nudge_travel_plans(uuid, uuid, date) from public, anon;
grant execute on function public.nudge_travel_plans(uuid, uuid, date) to authenticated;

-- ------------------------------------------------------------
-- delete_my_account learns the three new tables. Full recreate; the only
-- change is the travel block in the "purely theirs" section.
-- ------------------------------------------------------------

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
  delete from travel_plans where user_id = v_user;
  delete from travel_seat_claims where user_id = v_user;
  delete from travel_nudges where recipient_id = v_user or nudged_by = v_user;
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
