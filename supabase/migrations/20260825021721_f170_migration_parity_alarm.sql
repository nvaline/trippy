-- F-170: something finally ENFORCES migration parity.
--
-- The live half of F-170 has been closed for weeks; what stayed open is the
-- structural half, in the finding's own words: "nothing *enforces* parity, the
-- client deploys itself from `main` while migrations go by hand, and every
-- migration is forward-only."
--
-- `db:check-parity` measures it correctly and cannot run unattended, because it
-- needs both database passwords (F-178's wall). Twice this week the drift was
-- real and was visible only because somebody ran the command by hand.
--
-- ## Why an anon-executable function rather than DB passwords in CI
--
-- The obvious fix is a GitHub secret and a scheduled `db:check-parity`. That
-- puts a full-access production database password into Actions, where a
-- compromised workflow or a malicious dependency script would reach it — the
-- exact class this repo has spent real effort avoiding (`--ignore-scripts`,
-- `persist-credentials: false`, the move off legacy JWT keys, all of F-191).
--
-- So this follows the pattern the repo already chose three times for the same
-- problem: a `security definer` function returning a COUNT, executable by anon,
-- read by `uptime.yml` with the publishable key that already ships in the
-- client bundle. `recent_client_report_count`, `hours_since_last_backup` and
-- `stalled_push_count` are the first three; this is the **FOURTH deliberate
-- anon-EXECUTE exception**, and it has an `ACCEPTED.md` entry with a scope line
-- like the others.
--
-- ## Why it takes the versions rather than listing them
--
-- The caller passes the versions it already holds and gets back two counts. It
-- never enumerates anything, so an anonymous caller learns strictly less than
-- "how many migrations exist" — only how a list they already had compares.
--
--   missing  the caller's versions this database has NOT applied. Production
--            behind the repo: the dangerous direction, because the client that
--            needs them may already be deployed from `main`.
--   unknown  versions applied here that the caller did not name. SQL applied by
--            hand — the F-176/F-177 shape, which `db:status` cannot see either,
--            and which cost real time to diagnose when it happened.
--
-- The cap is not decoration. This is anon-callable, and the comparison is
-- O(caller's list x applied), so an unbounded array is a cheap way to burn
-- database CPU — F-296/F-173's lesson applied before it is needed rather than
-- after.

create function public.migration_gap(p_versions text[])
returns json
language plpgsql
security definer set search_path = public
stable
as $$
declare
  v_count integer := coalesce(array_length(p_versions, 1), 0);
begin
  if v_count > 1000 then
    raise exception 'too many versions (% supplied, 1000 max)', v_count;
  end if;

  return json_build_object(
    'missing', (
      select count(*)::integer
      from unnest(p_versions) as supplied(version)
      where not exists (
        select 1
        from supabase_migrations.schema_migrations applied
        where applied.version = supplied.version
      )
    ),
    'unknown', (
      select count(*)::integer
      from supabase_migrations.schema_migrations applied
      where not (applied.version = any (p_versions))
    )
  );
end;
$$;

revoke execute on function public.migration_gap(text[]) from public;
grant execute on function public.migration_gap(text[]) to anon, authenticated;
