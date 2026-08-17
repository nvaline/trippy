-- Push delivery, phase 1 (store roadmaps AS-11 / D-A4; the Android road's
-- web-push channel rides the same sender).
--
-- What this migration builds, and the shape of each decision:
--
--   1. device_push_tokens — where a browser's push subscription lives. Written
--      ONLY through the two definer RPCs below: a token endpoint is
--      per-browser-profile, so when a second account signs in on the same
--      browser the registration must STEAL the token row from the previous
--      account — an ordinary owner-only insert policy cannot cross that user
--      boundary, and leaving the old row standing would push one user's
--      notifications to a device now used by someone else.
--
--   2. notifications.actor_id — WHO caused a notification. Without it the
--      AS-10 pre-commitment ("a blocked author's activity never pushes to
--      their blocker") is impossible: rows carried only recipient and body.
--      Nullable, and the report writer deliberately never sets it — reports
--      are anonymous by design, and an actor on that row would deanonymize
--      the reporter to anyone with database access.
--
--   3. An AFTER INSERT trigger on notifications that webhooks the push-sender
--      Edge Function through pg_net, URL and key from vault (per-project
--      state, created at function deploy — a hard-coded ref would have
--      production calling dev, the storage-sweep lesson). The trigger FAILS
--      OPEN: an unhandled exception here would not break push, it would break
--      the PARENT action — shopping assignment, itinerary deletion, experience
--      deletion and report submission would all fail because push
--      configuration is wrong. Push is an enhancement; the insert must never
--      fail over it. Broken vault config means silently-no-push, which the
--      push_send_runs gap makes visible on review rather than never.
--
--   4. push_send_runs — what the sender did, storage-sweep's exact pattern:
--      a process that sends to third parties while nobody can audit it is a
--      process nobody should trust.
--
--   5. A new notification writer: "you were invited to a trip" — the single
--      highest-value notification, and the invite machinery already existed.
--
-- The client half (service worker, registration UX) deploys separately and
-- AFTER this reaches production (F-146's ordering): the client calls
-- register_push_token and selects device_push_tokens.

-- ============================================================
-- 1. device_push_tokens
-- ============================================================

create table device_push_tokens (
  user_id uuid not null references profiles (id) on delete cascade,
  platform text not null,
  -- Web: the push service endpoint URL. iOS (phase 2): the APNs device token.
  token text not null,
  -- Web: {p256dh, auth} from PushSubscription.getKey(). Null for APNs.
  keys jsonb,
  created_at timestamptz not null default now(),
  primary key (token),
  constraint device_push_tokens_platform_known check (platform in ('web', 'ios', 'android')),
  constraint device_push_tokens_token_length check (char_length(token) <= 2048),
  constraint device_push_tokens_keys_shape check (keys is null or (keys ? 'p256dh' and keys ? 'auth'))
);

-- Registration/unregistration go through RPCs; reads and the sign-out delete
-- are direct and owner-only. No insert/update policy exists AND the verbs are
-- revoked (F-276's double spelling) — a restore re-grants ALL, and only a
-- declared revoke comes back (F-215).
alter table device_push_tokens enable row level security;

create policy "owners can view their own push tokens" on device_push_tokens for select to authenticated
  using (user_id = auth.uid());

create policy "owners can delete their own push tokens" on device_push_tokens for delete to authenticated
  using (user_id = auth.uid());

revoke insert, update on table device_push_tokens from anon, authenticated;

-- The sender fans out per recipient.
create index device_push_tokens_user_idx on device_push_tokens (user_id);

-- The steal-on-conflict register. SECURITY DEFINER because the token being
-- claimed may currently belong to a DIFFERENT user (same browser, new
-- account), and no owner-scoped policy can authorize touching that row.
create function public.register_push_token(p_platform text, p_token text, p_keys jsonb)
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_authority text;
  v_host text;
begin
  if v_user is null then
    raise exception 'Not authenticated';
  end if;

  -- SSRF DEFENCE (F-295). push-sender is service-role and issues an outbound
  -- POST to whatever endpoint sits in this row, so an unvalidated URL turns
  -- any member into a blind SSRF driver — confirmed on dev before this
  -- landed. The gap was a missing VALUE check on p_token, NOT a missing grant
  -- or definer guard, which is exactly why it read as safe: search_path, the
  -- revoke/grant pair, the auth.uid() check were all present. Any future edit
  -- here must keep this validation.
  --
  -- The token must be an https web-push VENDOR endpoint. Take the authority up
  -- to the first '/', and refuse userinfo or an explicit port outright: both
  -- are host-spoofing vectors (https://fcm.googleapis.com@evil/ and
  -- https://fcm.googleapis.com:@evil/ both resolve to host `evil`). With those
  -- gone the authority IS the host, matched against the four vendor hosts every
  -- push-capable browser uses. Anything else — another host, a private or
  -- loopback literal, a non-https scheme — cannot be stored, which also closes
  -- the loopback/link-local internal-SSRF case by construction.
  v_authority := substring(p_token from '^https://([^/]+)');
  if v_authority is null or v_authority ~ '[@:]' then
    raise exception 'Unsupported push endpoint' using errcode = '22023';
  end if;
  v_host := lower(v_authority);
  if not (
    v_host = 'fcm.googleapis.com'
    or v_host like '%.push.services.mozilla.com'
    or v_host like '%.push.apple.com'
    or v_host like '%.notify.windows.com'
  ) then
    raise exception 'Unsupported push endpoint' using errcode = '22023';
  end if;

  -- One statement, so the steal is atomic: the previous holder's row is
  -- replaced, never left beside the new one. (F-297: the steal still has no
  -- proof-of-possession, but the validation above shrinks a stolen endpoint to
  -- a real vendor URL an attacker would have to already know, and the denial
  -- self-heals on the victim's next reconcile.)
  insert into device_push_tokens (user_id, platform, token, keys)
  values (v_user, p_platform, p_token, p_keys)
  on conflict (token) do update
    set user_id = excluded.user_id,
        platform = excluded.platform,
        keys = excluded.keys,
        created_at = now();
end;
$$;

revoke execute on function public.register_push_token(text, text, jsonb) from public, anon;
grant execute on function public.register_push_token(text, text, jsonb) to authenticated;

-- ============================================================
-- 2. notifications.actor_id + the writers that now record it
-- ============================================================

-- No cascade clause: profiles are never deleted (F-243 anonymises), so the
-- reference cannot dangle. Exposed by the existing recipient select policy,
-- which is what lets the in-app list apply the blocked-author filter too.
alter table notifications add column actor_id uuid references profiles (id);

create or replace function public.notify_attendees_of_itinerary_item_deletion()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  v_experience_name text;
begin
  if old.is_private then
    return old;
  end if;

  -- The cascade guard. Deleting an experience cascades to its items, which
  -- would fire this once per item on top of the single "experience deleted"
  -- notification — twenty-one messages for one action on a twenty-event trip.
  -- During that cascade the parent is already gone from this transaction's
  -- view, which is what separates "this item was removed" from "all of this
  -- is being removed".
  select name into v_experience_name from experiences where id = old.experience_id;
  if not found then
    return old;
  end if;

  -- Self-contained text: experience_id is ON DELETE SET NULL, so a body that
  -- leaned on the join would go meaningless when the experience went away.
  insert into public.notifications (experience_id, recipient_id, actor_id, body)
  select
    old.experience_id,
    a.user_id,
    auth.uid(),
    '"' || old.title || '" on ' || to_char(old.item_date, 'FMDy, FMMon FMDD') ||
      ' was removed from ' || v_experience_name || '.'
  from public.itinerary_item_attendees a
  where a.itinerary_item_id = old.id
    -- Pending invitees included deliberately: their invitation is
    -- disappearing too, and one that silently evaporates is the same defect
    -- in a smaller form.
    and a.user_id <> auth.uid();

  return old;
end;
$$;

create or replace function public.notify_members_of_experience_deletion()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  insert into public.notifications (experience_id, recipient_id, actor_id, body)
  select old.id, user_id, auth.uid(), 'The experience "' || old.name || '" was deleted and is no longer available.'
  from public.experience_members
  where experience_id = old.id
    and user_id <> auth.uid();
  return old;
end;
$$;

create or replace function public.notify_shopping_assignment()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  v_experience_id uuid;
  v_experience_name text;
  v_actor_name text;
begin
  if new.assigned_to is null or new.assigned_to = auth.uid() then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.assigned_to is not distinct from old.assigned_to then
    return new;
  end if;

  select sl.experience_id, e.name into v_experience_id, v_experience_name
  from shopping_lists sl join experiences e on e.id = sl.experience_id
  where sl.id = new.list_id;

  select display_name into v_actor_name from profiles where id = auth.uid();

  -- Self-contained text, like the deletion triggers: experience_id on the
  -- notification is ON DELETE SET NULL, so the body cannot lean on the join.
  insert into public.notifications (experience_id, recipient_id, actor_id, body)
  values (
    v_experience_id,
    new.assigned_to,
    auth.uid(),
    coalesce(v_actor_name, 'Someone') || ' assigned you "' || new.name || '" in ' || v_experience_name || '.'
  );
  return new;
end;
$$;

-- notify_creator_of_report is deliberately NOT updated: reports are anonymous
-- by design, and recording auth.uid() as the actor would deanonymize the
-- reporter to anyone reading the table.

-- The re-created functions keep their revokes (F-277): create or replace
-- preserves grants, but restating them costs nothing and survives a reader
-- who trusts this file over the catalog.
revoke execute on function public.notify_attendees_of_itinerary_item_deletion() from public, anon, authenticated;
revoke execute on function public.notify_members_of_experience_deletion() from public, anon, authenticated;
revoke execute on function public.notify_shopping_assignment() from public, anon, authenticated;

-- ============================================================
-- 3. The invite writer — "you were invited to a trip"
-- ============================================================

create function public.notify_invitee_of_experience_invite()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  v_experience_name text;
  v_inviter_name text;
begin
  -- Belt to the friends-only policy's braces: never notify yourself.
  if new.invitee_id = new.invited_by then
    return new;
  end if;

  select name into v_experience_name from experiences where id = new.experience_id;
  select display_name into v_inviter_name from profiles where id = new.invited_by;

  insert into public.notifications (experience_id, recipient_id, actor_id, body)
  values (
    new.experience_id,
    new.invitee_id,
    new.invited_by,
    coalesce(v_inviter_name, 'Someone') || ' invited you to "' || coalesce(v_experience_name, 'a trip') || '".'
  );
  return new;
end;
$$;

revoke execute on function public.notify_invitee_of_experience_invite() from public, anon, authenticated;

create trigger on_experience_member_invite_notify
  after insert on public.experience_member_invites
  for each row execute procedure public.notify_invitee_of_experience_invite();

-- ============================================================
-- 4. push_send_runs — the audit trail
-- ============================================================

create table push_send_runs (
  id uuid primary key default gen_random_uuid(),
  ran_at timestamptz not null default now(),
  notification_id uuid,
  -- 'sent' | 'suppressed_block' | 'no_tokens' | 'error'
  outcome text not null,
  tokens_attempted int not null default 0,
  delivered int not null default 0,
  pruned int not null default 0,
  detail text,
  constraint push_send_runs_counts_sane
    check (tokens_attempted >= 0 and delivered >= 0 and pruned >= 0 and delivered <= tokens_attempted)
);

-- RLS on, zero policies, declared revoke — the storage_sweep_runs pattern
-- exactly, for the same reason (F-276/F-215).
alter table push_send_runs enable row level security;
revoke select, insert, update, delete on table public.push_send_runs from anon, authenticated;

create index push_send_runs_ran_at_idx on push_send_runs (ran_at desc);

-- ============================================================
-- 5. The webhook trigger — notifications insert → push-sender
-- ============================================================

create function public.push_notification_webhook()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  v_url text;
  v_key text;
begin
  -- FAIL OPEN, whole body. This fires inside shopping assignment, itinerary
  -- deletion, experience deletion, report submission and invite creation —
  -- an exception here fails THOSE, and push is never worth that. Missing or
  -- rotten vault config therefore means silently-no-push, which
  -- push_send_runs going quiet makes visible on review.
  begin
    select decrypted_secret into v_url from vault.decrypted_secrets where name = 'push_sender_url';
    select decrypted_secret into v_key from vault.decrypted_secrets where name = 'push_sender_key';
    if v_url is null or v_key is null then
      return new;
    end if;

    -- Rate-throttle the PUSH, not the in-app row (F-296). A member can loop
    -- assignment/invite writes at PostgREST speed, and each notification would
    -- otherwise fire one net.http_post + one OS push + one edge invocation —
    -- lock-screen spam plus a project-wide quota drain (the egress analog of
    -- F-173). If this same actor already caused a notification for this same
    -- recipient within the window, skip the outbound send. The row is already
    -- inserted and still shows in-app, so nothing is LOST — only coalesced.
    -- A null actor (system events, anonymous reports) is never throttled: it
    -- is not member-spammable. Inside the fail-open block, so a throttle-query
    -- error also fails toward no-push rather than breaking the parent write.
    if new.actor_id is not null and exists (
      select 1 from public.notifications
      where recipient_id = new.recipient_id
        and actor_id = new.actor_id
        and id <> new.id
        and created_at > now() - interval '10 seconds'
    ) then
      return new;
    end if;

    -- pg_net queues asynchronously, so this cannot slow the parent insert
    -- even when the function is down; the fail-open block above is for
    -- configuration errors, not latency.
    perform net.http_post(
      url := v_url,
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || v_key
      ),
      body := jsonb_build_object('notification_id', new.id)
    );
  exception when others then
    null;
  end;
  return new;
end;
$$;

revoke execute on function public.push_notification_webhook() from public, anon, authenticated;

create trigger on_notification_push
  after insert on public.notifications
  for each row execute procedure public.push_notification_webhook();

-- ============================================================
-- 6. delete_my_account learns about push tokens
-- ============================================================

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
      paypal_handle = null
  where id = v_user;

  delete from auth.users where id = v_user;
end;
$$;

revoke execute on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
