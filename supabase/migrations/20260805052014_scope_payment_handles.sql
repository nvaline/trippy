-- F-186 (HIGH): every signed-in user could read every other user's Venmo,
-- Cash App and PayPal handles.
--
-- `profiles for select using (true)` was a deliberate tradeoff recorded in
-- ACCEPTED.md, taken when the table held only display-facing columns and the
-- project had no public signups. Both of that entry's own revisit conditions
-- have since fired: payment handles shipped 2026-08-03, and production opened
-- signups 2026-08-04. The tradeoff is not being re-litigated — its stated
-- preconditions expired.
--
-- Fixed by column, not by row. Restricting rows would have to answer "which
-- profiles may I see", and the honest answer is broad: member lists, the
-- friends graph and search all legitimately read display names across the
-- app. Only the three handles are sensitive, so only they move.
--
-- What this does NOT fix: display_name and avatar_url remain readable by any
-- authenticated user, so the directory is still enumerable (F-192, F-193).
-- That is a separate decision about the friends and search features, and
-- pretending otherwise by half-restricting rows here would break them while
-- leaving the enumeration intact.

revoke select on table public.profiles from anon, authenticated;

grant select (id, display_name, avatar_url, theme_preference, created_at)
  on table public.profiles to authenticated;

-- The two screens that legitimately need a handle are settle-up (a payee you
-- share an experience with) and your own profile form. Both go through here.
--
-- security definer because the caller no longer holds column select. It
-- re-checks authorization in its own body rather than relying on the
-- privilege system: rows come back only for yourself, or for someone you
-- currently share an experience with. `set search_path` so an unqualified
-- reference cannot be hijacked by a caller-controlled path.
--
-- Current co-membership, not past: a handle stops being visible the moment
-- you leave the experience that made it visible. Same rule as F-064.
create or replace function public.payment_handles_for(user_ids uuid[])
returns table (id uuid, venmo_handle text, cashapp_handle text, paypal_handle text)
language sql
security definer set search_path = public
stable
as $$
  select p.id, p.venmo_handle, p.cashapp_handle, p.paypal_handle
  from profiles p
  where p.id = any(user_ids)
    and (
      p.id = auth.uid()
      or exists (
        select 1
        from experience_members mine
        join experience_members theirs on theirs.experience_id = mine.experience_id
        where mine.user_id = auth.uid()
          and theirs.user_id = p.id
      )
    );
$$;

-- Both revoked: `public` does not cover the explicit grant Supabase's default
-- privileges hand `anon`, and a definer function left executable by anon runs
-- its body for unauthenticated callers (F-057).
revoke execute on function public.payment_handles_for(uuid[]) from public, anon;
grant execute on function public.payment_handles_for(uuid[]) to authenticated;
