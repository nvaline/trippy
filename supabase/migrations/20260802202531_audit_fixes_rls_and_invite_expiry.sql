-- Audit findings H1, M1, M8, M9, L4 (policy hardening) and H3 (invite expiry).
--
-- These were handed over as SQL to paste into the dashboard earlier and did not
-- fully land — the drift check that introduced migrations found accept_friend_request
-- missing and all three dropped policies still present. Every statement below is
-- written to be safe whether or not a given piece already applied, since the
-- partial state can't be reconstructed after the fact.

-- ---------------------------------------------------------------
-- L4: pin search_path on the two functions every experience-scoped
-- policy routes through (Supabase's linter flags function_search_path_mutable).
-- ---------------------------------------------------------------
alter function public.is_experience_member(uuid) set search_path = public;
alter function public.is_experience_admin(uuid) set search_path = public;

-- ---------------------------------------------------------------
-- H1: itinerary_item_attendees UPDATE pinned only `status`.
-- USING is checked against the old row and WITH CHECK against the new one, so a
-- user holding one pending invite could rewrite its user_id / itinerary_item_id
-- and mark any user as an accepted attendee of any item — including in an
-- experience they aren't a member of.
-- ---------------------------------------------------------------
drop policy if exists "invitee can accept their own pending invite" on itinerary_item_attendees;

create policy "invitee can accept their own pending invite" on itinerary_item_attendees for update to authenticated
  using (user_id = auth.uid() and status = 'pending')
  with check (
    user_id = auth.uid()
    and status = 'accepted'
    and invited_by <> auth.uid()
    and exists (
      select 1 from itinerary_items
      where itinerary_items.id = itinerary_item_attendees.itinerary_item_id
        and is_experience_member(itinerary_items.experience_id)
    )
  );

-- ---------------------------------------------------------------
-- M1: same shape on friendships, but pinning columns isn't enough there — the
-- recipient could still swap in a third party and fabricate a request that was
-- never sent. A policy can't express "change status and nothing else", so
-- accepting moves to a definer function that writes named columns by id.
-- ---------------------------------------------------------------
drop policy if exists "recipient can accept a pending request" on friendships;

create or replace function public.accept_friend_request(p_friendship_id uuid)
returns void
language plpgsql
security definer set search_path = public
as $$
begin
  update friendships
  set status = 'accepted', responded_at = now()
  where id = p_friendship_id
    and status = 'pending'
    and requested_by <> auth.uid()
    and (user_id_1 = auth.uid() or user_id_2 = auth.uid());

  if not found then
    raise exception 'No pending friend request to accept';
  end if;
end;
$$;

revoke execute on function public.accept_friend_request(uuid) from public;
grant execute on function public.accept_friend_request(uuid) to authenticated;

-- ---------------------------------------------------------------
-- M9 / M8: two policies unused by any client and dangerous by default. Neither
-- had a WITH CHECK, so Postgres reused the USING expression, which pinned no
-- columns: an admin could reassign experiences.created_by (what the delete
-- policy keys off), and anyone who owed money could zero their own
-- expense_splits.share_amount or mark it paid.
--
-- No INSERT policy is added for expense_splits. Write policies for an unbuilt
-- feature are attack surface with no user behind them; it belongs in the same
-- change as the expenses UI, where it can be checked against real callers.
-- ---------------------------------------------------------------
drop policy if exists "owners/admins can update experiences" on experiences;
drop policy if exists "members involved can update split payment status" on expense_splits;

-- ---------------------------------------------------------------
-- H3: invite links never expired and could not be revoked. expires_at was
-- nullable and nothing ever wrote it, so any link that ever leaked stayed valid
-- forever with no way to stop it.
--
-- Backfill must precede SET NOT NULL. Existing links get 7 days rather than
-- immediate expiry so nobody mid-join is cut off.
-- ---------------------------------------------------------------
update experience_invites
set expires_at = now() + interval '7 days'
where expires_at is null;

alter table experience_invites
  alter column expires_at set default (now() + interval '7 days');

alter table experience_invites
  alter column expires_at set not null;

-- Stop treating a null expiry as "valid forever" when a token is consumed.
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

  insert into experience_members (experience_id, user_id, role)
  values (v_experience_id, auth.uid(), 'member')
  on conflict (experience_id, user_id) do nothing;

  return v_experience_id;
end;
$$;

revoke execute on function public.join_experience_by_token(text) from public;
grant execute on function public.join_experience_by_token(text) to authenticated;
