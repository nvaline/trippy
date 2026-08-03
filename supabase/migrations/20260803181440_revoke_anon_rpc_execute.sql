-- F-057: revoke anon's EXECUTE on every client-callable RPC.
--
-- Every function here shipped with `revoke execute ... from public` + `grant
-- execute ... to authenticated`, believing that pair excluded unauthenticated
-- callers. It does not: Supabase's bootstrap runs `alter default privileges in
-- schema public grant all on functions to postgres, anon, authenticated,
-- service_role`, so each function was born with an EXPLICIT grant to anon,
-- and revoking from PUBLIC removes only the implicit one. Probed round 4: all
-- seven RPCs ran their bodies for the anonymous client.
--
-- No exploit existed — every function re-checks auth.uid() internally, and
-- those guards stay. This is the outer layer the schema always claimed to
-- have. Deliberately NOT done by altering the default privileges themselves:
-- these seven explicit revokes are auditable and scoped, while rewiring
-- schema-wide defaults risks Supabase-managed behaviour for marginal gain.
-- The cost is that every FUTURE function must revoke from both public and
-- anon — the reference pattern in schema.sql says so where the next RPC will
-- be copied from.

revoke execute on function public.delete_comment(uuid) from anon;
revoke execute on function public.create_expense(uuid, text, numeric, date, text, jsonb) from anon;
revoke execute on function public.mark_split_paid(uuid) from anon;
revoke execute on function public.join_experience_by_token(text) from anon;
revoke execute on function public.set_experience_coordinates(uuid, double precision, double precision) from anon;
revoke execute on function public.accept_friend_request(uuid) from anon;
revoke execute on function public.search_users(text) from anon;
