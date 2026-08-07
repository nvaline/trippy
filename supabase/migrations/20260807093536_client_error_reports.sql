-- F-180: nothing the browser experiences leaves the device. AppErrorHandler
-- console.error'd into the void, and the CSP carries no reporting endpoint —
-- so when launch day shipped a transform the CSP blocked, the live site sat
-- unstyled for an hour with real signups happening, every page load emitting
-- a violation that died in the user's console. Detection was a person looking.
--
-- The sink is this project's own database rather than a third party: no new
-- egress origin, no new dependency, and the privacy policy (which names
-- Supabase and promises no analytics) stays true. The client writes reports
-- here fire-and-forget; nothing client-side can read them back.
--
--   1. client_reports — write-only from the app's perspective. INSERT for
--      anon and authenticated (errors on the login page have no session);
--      no select/update/delete policy, and the grants are revoked too —
--      reads happen in the SQL editor and through the count RPC below.
--   2. recent_client_report_count() — definer, callable by anon, returns a
--      bare integer so the uptime workflow can alert on an error spike with
--      only the publishable key. A deliberate, narrow exception to the
--      "no anon EXECUTE on definer functions" rule (F-057): it exposes a
--      count of rows anon itself could have inserted, nothing more.
--   3. A statement-level trigger purges rows older than 30 days on every
--      insert, so the table is self-limiting and quiet weeks cost nothing.
--
-- Abuse surface, considered: anyone holding the publishable key can insert
-- junk rows. Length checks cap the damage per row, the purge caps it in time,
-- and the table feeds an alert threshold rather than anything user-visible —
-- the same exposure class as the unmetered writes F-173 already records.

create table public.client_reports (
  id uuid primary key default gen_random_uuid(),
  kind text not null,
  message text not null,
  detail text,
  page text,
  user_agent text,
  -- Attribution when a session exists; the policy stops a caller claiming to
  -- be someone else. The cascade keeps account deletion honest: a user's
  -- error trail goes with their profile.
  user_id uuid default auth.uid(),
  created_at timestamptz not null default now(),
  constraint client_reports_user_id_fkey
    foreign key (user_id) references public.profiles (id) on delete cascade,
  constraint client_reports_kind_check check (kind in ('error', 'csp')),
  constraint client_reports_message_length check (char_length(message) <= 500),
  constraint client_reports_detail_length check (detail is null or char_length(detail) <= 4000),
  constraint client_reports_page_length check (page is null or char_length(page) <= 300),
  constraint client_reports_user_agent_length check (user_agent is null or char_length(user_agent) <= 300)
);

alter table public.client_reports enable row level security;

-- For the purge and the count window; without it both are sequential scans on
-- a table whose whole point is being written during incidents.
create index client_reports_created_at_idx
  on public.client_reports (created_at);

create policy "anyone can file a client report"
  on public.client_reports for insert to anon, authenticated
  with check (user_id is null or user_id = auth.uid());

-- Write-only enforced twice: no select/update/delete policy (RLS), and no
-- privilege either (F-215's lesson — a restore re-grants ALL on re-created
-- objects, so the schema must say the revoke out loud to have it re-applied).
revoke select, update, delete on table public.client_reports from anon, authenticated;

create function public.purge_old_client_reports()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  delete from client_reports where created_at < now() - interval '30 days';
  return null;
end;
$$;

revoke execute on function public.purge_old_client_reports() from public, anon, authenticated;

create trigger client_reports_purge
  after insert on public.client_reports
  for each statement execute function public.purge_old_client_reports();

-- Clamped to [1 hour, 7 days] so no caller can turn it into a full-table scan
-- of arbitrary shape. stable + sql keeps it inlineable and cheap.
create function public.recent_client_report_count(p_hours integer default 24)
returns integer
language sql
stable
security definer set search_path = public
as $$
  select count(*)::integer
  from client_reports
  where created_at > now() - make_interval(hours => least(greatest(coalesce(p_hours, 24), 1), 168));
$$;

revoke execute on function public.recent_client_report_count(integer) from public;
grant execute on function public.recent_client_report_count(integer) to anon, authenticated;
