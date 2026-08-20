-- Zelle as a fourth payment option.
--
-- Unlike the three already here, Zelle carries NO deep link: `zelle://` cannot
-- encode a recipient or an amount, the directory payload that could is minted
-- server-side by Early Warning Services against a bank enrollment, and the
-- scheme fails silently on desktop and on phones without the app. So trippy
-- stores the contact and the payer copies it into their own banking app.
--
-- That makes this column different in kind from its neighbours: Zelle
-- identifies people by EMAIL ADDRESS or US MOBILE NUMBER, so `zelle_handle`
-- holds personal contact information where `venmo_handle` holds a pseudonym.
-- Two consequences are deliberate:
--
--   * It is covered by the same F-186 scoping as the others by construction —
--     the column grant on `profiles` enumerates display columns, so a new
--     column is excluded from the broad read automatically, and the only way
--     to see it is `payment_handles_for`, which admits the caller or someone
--     they currently share an experience with.
--   * The client warns before saving it and reveals it on tap rather than
--     printing it into the settle-up list.

alter table profiles add column zelle_handle text;

-- Same bound and the same reason as the other three: generous, mirrored by
-- maxlength on the matching input. Named, or db:check-sync cannot see it.
alter table profiles
  add constraint profiles_zelle_handle_length check (zelle_handle is null or char_length(zelle_handle) <= 64) not valid;
alter table profiles validate constraint profiles_zelle_handle_length;

-- ------------------------------------------------------------------
-- payment_handles_for gains the column.
--
-- DROP then CREATE because the return table changes, which create-or-replace
-- refuses. Scope is unchanged: still definer, still stable, still returning
-- rows only for the caller or for someone they *currently* share an experience
-- with — a handle stops being visible the moment you leave the experience that
-- exposed it (F-064's rule).
-- ------------------------------------------------------------------

drop function public.payment_handles_for(uuid[]);

create function public.payment_handles_for(user_ids uuid[])
returns table (id uuid, venmo_handle text, cashapp_handle text, paypal_handle text, zelle_handle text)
language sql
security definer set search_path = public
stable
as $$
  select p.id, p.venmo_handle, p.cashapp_handle, p.paypal_handle, p.zelle_handle
  from profiles p
  where p.id = any(user_ids)
    and (
      p.id = auth.uid()
      or exists (
        select 1
        from experience_members mine
        join experience_members theirs on theirs.experience_id = mine.experience_id
        where mine.user_id = auth.uid()
          and theirs.user_id = p.id
      )
    );
$$;

-- Both, in this order: `public` does not cover the explicit grant Supabase's
-- default privileges hand `anon`, and a definer function left executable by
-- anon runs its body for unauthenticated callers (F-057).
revoke execute on function public.payment_handles_for(uuid[]) from public, anon;
grant execute on function public.payment_handles_for(uuid[]) to authenticated;

-- ------------------------------------------------------------------
-- delete_my_account scrubs the new column too.
--
-- Redefined whole because a scrub cannot be extended in place. Identical to
-- the definition in 20260815230000_push_delivery.sql apart from the one added
-- line — a column that carries identity and is not scrubbed is precisely the
-- failure scripts/promised-capabilities.test.mjs pins, and this one carries an
-- email address or a phone number.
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
  delete from device_push_tokens where user_id = v_user;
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
      paypal_handle = null,
      zelle_handle = null
  where id = v_user;

  delete from auth.users where id = v_user;
end;
$$;

revoke execute on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
