-- F-169: the dead-man's switch for backups.
--
-- The nightly backup runs on one machine, unattended (a Windows scheduled
-- task; scripts/setup-backup-task.ps1). An automated backup that silently
-- stops is worse than a manual one you know you are skipping — the same
-- argument setup-uptimerobot.mjs makes about monitors that watch in silence —
-- so every VERIFIED dump records one row here, and uptime.yml alerts when the
-- newest row is older than 48 hours. The alarm is the ABSENCE of a write:
-- a dead machine, a dead task, a wrong password and a broken script all look
-- identical from here, which is exactly what makes the check honest.
--
-- Written by the backup script over a direct postgres connection (it already
-- holds the database password it dumps with), so no client role can insert:
-- RLS is enabled with zero policies and the privileges are revoked outright —
-- the F-276 pattern, declared rather than implied so a restore re-granting
-- ALL is visibly wrong against schema.sql.
create table backup_runs (
  id uuid primary key default gen_random_uuid(),
  ran_at timestamptz not null default now(),
  dump_bytes bigint not null,
  toc_entries integer not null,
  total_rows integer not null,
  -- The offsite (encrypted, OneDrive-synced) copy is a separate step that can
  -- be skipped — no passphrase on the machine, gpg missing — without the local
  -- dump failing. Recorded so "backups are fresh" and "the SECOND copy is
  -- fresh" stay distinguishable; the freshness RPC below deliberately reads
  -- only ran_at.
  offsite boolean not null default false
);

alter table backup_runs enable row level security;

revoke select, insert, update, delete on table public.backup_runs from anon, authenticated;

-- The read side of the switch. Executable by ANON, which needs saying out
-- loud: this is the SECOND deliberate exception to the no-anon-EXECUTE rule,
-- after recent_client_report_count(), granted for the same single caller —
-- uptime.yml, which holds only the publishable key (F-178: real credentials
-- do not go into CI). What it discloses is one integer: how stale the newest
-- backup is. It reveals that backups exist and roughly when one last ran —
-- accepted in audit/ACCEPTED.md alongside the client-reports entry.
--
-- An EMPTY table answers 999999 rather than null, deliberately: "no backup
-- has ever been recorded" must read as maximally stale, not as a null the
-- caller might coalesce into silence. This fires between the migration
-- landing and the first recorded run — which is why the rollout takes a
-- backup immediately after pushing.
create function public.hours_since_last_backup()
returns integer
language sql
security definer set search_path = public
stable
as $$
  select coalesce(floor(extract(epoch from (now() - max(ran_at))) / 3600)::integer, 999999)
  from backup_runs;
$$;

revoke execute on function public.hours_since_last_backup() from public;
grant execute on function public.hours_since_last_backup() to anon, authenticated;
