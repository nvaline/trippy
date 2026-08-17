-- Push pipeline liveness alarm (F-300).
--
-- push_notification_webhook FAILS OPEN: a broken vault/VAPID config makes it
-- return before calling the sender, so a real outage writes ZERO
-- push_send_runs rows — an error-count alarm would stay green through exactly
-- the failure it exists to catch. Push shipped (2026-08-15) with no production
-- monitoring at all; this closes that gap.
--
-- The tell is LIVENESS: a notification the HEALTHY pipeline would have given a
-- push_send_runs row (the sender records one on every path — sent /
-- suppressed_block / no_tokens / error) but did not. Two legitimate no-row
-- cases are excluded:
--   * in flight — younger than the grace period (pg_net is async and the
--     function takes a moment), so only SETTLED notifications count;
--   * throttled (F-296) — a burst-follow whose same actor->recipient pair
--     produced a notification within the 10s before it deliberately skips the
--     sender, so it correctly has no row. Only actor-bearing notifications are
--     ever throttled; the predicate is reconstructed and excluded here, or the
--     alarm cries wolf on every rapid pair.
--
-- uptime.yml reads this every ~2h against PRODUCTION with the publishable key
-- and fails (emailing the owner) at >= 3 in 24h — a lone transient is
-- tolerated, a systemic break accumulates past it and self-clears when fixed.
create function public.stalled_push_count(p_hours integer default 24, p_grace_minutes integer default 10)
returns integer
language sql
security definer set search_path = public
stable
as $$
  select count(*)::integer
  from notifications n
  where n.created_at >= now() - make_interval(hours => p_hours)
    and n.created_at <= now() - make_interval(mins => p_grace_minutes)
    -- No run row: the sender was never reached for this notification.
    and not exists (
      select 1 from push_send_runs r where r.notification_id = n.id
    )
    -- Not a legitimately throttled burst-follow (F-296).
    and not (
      n.actor_id is not null
      and exists (
        select 1 from notifications m
        where m.recipient_id = n.recipient_id
          and m.actor_id     = n.actor_id
          and m.id <> n.id
          and m.created_at <  n.created_at
          and m.created_at >= n.created_at - interval '10 seconds'
      )
    );
$$;

-- Anon-EXECUTE: the THIRD deliberate such exception (audit/ACCEPTED.md), same
-- footing as hours_since_last_backup and recent_client_report_count — a single
-- integer of system health, no user data, so uptime.yml can read it with the
-- publishable key from CI where no service-role key exists.
revoke execute on function public.stalled_push_count(integer, integer) from public;
grant execute on function public.stalled_push_count(integer, integer) to anon, authenticated;
