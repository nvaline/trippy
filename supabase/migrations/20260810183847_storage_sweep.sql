-- The storage sweeper's database half (F-266): an audit trail, and a schedule.
--
-- Orphaned storage objects happen because storage is not reachable from SQL:
-- deleting an experience or an account removes rows in one place and files in
-- another, and a client that dies between the two leaves files behind. The
-- ordering is correct and the gap is real.
--
-- TWO THINGS MEASURED ON DEV BEFORE THIS WAS WRITTEN, both of which shaped it:
--
--   1. Deleting from storage.objects directly is BLOCKED by the platform —
--      storage.protect_delete() raises "Direct deletion from storage tables is
--      not allowed. Use the Storage API instead." So a SQL-only sweeper is not
--      merely the wrong design, it is impossible. The sweep must go through the
--      storage API, which is why an Edge Function exists at all.
--
--   2. An orphan is UNDELETABLE BY ANY CLIENT. The "uploader can delete their
--      media file" policy authorizes on a public.media row matching the path —
--      and an orphan by definition has no such row. Worse, remove() answers
--      success while deleting nothing, the same false-success shape PostgREST's
--      204 has. So orphans do not merely accumulate; nothing short of the
--      service role can ever remove one.

-- 1. pg_cron schedules; pg_net is how a scheduled job reaches an Edge Function.
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- 2. What each run did.
--
--    Without this the only record is Edge Function logs, which have a short
--    retention on the free plan — and a process that deletes files while nobody
--    can audit it is a process nobody should trust. Note `deleted` and
--    `candidates` are separate: a run that found 80 candidates and deleted 0 is
--    the cap refusing to act, and that distinction is the whole alarm.
create table public.storage_sweep_runs (
  id uuid primary key default gen_random_uuid(),
  ran_at timestamptz not null default now(),
  bucket text not null,
  candidates int not null,
  deleted int not null,
  -- Null on a clean run; set when the run declined to act, so the reason
  -- survives past the log retention that would otherwise hold it.
  refused_reason text,
  constraint storage_sweep_runs_counts_sane check (candidates >= 0 and deleted >= 0 and deleted <= candidates)
);

-- RLS on, and ZERO policies — the deleted_comments pattern. PostgREST serves
-- this to nobody; it is readable through the dashboard or a service-role key,
-- neither of which the app holds.
alter table public.storage_sweep_runs enable row level security;

create index storage_sweep_runs_ran_at_idx on public.storage_sweep_runs (ran_at desc);

-- 3. Detection.
--
--    In SQL because that is where the join lives, and exposed as an RPC because
--    a service-role client cannot run arbitrary SQL — it speaks PostgREST like
--    everything else.
--
--    Matching BOTH storage_path and thumb_path is load-bearing: a photo is two
--    objects, and keying on storage_path alone would classify every thumbnail
--    in the bucket as an orphan and hand the sweeper the entire library. The
--    same reasoning is already written into the "uploader can delete their
--    media file" storage policy, which matches both for the same reason.
create function public.orphaned_media_objects(p_grace_hours int)
returns table (name text)
language sql
security definer set search_path = public
stable
as $$
  select o.name
  from storage.objects o
  where o.bucket_id = 'media'
    -- The grace period: uploadPhotos writes objects first and inserts rows in
    -- one batch at the end, so a young object with no row is a live upload,
    -- not an orphan.
    and o.created_at < now() - make_interval(hours => p_grace_hours)
    and not exists (
      select 1 from public.media m
      where m.storage_path = o.name
         or m.thumb_path = o.name
    )
  order by o.created_at;
$$;

-- Nobody but the sweeper. This function reads across every experience's
-- storage, which is a listing no member is entitled to — anon and
-- authenticated are refused, and service_role is the only grantee.
revoke execute on function public.orphaned_media_objects(int) from public, anon, authenticated;
grant execute on function public.orphaned_media_objects(int) to service_role;

-- 4. The schedule.
--
--    BOTH the key and the URL are read from vault at run time, and the URL is
--    there for a reason worth stating: the first draft of this migration
--    hard-coded dev's project ref, which would have scheduled PRODUCTION to
--    call DEV's function. A migration runs on every project, so anything
--    project-specific inside one is a bug waiting for the second project.
--
--    Reading at run time also keeps this file committable — nothing secret
--    enters the repo — and makes a missing secret fail loudly in
--    cron.job_run_details rather than silently doing nothing. A missing
--    credential should look like a broken job, not like a clean sweep.
--
--    Daily and off-peak. Orphans are never urgent; the only cost of sweeping
--    late is storage, and the cost of sweeping eagerly is racing an upload.
select cron.schedule(
  'storage-sweep-daily',
  '23 4 * * *',
  $cron$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'storage_sweep_url'),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization',
      'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'storage_sweep_key')
    ),
    body := '{}'::jsonb
  );
  $cron$
);
