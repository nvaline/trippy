-- Real names in, username out.
--
-- Direction changed the same day `20260809215419` landed: the username is not
-- becoming a sign-in credential and plays no role in the app, so it is removed
-- rather than left as a not-null unique column nobody can see or set. What
-- replaces it is different in kind — a first and last name, required, and
-- **private**.
--
-- What this costs, recorded because a later reader will otherwise wonder why
-- the search went backwards: matching a username retired ACCEPTED.md's
-- `search_users` oracle residual, because a public handle is safe to guess at.
-- Returning to an exact **email** match REOPENS it — guessing an address again
-- reveals whether it is registered. That is a known, accepted tradeoff again,
-- not an oversight.
--
-- Note for a production catch-up: this database never received `20260809215419`
-- if it is production, so it will apply the add and this drop back to back and
-- see only the net effect. That is forward-only history working as intended.

-- 1. Search goes back to an exact email match. Recreated BEFORE the column is
--    dropped: SQL function bodies are not dependency-tracked, so dropping the
--    column first would leave this function broken until something called it.
--    `normalize_search_email()` was never dropped, so nothing needs recreating.
create or replace function public.search_users(p_query text)
returns table (id uuid, display_name text, avatar_url text)
language sql
security definer set search_path = public
as $$
  select p.id, p.display_name, p.avatar_url
  from auth.users u
  join public.profiles p on p.id = u.id
  where public.normalize_search_email(u.email) = public.normalize_search_email(p_query)
    and u.id <> auth.uid()
  limit 1;
$$;

-- 2. The names, nullable for exactly as long as the backfill takes.
alter table public.profiles add column first_name text;
alter table public.profiles add column last_name text;

-- 3. Backfill by splitting the display name.
--
--    A single-token display name — "Dana" — has no surname to give, and the
--    empty string is the honest answer. Inventing one would assert something
--    about a real person they never said. This is why `last_name` gets no
--    non-blank check below: the database tolerates the history, and the *forms*
--    are where "required" is enforced from here on.
update public.profiles
set first_name = left(split_part(btrim(display_name), ' ', 1), 80),
    last_name = left(
      case
        when position(' ' in btrim(display_name)) = 0 then ''
        else btrim(substring(btrim(display_name) from position(' ' in btrim(display_name)) + 1))
      end,
      80
    )
where first_name is null;

-- 4. The rules. first_name is non-blank because display_name is (F-138), so the
--    first token of it can never be empty.
alter table public.profiles
  add constraint profiles_first_name_length check (char_length(first_name) <= 80);
alter table public.profiles
  add constraint profiles_first_name_not_blank check (btrim(first_name) <> '');
alter table public.profiles
  add constraint profiles_last_name_length check (char_length(last_name) <= 80);

alter table public.profiles alter column first_name set not null;
alter table public.profiles alter column last_name set not null;

-- 5. Deliberately NOT added to the select grant.
--
--    A real name is not display-facing, which is the exact revisit condition
--    ACCEPTED.md's `profiles` entry names, and the answer is the one F-186
--    established for the payment handles: a column-level grant, not a policy
--    change. Other members see `display_name`. A column missing from the grant
--    is invisible rather than denied, which is the whole mechanism.
--
--    Simpler than payment_handles_for() because there is no co-member case:
--    the answer is "you, or nobody".
create function public.own_profile_names()
returns table (first_name text, last_name text)
language sql
security definer set search_path = public
stable
as $$
  select p.first_name, p.last_name
  from profiles p
  where p.id = auth.uid();
$$;

revoke execute on function public.own_profile_names() from public, anon;
grant execute on function public.own_profile_names() to authenticated;

-- 6. The trigger: no username, and now the names. It still cannot raise —
--    a check firing inside it aborts the auth.users insert and answers 500 on
--    account creation (F-161) — so every branch below yields a value.
create or replace function handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  resolved_display_name text;
  resolved_first_name text;
  resolved_last_name text;
begin
  -- Both candidates go through display_name_from, not just the email: a direct
  -- API signup can put an address in raw_user_meta_data.display_name, and that
  -- used to be stored verbatim (F-235).
  resolved_display_name := coalesce(
    nullif(public.display_name_from(new.raw_user_meta_data ->> 'display_name'), ''),
    nullif(public.display_name_from(new.email), ''),
    'trippy user'
  );

  -- Signup sends these; a direct API signup may not, so they fall back to
  -- splitting the display name exactly as the backfill above did.
  resolved_first_name := nullif(btrim(new.raw_user_meta_data ->> 'first_name'), '');
  resolved_last_name := btrim(coalesce(new.raw_user_meta_data ->> 'last_name', ''));

  if resolved_first_name is null then
    resolved_first_name := split_part(resolved_display_name, ' ', 1);
    resolved_last_name := case
      when position(' ' in resolved_display_name) = 0 then ''
      else btrim(substring(resolved_display_name from position(' ' in resolved_display_name) + 1))
    end;
  end if;

  insert into public.profiles (id, display_name, first_name, last_name, avatar_url)
  values (
    new.id,
    resolved_display_name,
    left(resolved_first_name, 80),
    left(resolved_last_name, 80),
    new.raw_user_meta_data ->> 'avatar_url'
  );
  return new;
end;
$$;

-- 7. The username, gone.
--
--    The CONSTRAINT is dropped explicitly. Postgres would take it with the
--    column, but `db:check-sync` compares declared atoms across the two files
--    and cannot model an implicit drop, so an implicit one shows up forever as
--    "missing from schema.sql". Being explicit states the intent besides.
--
--    The column GRANT is *not* revoked explicitly, and deliberately: a revoke
--    of a column that no longer exists is a line `schema.sql` could never
--    honestly carry. `check-schema-sync.mjs` learned to retire a dropped
--    column's grant atoms instead — the same treatment it already gave a
--    dropped function, for the same reason.
alter table public.profiles drop constraint profiles_username_format;
drop index if exists public.profiles_username_key;
alter table public.profiles drop column username;

-- Only now: the reserved-name function was referenced by the constraint above.
drop function if exists public.username_from(text, text);
drop function if exists public.username_is_reserved(text);
