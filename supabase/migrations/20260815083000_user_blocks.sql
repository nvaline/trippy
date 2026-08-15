-- User blocking (store roadmap AS-10; Apple guideline 1.2's unconditional gate).
--
-- This ends the deferral written into 20260811192458_content_reports.sql —
-- "blocking is required only for PUBLIC user-generated content, which trippy
-- is not, so it is deliberately not built here." Apple makes no such
-- distinction: an App Store listing requires "the ability to block abusive
-- users from the service" for any UGC app, private groups included. Building
-- it also pre-closes the Play roadmap's public-UGC tripwire, and the web app
-- gets a real feature either way: a member's recourse against one bad actor
-- is no longer limited to leaving the trip.
--
-- DIRECTED, unlike friendships' normalized pair, on purpose: "A blocks B" and
-- "B blocks A" are different facts that can each exist alone, so there is no
-- canonical ordering to normalize and no trigger to maintain one. The
-- composite primary key gives one row per direction.
--
-- Two deliberate tradeoffs, recorded here because the schema is where the
-- next person will look for them:
--
--   NOT mutual. The blocked party's view is unchanged, and nothing tells
--   them. Apple does not require mutual invisibility, and hiding a blocked
--   member's expense splits would corrupt what every other member owes —
--   money stays visible by design, and the id-based split resolution the
--   expenses store uses (F-293) is what makes that safe.
--
--   NOT enforced by RLS on content tables. Filtering happens in the client's
--   stores, fed by this table. The blocker's goal is not-seeing, the content
--   is already private-group scoped, and rewriting ten SELECT policies (each
--   needing a definer helper per F-193's subquery lesson, each re-probed)
--   buys cryptographic non-delivery the threat model does not ask for. If
--   trippy ever grows public UGC, revisit — that same day flips Play's
--   blocking clause anyway.

create table user_blocks (
  -- Defaulted AND pinned by the insert policy, the content_reports shape:
  -- the default alone would let a caller block on someone else's behalf.
  blocker_id uuid not null default auth.uid() references profiles (id) on delete cascade,
  blocked_id uuid not null references profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  constraint user_blocks_no_self_block check (blocker_id <> blocked_id)
);

-- Account deletion queries blocked_id (below); the composite PK indexes only
-- the leading column — friendships_user2_idx's lesson, applied on day one
-- instead of after the scan shows up.
create index user_blocks_blocked_idx on user_blocks (blocked_id);

alter table user_blocks enable row level security;

-- The blocker manages their own list; the blocked party gets NOTHING — no
-- select, so a block is silent by construction, not by the client declining
-- to mention it.
create policy "users can view their own blocks"
  on user_blocks for select to authenticated
  using (blocker_id = auth.uid());

-- blocked_id <> auth.uid() is the constraint's belt worn with the policy's
-- braces: the named constraint answers a direct insert with its own name,
-- the policy answers it with 42501 — both spellings deliberate.
create policy "users can block someone"
  on user_blocks for insert to authenticated
  with check (blocker_id = auth.uid() and blocked_id <> auth.uid());

create policy "users can unblock someone"
  on user_blocks for delete to authenticated
  using (blocker_id = auth.uid());

-- No UPDATE policy, and the privilege revoked to match (F-276's double
-- spelling, applied to the one verb this table never uses): a block is
-- created or removed, never edited, and a restore re-granting ALL must be
-- visibly wrong against this file.
revoke update on table public.user_blocks from anon, authenticated;

-- ------------------------------------------------------------------
-- delete_my_account learns about blocks: rows in either direction are
-- "purely theirs" — the profile shell survives (F-243's anonymise design),
-- so the on delete cascade above never fires for a deleted ACCOUNT, and
-- without this line a deleted user's blocks would linger as orphan noise
-- while rows blocking them would keep hiding a scrubbed shell's content.
-- Wholesale replace with one added line; grants restated below because
-- F-057's lesson is cheap to keep and expensive to relearn.
-- ------------------------------------------------------------------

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
  delete from friendships where user_id_1 = v_user or user_id_2 = v_user;
  delete from user_blocks where blocker_id = v_user or blocked_id = v_user;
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
      paypal_handle = null
  where id = v_user;

  delete from auth.users where id = v_user;
end;
$$;

revoke execute on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

-- ------------------------------------------------------------------
-- list_my_experience_invites now also returns WHO invited, as an id.
-- The card only ever needed the name — but blocking needs the id: an invite
-- from a blocked user is a new interaction, and the dashboard cannot filter
-- on a display name. DROP then CREATE because the return table changes,
-- which create-or-replace refuses. Scope is unchanged: still definer, still
-- pinned to the caller, still exactly the fields the card (and now the
-- filter) consume.
-- ------------------------------------------------------------------

drop function public.list_my_experience_invites();

create function public.list_my_experience_invites()
returns table (
  invite_id uuid,
  experience_id uuid,
  experience_name text,
  invited_by uuid,
  invited_by_name text,
  created_at timestamptz
)
language sql
security definer set search_path = public
as $$
  select i.id, i.experience_id, e.name, i.invited_by, p.display_name, i.created_at
  from experience_member_invites i
  join experiences e on e.id = i.experience_id
  join profiles p on p.id = i.invited_by
  where i.invitee_id = auth.uid()
  order by i.created_at desc;
$$;

revoke execute on function public.list_my_experience_invites() from public, anon;
grant execute on function public.list_my_experience_invites() to authenticated;
