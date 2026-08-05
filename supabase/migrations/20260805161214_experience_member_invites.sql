-- Directed in-app invites to an experience (F-150): a member invites an
-- accepted friend by name; the friend accepts through a definer RPC or
-- declines by deleting the row. This is the acceptance step the
-- experience_members comment demanded when F-187 dropped the arbitrary
-- member-insert policy: adding someone to a shared space is a request the
-- invitee answers, never a direct write into the roster.
--
-- Distinct from experience_invites (anonymous link tokens): this row names
-- its invitee, so it carries no token and no expiry — it cannot leak to a
-- stranger, and either side can delete it at any time. No status column:
-- declining and revoking are row deletion (the friendships precedent), so a
-- fresh invite is always possible with no stale row in the way.

create table public.experience_member_invites (
  id uuid primary key default gen_random_uuid(),
  experience_id uuid not null references public.experiences (id) on delete cascade,
  invitee_id uuid not null references public.profiles (id),
  invited_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now(),
  unique (experience_id, invitee_id)
);

alter table public.experience_member_invites enable row level security;

-- Split per operation with every column pinned, the experience_invites shape.
-- The friendship clause makes "friends only" a server guarantee, not a UI
-- courtesy: the pair lookup uses least/greatest against the canonical
-- ordering the friendships table enforces, so no OR-of-both-orders is
-- needed. Every subquery column is table-qualified — an unqualified name in
-- a policy subquery silently resolving to the wrong table is a bug this
-- schema has shipped before.
create policy "members can invite their friends"
  on experience_member_invites for insert to authenticated
  with check (
    is_experience_member(experience_id)
    and invited_by = auth.uid()
    and invitee_id <> auth.uid()
    and exists (
      select 1 from friendships f
      where f.status = 'accepted'
        and f.user_id_1 = least(auth.uid(), experience_member_invites.invitee_id)
        and f.user_id_2 = greatest(auth.uid(), experience_member_invites.invitee_id)
    )
    and not exists (
      select 1 from experience_members m
      where m.experience_id = experience_member_invites.experience_id
        and m.user_id = experience_member_invites.invitee_id
    )
  );

create policy "invitee can view their invites"
  on experience_member_invites for select to authenticated
  using (invitee_id = auth.uid());

create policy "members can view member invites"
  on experience_member_invites for select to authenticated
  using (is_experience_member(experience_id));

-- Decline (invitee) and revoke (any member) are the same operation on the
-- same row; acceptance is NOT — it goes through the RPC below, because an
-- insert into experience_members is exactly what F-187 closed off.
-- No UPDATE policy, deliberately: nothing updates an invite.
create policy "invitee can decline and members can revoke"
  on experience_member_invites for delete to authenticated
  using (invitee_id = auth.uid() or is_experience_member(experience_id));

-- The unique constraint's index covers experience_id lookups; invitee_id
-- gets its own for the dashboard's "my invitations" query. invited_by stays
-- unindexed with the other no-action profile FKs (see the F-162 note).
create index experience_member_invites_invitee_idx
  on public.experience_member_invites (invitee_id);

-- Accepts an invite addressed to the caller: membership insert + invite
-- delete, atomically. SECURITY DEFINER because experience_members has no
-- INSERT policy at all (F-187) — the trigger, join_experience_by_token and
-- this function are the only three paths into the roster, all definer, all
-- pinning who joins as what. delete ... returning doubles as the
-- authorization check: zero rows means no invite addressed to this caller.
create function public.accept_experience_invite(p_invite_id uuid)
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

  insert into experience_members (experience_id, user_id, role)
  values (v_experience_id, auth.uid(), 'member')
  on conflict (experience_id, user_id) do nothing;

  return v_experience_id;
end;
$$;

revoke execute on function public.accept_experience_invite(uuid) from public, anon;
grant execute on function public.accept_experience_invite(uuid) to authenticated;

-- The invitee's dashboard card needs the experience's name and the
-- inviter's display name, but experiences are member-readable only and the
-- invitee is by definition not yet a member. SECURITY DEFINER to cross that
-- boundary for exactly one purpose, returning exactly the fields the card
-- renders — never the experience row itself. Scoped to the caller by
-- construction (where invitee_id = auth.uid()), so it exposes nothing a
-- broadened experiences policy would.
create function public.list_my_experience_invites()
returns table (
  invite_id uuid,
  experience_id uuid,
  experience_name text,
  invited_by_name text,
  created_at timestamptz
)
language sql
security definer set search_path = public
as $$
  select i.id, i.experience_id, e.name, p.display_name, i.created_at
  from experience_member_invites i
  join experiences e on e.id = i.experience_id
  join profiles p on p.id = i.invited_by
  where i.invitee_id = auth.uid()
  order by i.created_at desc;
$$;

revoke execute on function public.list_my_experience_invites() from public, anon;
grant execute on function public.list_my_experience_invites() to authenticated;
