-- F-234: client_reports was an unauthenticated, unbounded, undeletable write.
--
-- The table shipped 2026-08-07 with the schema's only `anon` INSERT policy, so
-- a caller holding nothing but the publishable key out of the shipped bundle
-- could POST to /rest/v1/client_reports with `user_id` omitted and satisfy
-- `with check (user_id is null or user_id = auth.uid())`. PostgREST accepts an
-- array body, so one request carries as many rows as it likes; security round
-- 24 measured **25 rows (~107 KB) accepted in 351 ms** from a single
-- connection, and no client role holds DELETE, so nothing could be taken back.
--
-- The original justification — per-row length checks plus a 30-day purge —
-- bounds the size and age of *a* row and never the number of them. Its comment
-- also assimilated this to F-173's accepted "unmetered writes" class, which is
-- wrong in the way that matters: F-173 needs a membership and spends a storage
-- quota, this needs nothing and spends the Postgres volume every other table
-- lives in.
--
-- AFTER ... FOR EACH STATEMENT, which is the whole design decision here.
-- A BEFORE ROW trigger is the obvious shape and is **defeated by the exact
-- vector this fixes**: a query inside it does not see rows inserted earlier in
-- the same command, so every row of a 10,000-row array would read the same
-- pre-statement count and pass. An AFTER STATEMENT trigger runs once the
-- command has completed, so its count includes the rows just written — and
-- raising there rolls the whole statement back, inserting nothing. It is also
-- the cheaper of the two: one index-only scan per request rather than per row.
--
-- The ceiling, and why 60:
--
--   * The uptime workflow alerts at 25 reports / 24 h, so 60/hour is ~58x
--     headroom over the volume this feature is expected to produce, and the
--     client already caps itself at 10 per session.
--   * Attacker throughput falls from ~304 KB/s to at most 60 max-size rows per
--     hour — about 300 KB/hour, a ~3,600x reduction.
--   * Steady state is bounded by the purge horizon: 60 x 24 x 30 = 43,200 rows,
--     ~220 MB at the 5.1 KB maximum row and far less in practice, against a
--     500 MB volume. Bounded, which is the property that was missing.
--
-- What this deliberately does NOT do: distinguish anon from authenticated.
-- Signups are open, so an attacker can hold a session as cheaply as not. The
-- cost is that a genuine error storm across many users can lose reports past
-- the ceiling — acceptable for a fire-and-forget diagnostic channel, and the
-- alert fires long before the ceiling is near.

create function public.enforce_client_report_ceiling()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  -- Global inserts permitted per rolling hour. A security bound, not a tuning
  -- knob — see the migration header for how it was chosen.
  v_ceiling constant integer := 60;
  v_recent integer;
begin
  -- Stopped one past the ceiling, so the scan cost is capped by the limit
  -- rather than by how much an attacker has already written.
  select count(*) into v_recent
  from (
    select 1
    from client_reports
    where created_at > now() - interval '1 hour'
    limit v_ceiling + 1
  ) capped;

  if v_recent > v_ceiling then
    raise exception 'client report rate limit reached'
      using errcode = 'check_violation';
  end if;

  return null;
end;
$$;

revoke execute on function public.enforce_client_report_ceiling() from public, anon, authenticated;

-- Named to sort before client_reports_purge: statement triggers fire in name
-- order, and the ceiling should judge the window before the purge touches it.
-- (Immaterial at a one-hour window and a 30-day purge, but the ordering is
-- load-bearing if either ever moves toward the other.)
create trigger client_reports_ceiling
  after insert on public.client_reports
  for each statement execute function public.enforce_client_report_ceiling();

-- The other half of "undeletable": the purge only ever fires on insert, so a
-- table nobody can clear stays full after an attack stops. service_role is held
-- by no client and is the operator's way to empty it; anon and authenticated
-- stay revoked.
grant delete on table public.client_reports to service_role;
