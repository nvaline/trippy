-- Count the bytes, then bound them (F-258, F-173).
--
-- Nothing in this schema counted storage at any grain: no byte counter on any
-- table, nothing aggregating storage.objects, no RPC reporting usage. The only
-- bounds were the two per-object file_size_limit values (media 15 MB, avatars
-- 5 MB), so one member — or one buggy retry loop — could fill the shared bucket
-- and exhaust the app-wide quota with nothing noticing until uploads began
-- failing.
--
-- Two findings, one subject from opposite ends: F-258 is the metering (you
-- cannot price, cap, warn about or enforce what you cannot count) and F-173 is
-- the ceiling. The ceiling needs the counter, so they land together.
--
-- Measured against production before any of this was written:
--
--   avatars   1 object    1,655,807 bytes
--   media     4 objects     446,912 bytes
--
-- 2.1 MB total, of which 1.58 MB is a single avatar predating the 2026-08-11
-- downscale — 78% of all stored bytes in one file nobody knew was still there,
-- which is the argument for counting in one line.

-- ============================================================
-- Metering
-- ============================================================
--
-- All three follow orphaned_media_objects: security definer, because
-- storage.objects is not readable by clients and the join lives in SQL;
-- `revoke execute … from public` plus one narrow grant.
--
-- EVERY column reference below is qualified. The one time this repo wrote an
-- unqualified `name` in a storage-related policy it resolved to
-- experiences.name — the trip's title — and the policy silently granted
-- nothing, with no error and no match
-- (see 20260802234808_fix_creator_media_delete_ambiguous_name).

-- One trip's usage. The bucket names objects `<experience_id>/<uuid>.<ext>`,
-- so the first path segment IS the experience id — the same fact the storage
-- policies already authorise on, not a guess about layout.
--
-- Membership is checked INSIDE the function. A definer function never passes
-- through an RLS policy, so this predicate is the entire boundary (F-193); a
-- bare `select` here would let any signed-in user size any trip in the app.
create function public.experience_storage_bytes(p_experience_id uuid)
returns bigint
language plpgsql
security definer set search_path = public
stable
as $$
begin
  if not is_experience_member(p_experience_id) then
    raise exception 'Not a member of that experience';
  end if;

  return coalesce((
    select sum((o.metadata->>'size')::bigint)
    from storage.objects o
    where o.bucket_id = 'media'
      and (storage.foldername(o.name))[1] = p_experience_id::text
  ), 0);
end;
$$;

revoke execute on function public.experience_storage_bytes(uuid) from public, anon;
grant execute on function public.experience_storage_bytes(uuid) to authenticated;

-- The project total, per bucket. A listing no member is entitled to — this is
-- the operator's view of the quota — so service_role only, exactly like
-- orphaned_media_objects.
create function public.project_storage_bytes()
returns table (bucket text, objects bigint, bytes bigint)
language sql
security definer set search_path = public
stable
as $$
  select o.bucket_id::text,
         count(*)::bigint,
         coalesce(sum((o.metadata->>'size')::bigint), 0)::bigint
  from storage.objects o
  group by o.bucket_id
  order by o.bucket_id;
$$;

revoke execute on function public.project_storage_bytes() from public, anon, authenticated;
grant execute on function public.project_storage_bytes() to service_role;

-- Who is using it. Answers "which trip is the quota going to", which is the
-- question that follows the total. service_role only, for the same reason.
create function public.experience_storage_report()
returns table (experience_id uuid, experience_name text, objects bigint, bytes bigint)
language sql
security definer set search_path = public
stable
as $$
  select (storage.foldername(o.name))[1]::uuid,
         e.name,
         count(*)::bigint,
         coalesce(sum((o.metadata->>'size')::bigint), 0)::bigint
  from storage.objects o
  -- left join, not inner: an orphaned folder whose experience is gone is
  -- exactly the case worth seeing in a usage report, and an inner join would
  -- hide it. The sweeper (F-266) is what collects those.
  left join public.experiences e
    on e.id = (storage.foldername(o.name))[1]::uuid
  where o.bucket_id = 'media'
  group by 1, 2
  order by 4 desc;
$$;

revoke execute on function public.experience_storage_report() from public, anon, authenticated;
grant execute on function public.experience_storage_report() to service_role;

-- ============================================================
-- The ceiling (F-173)
-- ============================================================
--
-- 500 MB per experience. The arithmetic, with measured numbers rather than
-- guessed ones:
--
--   a photo          ~194 KB  (175 KB at 1600px + a 19 KB thumbnail)
--   a video          up to 25 MB (the bucket's own file_size_limit)
--   500 MB          ~2,600 photos, or 20 videos
--   a heavy trip     ~280 MB (12 people, a week, ~800 photos + five videos)
--   the free tier    1 GB total
--
-- So an honest group never meets it — a heavy trip leaves 80% headroom — while
-- a runaway retry loop stops at half the tier instead of all of it. Two maxed
-- trips would fill the free tier, which is a signal to upgrade rather than a
-- defect.
--
-- WHERE THIS FIRES, stated plainly because it is a compromise. uploadPhotos
-- writes every object to storage first and inserts the rows in ONE batch at the
-- end (F-167's measured optimisation), so by the time this trigger runs **the
-- bytes are already spent**. Raising here aborts the statement, the whole batch
-- fails, and its objects become orphans.
--
-- That is acceptable for one specific reason: the storage sweeper (F-266)
-- already collects aged orphans on a daily cron, so the waste is bounded and
-- self-healing. The alternative — a usage check inside a storage.objects INSERT
-- policy, which would stop the bytes before they land — was rejected: it runs
-- once per object rather than once per batch, and storage policies are the most
-- bug-prone surface in this schema's history.
--
-- The client checks before uploading, so honest users never reach this. That is
-- courtesy; this is the boundary.
create function public.enforce_experience_storage_cap()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  -- 500 MB. Named, so raising it is a one-line decision rather than an
  -- archaeology exercise.
  max_bytes constant bigint := 524288000;
  used bigint;
begin
  select coalesce(sum((o.metadata->>'size')::bigint), 0) into used
  from storage.objects o
  where o.bucket_id = 'media'
    and (storage.foldername(o.name))[1] = new.experience_id::text;

  if used > max_bytes then
    raise exception 'This trip has reached its % MB storage limit', max_bytes / 1048576
      using errcode = 'disk_full';
  end if;

  return new;
end;
$$;

-- Row-level BEFORE INSERT: the first row that finds the trip over the cap
-- raises, and Postgres aborts the whole statement — which is the behaviour
-- wanted for a batch insert, since half-accepting an upload is worse than
-- refusing it.
create trigger media_enforce_storage_cap
  before insert on media
  for each row execute function public.enforce_experience_storage_cap();
