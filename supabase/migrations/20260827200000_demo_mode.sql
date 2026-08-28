-- Demo mode: a shared, fixed, READ-ONLY account for the portfolio (MZ-41).
--
-- A visitor clicks "Demo the app" and is signed in AS a fictional person with
-- fictional friends and seeded trips — a real session, real reads, and NOT ONE
-- write. The account is shared by every visitor at once, so the boundary has
-- to be the database, not the client: "a rule enforced only in TypeScript is
-- not enforced" (audit/AUDITOR-CONVENTIONS.md), and thirty-odd write paths are
-- reachable from a devtools console whatever the UI shows.
--
-- ## Why a TRIGGER and not a policy clause
--
-- Every write RPC here is `security definer`, and a definer function never
-- passes through a policy (House rule, F-193). Adding `and not is_demo_user()`
-- to every write policy would leave create_expense, update_experience,
-- transfer_experience_ownership, delete_my_account and twenty others wide open.
-- A BEFORE INSERT/UPDATE/DELETE trigger fires INSIDE those functions too, so one
-- function attached to every table is the whole boundary. The two functions
-- that reach outside `public` (delete_my_account -> auth.users, and the
-- receipt-scan meter, which runs as service role on the demo user's behalf)
-- get an explicit check as well, because relying on statement order to abort
-- them first is a trap.
--
-- ## Who is exempt
--
-- The trigger keys on auth.uid(). The service role and pg_cron have no uid, so
-- the seeder (scripts/demo-seed.mjs), the sweeper and the backups pass. A GUC,
-- `trippy.demo_seeding = 'on'`, ALSO bypasses it — set transaction-locally by a
-- future SQL-side refresh job. The seeder does not need it (service role), and
-- nobody should "fix" the trigger to check the GUC before the uid: the uid check
-- is the boundary, the GUC is a convenience.
--
-- client_reports is the one table WITHOUT the trigger: anon may insert there
-- already, and a demo visitor's browser errors are worth having.

-- ---------------------------------------------------------------------------
-- 1. Who the demo accounts are
-- ---------------------------------------------------------------------------
--
-- A table, not a column on profiles: profiles is readable by every signed-in
-- user (audit/ACCEPTED.md), and its acceptance says to revisit the moment it
-- gains a column that is not display-facing. Written only by the seeder.

create table public.demo_accounts (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  role text not null,
  created_at timestamptz not null default now(),
  constraint demo_accounts_role_known check (role in ('protagonist', 'cast'))
);

-- Exactly one person the visitor becomes, per project.
create unique index demo_accounts_one_protagonist
  on public.demo_accounts (role)
  where role = 'protagonist';

alter table public.demo_accounts enable row level security;
revoke select, insert, update, delete on table public.demo_accounts from anon, authenticated;

-- The one read the client makes: "am I the demo?". Any signed-in user may ask
-- about any uid — demo accounts are meant to be identifiable, and the answer
-- reveals nothing a demo session does not already show.
create function public.is_demo_user(p_user_id uuid default auth.uid())
returns boolean
language sql
stable
security definer set search_path = ''
as $$
  select exists (select 1 from public.demo_accounts d where d.user_id = p_user_id);
$$;

revoke execute on function public.is_demo_user(uuid) from public, anon;
grant execute on function public.is_demo_user(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. The boundary
-- ---------------------------------------------------------------------------
--
-- P0001 with the literal message `demo_read_only`: describeRpcWriteError
-- surfaces raised-exception text verbatim, so the sentence reaches the user
-- even where the client's own interceptor is bypassed.

create function public.deny_demo_writes()
returns trigger
language plpgsql
security definer set search_path = ''
as $$
begin
  if coalesce(current_setting('trippy.demo_seeding', true), '') = 'on' then
    return coalesce(new, old);
  end if;
  if auth.uid() is not null and public.is_demo_user(auth.uid()) then
    raise exception 'demo_read_only'
      using errcode = 'P0001',
            hint = 'The demo account cannot change anything. Create an account to do this.';
  end if;
  return coalesce(new, old);
end;
$$;

revoke execute on function public.deny_demo_writes() from public, anon, authenticated;

-- Every table in public except client_reports. scripts/demo-write-boundary.test.mjs
-- derives this list from schema.sql and fails when a table is missing.
create trigger deny_demo_writes before insert or update or delete on public.profiles for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.experiences for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.experience_members for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.experience_invites for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.media for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.comments for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.deleted_comments for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.reactions for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.expenses for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.expense_splits for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.chat_messages for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.ideas for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.idea_votes for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.itinerary_items for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.itinerary_item_attendees for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.notifications for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.device_push_tokens for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.push_send_runs for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.client_requirements for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.receipt_scans for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.shopping_lists for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.shopping_items for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.friendships for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.user_blocks for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.experience_member_invites for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.experience_member_removals for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.deleted_chat_messages for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.chat_message_reactions for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.itinerary_feed_tokens for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.travel_plans for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.travel_seat_claims for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.travel_nudges for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.storage_sweep_runs for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.backup_runs for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.funnel_counters for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.content_reports for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.demo_accounts for each row execute procedure public.deny_demo_writes();

-- ---------------------------------------------------------------------------
-- 3. Storage: the trigger cannot reach storage.objects, so the six write
--    policies say it themselves. Reads untouched — the demo must see its photos.
-- ---------------------------------------------------------------------------

drop policy "users can upload their own avatar" on storage.objects;
create policy "users can upload their own avatar"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
    and not public.is_demo_user()
  );

drop policy "users can update their own avatar" on storage.objects;
create policy "users can update their own avatar"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
    and not public.is_demo_user()
  );

drop policy "users can delete their own avatar" on storage.objects;
create policy "users can delete their own avatar"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
    and not public.is_demo_user()
  );

drop policy "members can upload experience media files" on storage.objects;
create policy "members can upload experience media files"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'media'
    and is_experience_member((storage.foldername(name))[1]::uuid)
    and not public.is_demo_user()
  );

drop policy "experience organiser can delete its media files" on storage.objects;
create policy "experience organiser can delete its media files"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'media'
    and is_experience_admin((storage.foldername(storage.objects.name))[1]::uuid)
    and not public.is_demo_user()
  );

drop policy "uploader can delete their media file" on storage.objects;
create policy "uploader can delete their media file"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'media'
    and not public.is_demo_user()
    and exists (
      select 1 from public.media
      where (media.storage_path = storage.objects.name or media.thumb_path = storage.objects.name)
        and media.uploaded_by = auth.uid()
        and media.experience_id = (storage.foldername(storage.objects.name))[1]::uuid
        and is_experience_member(media.experience_id)
    )
  );

-- ---------------------------------------------------------------------------
-- 4. The functions that reach past the trigger
-- ---------------------------------------------------------------------------

-- delete_my_account deletes from auth.users — the one write the trigger cannot
-- see. Its earlier public-table writes WOULD abort it first, but a guard that
-- depends on statement order is a guard nobody can see. Body unchanged below
-- the first check.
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
  if public.is_demo_user(v_user) then
    raise exception 'demo_read_only'
      using errcode = 'P0001',
            hint = 'The demo account cannot be deleted. Create an account to have one of your own.';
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

-- The receipt-scan meter runs as SERVICE ROLE on the demo user's behalf, so
-- auth.uid() is null inside it and the trigger passes. A published demo session
-- would otherwise be a handle on the owner's OpenAI bill (F-296/F-173). The
-- verdict comes before the lock and before any row: a refused demo costs nothing.
create or replace function public.record_receipt_scan(p_user_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  max_per_user_hour constant int := 5;
  max_global_day constant int := 300;
  v_user_count int;
  v_global_count int;
begin
  if public.is_demo_user(p_user_id) then
    return 'demo';
  end if;

  perform pg_advisory_xact_lock(hashtext('receipt_scan_meter'));

  delete from public.receipt_scans where scanned_at < now() - interval '24 hours';

  select count(*) into v_user_count
    from public.receipt_scans
    where user_id = p_user_id and scanned_at >= now() - interval '1 hour';
  if v_user_count >= max_per_user_hour then
    return 'user_limited';
  end if;

  select count(*) into v_global_count from public.receipt_scans;
  if v_global_count >= max_global_day then
    return 'global_limited';
  end if;

  insert into public.receipt_scans (user_id) values (p_user_id);
  return 'ok';
end;
$$;

-- Real users must not find the cast: they cannot be friended (below), so a
-- search hit would be a dead end — and a banned account should never appear as
-- a person to reach. The demo uid is public by construction, so this hides
-- nothing; it removes a confusing result.
create or replace function public.search_users(p_query text)
returns table (id uuid, display_name text, avatar_url text)
language sql
security definer set search_path = public
as $$
  select p.id, p.display_name, p.avatar_url
  from auth.users u
  join public.profiles p on p.id = u.id
  where public.normalize_search_email(u.email) = public.normalize_search_email(p_query)
    and u.id <> auth.uid()
    and not public.is_demo_user(u.id)
    and (u.banned_until is null or u.banned_until < now())
  limit 1;
$$;

-- The demo uid is visible in every demo session, and the friendships insert
-- policy only pins requested_by. Without this, anyone could plant a pending
-- request — under any display name — that every subsequent visitor sees. The
-- seeder's own friendships pass: it has no uid.
create or replace function public.normalize_friendship_pair()
returns trigger
language plpgsql
as $$
declare
  a uuid := new.user_id_1;
  b uuid := new.user_id_2;
begin
  if a = b then
    raise exception 'Cannot send a friend request to yourself';
  end if;
  if auth.uid() is not null and (public.is_demo_user(a) or public.is_demo_user(b)) then
    raise exception 'demo_read_only'
      using errcode = 'P0001',
            hint = 'Demo accounts cannot be friended.';
  end if;
  new.user_id_1 := least(a, b);
  new.user_id_2 := greatest(a, b);
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Counting demo starts, and capping them
-- ---------------------------------------------------------------------------
--
-- The funnel already counts invite events by day with no identifiers
-- (audit/ACCEPTED.md); `demo_start` is the same shape. The ceiling is not
-- about money — a start is one generateLink, no email — but about abuse volume
-- against the function and GoTrue; the demo-session function fails closed on
-- any verdict but 'ok'.

alter table public.funnel_counters drop constraint funnel_counters_event_known;
alter table public.funnel_counters add constraint funnel_counters_event_known check (
  event in (
    'invite_preview_valid',
    'invite_preview_expired',
    'invite_preview_invalid',
    'invite_join',
    'demo_start'
  )
);

create function public.record_demo_start()
returns text
language plpgsql
security definer set search_path = ''
as $$
declare
  max_per_day constant int := 2000;
  v_today int;
begin
  perform pg_advisory_xact_lock(hashtext('demo_start_meter'));

  select fc.count into v_today
    from public.funnel_counters fc
    where fc.day = current_date and fc.event = 'demo_start';
  if coalesce(v_today, 0) >= max_per_day then
    return 'limited';
  end if;

  perform public.bump_funnel_counter('demo_start');
  return 'ok';
end;
$$;

revoke execute on function public.record_demo_start() from public, anon, authenticated;
grant execute on function public.record_demo_start() to service_role;
