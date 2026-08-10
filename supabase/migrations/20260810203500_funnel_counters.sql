-- Counting the invite funnel, without becoming a thing that tracks people
-- (F-247).
--
-- The loop has been rebuilt three times now — the interim copy fix and the
-- unfurl card on 2026-08-09, the pre-signup preview on 2026-08-10 — and nothing
-- could say whether any of it worked.
--
-- WHAT THIS DELIBERATELY DOES NOT COLLECT, which is the whole design: no user
-- id, no session id, no IP, no user agent, no experience id, and not even a row
-- per event. A daily tally per event name, and nothing else. There is nothing
-- to correlate because there is nothing to correlate WITH. This is not
-- anonymised data; it is data that was never personal.
--
-- privacy.component.html is corrected in the same commit. It promised "we run
-- no analytics", and counting is arguably analytics however aggregate — leaving
-- that sentence standing while shipping this would have made the policy false,
-- which is the same defect account deletion introduced there this morning.

create table public.funnel_counters (
  day date not null default current_date,
  event text not null,
  count int not null default 0,
  primary key (day, event),
  -- A CLOSED vocabulary, because the real failure mode of a metrics system is a
  -- typo creating a counter nobody reads — which looks exactly like "the thing
  -- never happened". Adding an event means adding it here, on purpose.
  constraint funnel_counters_event_known check (
    event in (
      'invite_preview_valid',
      'invite_preview_expired',
      'invite_preview_invalid',
      'invite_join'
    )
  ),
  constraint funnel_counters_count_sane check (count >= 0)
);

-- RLS on, ZERO policies — the deleted_comments / storage_sweep_runs pattern.
-- PostgREST serves this to nobody; it is read through the database (npm run
-- funnel) or the dashboard. Nothing in the app ever reads it, so nothing in the
-- app can leak it.
alter table public.funnel_counters enable row level security;

-- Called only from the definer functions below, never from a client.
--
-- That is what makes the counts unspammable: inflating one requires the ability
-- to call the real RPC, which is already the thing being counted. Revoked from
-- every client role rather than merely undocumented — F-057 was eight definer
-- functions reachable by anon because nobody had said otherwise.
create function public.bump_funnel_counter(p_event text)
returns void
language sql
security definer set search_path = public
as $$
  insert into funnel_counters (day, event, count)
  values (current_date, p_event, 1)
  on conflict (day, event) do update set count = funnel_counters.count + 1;
$$;

revoke execute on function public.bump_funnel_counter(text) from public, anon, authenticated;

-- preview_experience_invite: loses `stable` so it can write.
--
-- A STABLE function cannot INSERT, so the marker had to go for it to count at
-- all. It is called once per page load, so the planner implications are nil.
--
-- Each branch counts separately, and that is the point: a live link, a dead
-- link and a link that was never real tell three very different stories, and a
-- single "preview" counter would have hidden the one worth acting on.
create or replace function public.preview_experience_invite(p_token text)
returns table (status text, experience_name text, inviter_name text, member_count int)
language plpgsql
security definer set search_path = public
as $$
declare
  v_invite experience_invites%rowtype;
begin
  select * into v_invite from experience_invites where token = p_token;

  if not found then
    perform bump_funnel_counter('invite_preview_invalid');
    return query select 'invalid'::text, null::text, null::text, null::int;
    return;
  end if;

  if v_invite.expires_at <= now() then
    perform bump_funnel_counter('invite_preview_expired');
    return query select 'expired'::text, null::text, null::text, null::int;
    return;
  end if;

  perform bump_funnel_counter('invite_preview_valid');

  return query
  select
    'valid'::text,
    e.name,
    p.display_name,
    (select count(*)::int from experience_members em where em.experience_id = e.id)
  from experiences e
  join profiles p on p.id = v_invite.created_by
  where e.id = v_invite.experience_id;
end;
$$;

revoke execute on function public.preview_experience_invite(text) from public;
grant execute on function public.preview_experience_invite(text) to anon, authenticated;

-- join_experience_by_token: the other end of the funnel. Already volatile, so
-- this only adds the count — placed after every refusal path, so a blocked
-- rejoin (F-190) is not counted as a join.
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

  -- F-190: a removed member holds the same still-valid token as everyone
  -- else. The removal record is what makes "remove" mean removed without
  -- revoking the link for the rest of the group. The message is distinct
  -- from 'Invalid or expired invite' because the distinction is server
  -- truth, even though the client currently collapses both into one
  -- generic error.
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

  -- The far end of the funnel (F-247). After every refusal path above, so a
  -- blocked rejoin (F-190) is never counted as a join.
  perform bump_funnel_counter('invite_join');

  return v_experience_id;
end;
$$;
