-- Atomic receipt-scan meter (F-301, F-302).
--
-- The first version metered in the Edge Function across three separate PostgREST
-- calls — prune, count, insert — with nothing between them. Two holes followed
-- (F-301, HIGH): a burst of concurrent calls all read the count before any of
-- them inserted, so the per-user ceiling never held under concurrency; and the
-- ceiling was per-user ONLY, so a swarm of accounts (or one compromised one)
-- had no project-wide bound on the paid OpenAI bill at all.
--
-- This function IS the meter now: one advisory-locked, security-definer round
-- trip that prunes, checks BOTH ceilings, and records the attempt atomically.
-- The Edge Function calls it as service role and does nothing but obey the
-- verdict.
--
--   'ok'             — under both limits; the scan row was recorded, go spend
--   'user_limited'   — this user is over 5/hour
--   'global_limited' — the whole project is over 300 in the last 24h
--
-- Service-role ONLY, and that grant is load-bearing rather than tidy: this is
-- also the global-cap gate, so a user who could call it directly could burn the
-- shared 300/24h ceiling to zero for everyone — a grief-DoS that costs the
-- attacker nothing and never touches OpenAI. The Edge Function authenticates the
-- user first (auth.getUser) and is the only caller that may reach it. (F-277's
-- shape: revoke from every client role, grant to exactly who needs it.)
create or replace function public.record_receipt_scan(p_user_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  -- tunable: the per-user hourly ceiling. 5/hour is far above any real trip's
  -- rate and caps a single abusive account at ~120 scans/day.
  max_per_user_hour constant int := 5;
  -- tunable: the project-wide rolling-24h ceiling — the hard backstop on the
  -- owner's OpenAI bill. 300/day ≈ $35/month worst case at ~$0.0039/scan, ~3×
  -- the ~100/day of honest use.
  max_global_day constant int := 300;
  v_user_count int;
  v_global_count int;
begin
  -- Serialize the whole meter. Held to transaction end, so the count-then-insert
  -- below is atomic against every concurrent caller — the F-301 race. Contention
  -- is nil: scans are seconds apart and the critical section is a tiny-table
  -- delete + two counts + one insert.
  perform pg_advisory_xact_lock(hashtext('receipt_scan_meter'));

  -- Prune past the WIDEST window (the global 24h), not just this caller's rows.
  -- Bounds the table and lets a one-time scanner's row die within a day (F-302),
  -- and makes the global count below simply "the live table".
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

  -- Record BEFORE the paid call the caller is about to make: an attempt counts
  -- against both ceilings whether or not OpenAI succeeds, so a failing loop
  -- burns the ceiling, never the bill.
  insert into public.receipt_scans (user_id) values (p_user_id);
  return 'ok';
end;
$$;

revoke execute on function public.record_receipt_scan(uuid) from public, anon, authenticated;
grant execute on function public.record_receipt_scan(uuid) to service_role;
