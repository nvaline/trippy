-- Account deletion (F-243).
--
-- There was no in-app way to close an account, and the privacy policy answered
-- the obligation with "email us, we'll do it within 30 days". That is workable
-- for a website and a hard release blocker for both app stores.
--
-- THE BLOCKER WAS THE FOREIGN KEY GRAPH, and this schema said so out loud on
-- 2026-08-03: the profile FKs are "restrictive by default", which turns account
-- deletion "from blocked-by-rows-the-user-could-clear into
-- blocked-by-rows-nobody-can-touch". Only deleted_comments was ever fixed;
-- roughly 26 other references to profiles(id) carry no `on delete` clause at
-- all, so deleting a user failed on the first referencing row.
--
-- The design is ANONYMISE, not cascade. Cascading would delete an expense the
-- departing user paid and silently rewrite what every other member owes, with
-- nothing left to say why the numbers moved. So the auth user is destroyed and
-- the profile row SURVIVES as a scrubbed shell that every expense, photo,
-- message and split keeps pointing at.

-- 1. The one constraint that has to go, and the reason the other 26 need no
--    change whatsoever: a profile may now outlive its auth user.
--
--    The alternative was repointing every reference at a sentinel "Deleted
--    user" profile — which would itself need a fake auth.users row to satisfy
--    this very constraint. Scrubbing in place needs none.
alter table public.profiles drop constraint profiles_id_fkey;

-- 2. Deleting yourself. No arguments and auth.uid() throughout, so it cannot
--    be aimed at anyone else.
create function public.delete_my_account()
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

  -- 2a. Experiences they own. Two outcomes, and the difference is whether
  --     anyone is left to inherit.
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
      -- Nobody left. The experience goes, and cascades take its media,
      -- expenses and messages with it.
      --
      -- NOTE: storage objects are NOT reachable from SQL. The client empties
      -- the folder before calling this (ExperienceService.deleteExperience,
      -- which lists the folder rather than trusting the media table). A caller
      -- that skips that step leaves orphaned files with no sweeper.
      delete from experiences where id = v_experience.id;
    else
      -- Both, deliberately: `created_by` and the `owner` role are read by
      -- different code paths (isCreator in the client, is_experience_admin in
      -- the database), and moving only one leaves an experience whose owner
      -- disagrees with itself.
      update experience_members
      set role = 'owner'
      where experience_id = v_experience.id and user_id = v_heir;

      update experiences
      set created_by = v_heir
      where id = v_experience.id;
    end if;
  end loop;

  -- 2b. Attributions that would otherwise render as ghosts: an item assigned
  --     to someone who no longer exists should return to unassigned, and a
  --     departed person is not attending anything.
  update shopping_items set assigned_to = null where assigned_to = v_user;
  delete from itinerary_item_attendees where user_id = v_user;

  -- 2c. Rows that are purely theirs and mean nothing without them.
  --
  --     experience_member_removals and deleted_comments are deliberately NOT
  --     here: both already cascade off profiles, and the profile survives, so
  --     they stay. That is right for removals — a record naming this account
  --     still has to block the old invite token it holds.
  delete from experience_member_invites where invitee_id = v_user or invited_by = v_user;
  delete from experience_invites where created_by = v_user;
  delete from notifications where recipient_id = v_user;
  delete from friendships where user_id_1 = v_user or user_id_2 = v_user;
  delete from experience_members where user_id = v_user;

  -- 2d. The shell. Everything that identifies a person goes; the row and its
  --     id stay so the group's records keep resolving.
  --
  --     first_name/last_name are NOT NULL, so they are emptied rather than
  --     nulled — last_name has a length bound and deliberately no non-blank
  --     check, which is what makes '' legal here.
  update profiles
  set display_name = 'Deleted user',
      first_name = 'Deleted',
      last_name = '',
      avatar_url = null,
      venmo_handle = null,
      cashapp_handle = null,
      paypal_handle = null
  where id = v_user;

  -- 2e. The account itself: email, password hash, sessions, identities.
  --     Reachable because this function is owned by the migration role;
  --     verified against dev before any of this was written.
  delete from auth.users where id = v_user;
end;
$$;

revoke execute on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
