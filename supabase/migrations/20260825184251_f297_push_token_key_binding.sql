-- F-297: the push-token steal now requires the subscription key, not just the
-- endpoint URL.
--
-- register_push_token uses ON CONFLICT (token) to MOVE a device row to whoever
-- last registered its endpoint. That move is deliberate and load-bearing: a
-- browser profile has one push subscription, so a second account signing in on
-- the same browser must take the row (edge-functions.md, the steal). But the
-- move keyed on the endpoint ALONE meant anyone who learned a victim's endpoint
-- URL out of band could seize the row — denial until the victim's next
-- reconcile, plus a keys overwrite (F-297). F-295 had already shrunk this to a
-- real-vendor URL an attacker must already hold; this closes the endpoint-only
-- precondition outright.
--
-- The move now fires only for the same user, or a caller presenting the stored
-- subscription's p256dh key. The legitimate same-browser mover has it (endpoint
-- and keys travel together); an endpoint-only attacker does not. Not the full
-- challenge-response the auditor deferred as disproportionate — a proportionate
-- key binding matched to the stated threat.
--
-- Body-only (create or replace): no table, policy, grant or trigger change, so
-- no client half and no deploy ordering. The client already sends p_keys with
-- p256dh (push.service.ts:145). The revoke/grant pair is restated below though
-- create-or-replace preserves it (F-277).
create or replace function public.register_push_token(p_platform text, p_token text, p_keys jsonb)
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

  -- One statement, so the move is atomic: the previous holder's row is
  -- replaced, never left beside the new one. The cross-user move is gated on
  -- the subscription key (F-297) — see the WHERE clause below.
  insert into device_push_tokens (user_id, platform, token, keys)
  values (v_user, p_platform, p_token, p_keys)
  on conflict (token) do update
    set user_id = excluded.user_id,
        platform = excluded.platform,
        keys = excluded.keys,
        created_at = now()
    -- PROOF-OF-POSSESSION, weak form (F-297). The move above is deliberate and
    -- load-bearing: one browser profile has ONE push subscription, so when a
    -- second account signs in on it the row must MOVE to the new account, and
    -- that legitimate mover presents the SAME endpoint AND the same subscription
    -- keys (endpoint and keys are generated together and change together).
    --
    -- An attacker who learned only the victim's endpoint URL out of band — the
    -- finding's entire precondition — cannot present its p256dh, so gate the
    -- cross-user move on it. Same user always updates their own row (a browser
    -- re-subscribe rotates both, and this is the reconcile path). A different
    -- user with a matching key is the legitimate same-browser move. A different
    -- user with a different key is the steal F-297 is about, and the update
    -- simply does not fire — no row changes, no error, no oracle for whether
    -- the endpoint even exists.
    --
    -- NOT the full challenge-response the auditor deferred as disproportionate;
    -- it binds the move to the SUBSCRIPTION KEYS rather than the endpoint alone,
    -- exactly the bar the stated threat clears. If the whole subscription object
    -- leaks, keys included, this does not help — a strictly higher bar than an
    -- endpoint URL in a log.
    where device_push_tokens.user_id = excluded.user_id
       or device_push_tokens.keys->>'p256dh' = excluded.keys->>'p256dh';
end;
$$;

revoke execute on function public.register_push_token(text, text, jsonb) from public, anon;
grant execute on function public.register_push_token(text, text, jsonb) to authenticated;
