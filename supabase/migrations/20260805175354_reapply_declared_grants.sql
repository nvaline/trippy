-- Re-applies every grant/revoke atom supabase/schema.sql declares, because a
-- restore silently undid them on dev (F-215).
--
-- What happened: `db:restore:rehearse` restores the public schema with
-- `pg_restore --clean --if-exists`, which DROPs and re-CREATEs every table and
-- function. Supabase's ALTER DEFAULT PRIVILEGES then grant ALL on each new
-- object to anon and authenticated. pg_dump's own ACL output is **purely
-- additive** — verified against the dumps in ~/trippy-backups: it emits GRANT
-- statements and not a single REVOKE for public tables — so nothing in the
-- restore can narrow those defaults back down. Every privilege a migration had
-- revoked came back.
--
-- Measured on dev 2026-08-05, after the two rehearsals ran at 15:51 and 15:55
-- UTC: `profiles` had regained table-level SELECT for anon and authenticated
-- (so the three payment handles F-186 scoped were world-readable again),
-- `comments` had regained table-level UPDATE (so the column pinning behind the
-- media/comments edit design was gone), and eight security-definer functions
-- had regained EXECUTE for anon — the F-057 defect, wholesale. The only clean
-- functions were the two created by a migration applied *after* the rehearsals,
-- which is what dated the event.
--
-- Production was NOT affected: the rehearsal only ever writes to dev, and the
-- production dump taken at 17:12 UTC the same day still carries the hardened
-- ACLs. This migration is therefore a no-op there, and is written to be a
-- no-op anywhere it is already correct — every statement below is idempotent
-- and identical to the one in the migration that first introduced it.
--
-- The lasting fix is in scripts/db-restore-rehearse.mjs, which now re-applies
-- these statements after every restore and verifies them; a REAL disaster
-- restore into a fresh project must do the same, or it would rebuild
-- production with all of this hardening silently removed.

-- ---------------------------------------------------------------- tables

-- F-186: the three payment handles carry no select grant; they come back only
-- through payment_handles_for().
revoke select on table public.profiles from anon, authenticated;
grant select (id, display_name, avatar_url, theme_preference, created_at)
  on table public.profiles to authenticated;

-- media/comments UPDATE is pinned by column grant, not by RLS: WITH CHECK sees
-- only the new row and cannot tell which columns moved.
revoke update on table public.media from anon, authenticated;
grant update (caption) on table public.media to authenticated;

revoke update on table public.comments from anon, authenticated;
grant update (body) on table public.comments to authenticated;

-- ---------------------------------------------------------------- functions

-- `from public` alone is NOT enough: Supabase's default privileges give each
-- function an EXPLICIT execute grant to anon, which a revoke from PUBLIC never
-- touches (F-057).
revoke execute on function public.payment_handles_for(uuid[]) from public, anon;
grant execute on function public.payment_handles_for(uuid[]) to authenticated;

revoke execute on function public.set_experience_coordinates(uuid, double precision, double precision) from public, anon;
grant execute on function public.set_experience_coordinates(uuid, double precision, double precision) to authenticated;

revoke execute on function public.join_experience_by_token(text) from public, anon;
grant execute on function public.join_experience_by_token(text) to authenticated;

revoke execute on function public.accept_experience_invite(uuid) from public, anon;
grant execute on function public.accept_experience_invite(uuid) to authenticated;

revoke execute on function public.list_my_experience_invites() from public, anon;
grant execute on function public.list_my_experience_invites() to authenticated;

revoke execute on function public.delete_comment(uuid) from public, anon;
grant execute on function public.delete_comment(uuid) to authenticated;

revoke execute on function public.create_expense(uuid, text, numeric, date, text, jsonb) from public, anon;
grant execute on function public.create_expense(uuid, text, numeric, date, text, jsonb) to authenticated;

revoke execute on function public.mark_split_paid(uuid) from public, anon;
grant execute on function public.mark_split_paid(uuid) to authenticated;

revoke execute on function public.accept_friend_request(uuid) from public, anon;
grant execute on function public.accept_friend_request(uuid) to authenticated;

revoke execute on function public.search_users(text) from public, anon;
grant execute on function public.search_users(text) to authenticated;
