-- Username: a unique, public, guessable-by-design identifier.
--
-- trippy identified people by `display_name`, which is not unique, and looked
-- them up by email — which is why `search_users` had to match an address and
-- carried an oracle residual in ACCEPTED.md. A username fixes both: it is safe
-- to guess at, because it is public by design.
--
-- Phase 1 of two. This is the identifier only; signing in with it needs a
-- server tier (GoTrue's password grant takes email or phone, never a username)
-- and lands separately.
--
-- ORDER MATTERS. The column arrives nullable, is backfilled, and only then
-- gains its constraints and NOT NULL — a constraint added first would reject
-- every existing row.

-- 1. Reserved handles. One definition, used by both the check constraint and
--    the derivation below, so the two cannot disagree about what is allowed.
--    IMMUTABLE because a CHECK constraint may only call immutable functions.
--
--    Note the standing caveat of a function in a CHECK: Postgres does not
--    re-validate existing rows when the function changes. Adding a name here
--    later does not evict whoever already holds it.
create function public.username_is_reserved(candidate text)
returns boolean
language sql
immutable
set search_path = public
as $$
  select lower(btrim(coalesce(candidate, ''))) = any (array[
    'admin', 'administrator', 'root', 'support', 'help', 'staff', 'system',
    'trippy', 'official', 'security', 'moderator'
  ]);
$$;

-- 2. Derive a free username from whatever we have.
--
--    Used by the backfill below AND by handle_new_user, which is the reason it
--    resolves collisions by suffixing rather than raising: a unique violation
--    inside that trigger aborts the auth.users insert and answers 500 on
--    account creation. That is F-161, measured, and it is why F-235
--    deliberately added no constraint to the same trigger. This function must
--    always return *something* free.
create function public.username_from(candidate text, seed text)
returns text
language plpgsql
set search_path = public
as $$
declare
  base text;
  attempt text;
  n integer := 1;
begin
  -- display_name first (F-235 already stripped addresses out of it), then the
  -- email local part, then a constant that is never blank.
  base := lower(coalesce(nullif(btrim(candidate), ''), nullif(btrim(seed), ''), 'tripper'));
  base := split_part(base, '@', 1);
  base := regexp_replace(base, '[^a-z0-9_]', '', 'g');
  base := left(base, 30);
  -- The floor is 3 characters; a name that slugifies to "" or "jo" still has
  -- to produce something legal.
  if char_length(base) < 3 then
    base := rpad(nullif(base, ''), 3, '0');
    base := coalesce(base, 'tripper');
  end if;

  attempt := base;
  while public.username_is_reserved(attempt)
     or exists (select 1 from public.profiles where lower(username) = attempt)
  loop
    n := n + 1;
    -- Trim the base rather than the suffix, so the result stays within 30.
    attempt := left(base, 30 - char_length(n::text)) || n::text;
  end loop;

  return attempt;
end;
$$;

-- Callable by the trigger and the migration, by nobody else: it reads the whole
-- profiles table to find a free name, and no client needs that.
revoke execute on function public.username_from(text, text) from public, anon, authenticated;

-- 3. The column, nullable for exactly as long as the backfill takes.
alter table public.profiles add column username text;

-- 4. Backfill. Row by row, because each derivation must see the ones already
--    written — a set-based update would hand the same name to two people.
do $$
declare
  row_id uuid;
  row_name text;
  row_email text;
begin
  for row_id, row_name, row_email in
    select p.id, p.display_name, u.email
    from public.profiles p
    left join auth.users u on u.id = p.id
    where p.username is null
    order by p.created_at
  loop
    update public.profiles
    set username = public.username_from(row_name, row_email)
    where id = row_id;
  end loop;
end;
$$;

-- 5. Now the rules. Lowercase-only, so the stored form IS the canonical form
--    and no surface has to remember to fold case before displaying it.
alter table public.profiles
  add constraint profiles_username_format
  check (username ~ '^[a-z0-9_]{3,30}$' and not public.username_is_reserved(username));

-- Case-insensitive uniqueness without pulling in the citext extension. Named,
-- or db:check-sync cannot see it.
create unique index profiles_username_key on public.profiles (lower(username));

alter table public.profiles alter column username set not null;

-- 6. Readable, or nothing can render it. The select grant is column-level
--    since F-186; a column missing from it is invisible rather than denied.
--    UPDATE is table-wide and untouched, so the owner sets their own username
--    under the existing "users manage their own profile" policy.
grant select (username) on table public.profiles to authenticated;

-- 7. Every new account gets one, and this trigger still cannot fail.
create or replace function handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  resolved_display_name text;
begin
  -- Both candidates go through display_name_from, not just the email: a direct
  -- API signup can put an address in raw_user_meta_data.display_name, and that
  -- used to be stored verbatim (F-235).
  --
  -- nullif(..., '') on each candidate so a whitespace-only metadata value falls
  -- through rather than satisfying coalesce and landing a blank name (F-138).
  -- The literal at the end is unreachable in practice — auth.users.email is
  -- populated for every email signup — and exists so this can never be the
  -- thing that fails a signup.
  resolved_display_name := coalesce(
    nullif(public.display_name_from(new.raw_user_meta_data ->> 'display_name'), ''),
    nullif(public.display_name_from(new.email), ''),
    'trippy user'
  );

  -- Derived, never taken from user input: username_from always returns a free
  -- name, and a name the user typed could silently become "dana2" here with no
  -- way to tell them. They choose theirs in the profile editor, where a
  -- collision is a visible, correctable error.
  insert into public.profiles (id, display_name, username, avatar_url)
  values (
    new.id,
    resolved_display_name,
    public.username_from(resolved_display_name, new.email),
    new.raw_user_meta_data ->> 'avatar_url'
  );
  return new;
end;
$$;

-- 8. Find someone by their handle, not by their address.
--
--    The exact match stays, for the reason ACCEPTED.md gives: a partial or
--    name-based search turns this into a directory to browse. What changes is
--    what is being matched. Guessing a username reveals that a public handle is
--    taken; guessing an address revealed that a private address is registered,
--    which is the residual that entry recorded and this retires.
--
--    It no longer reads auth.users at all. SECURITY DEFINER is kept so the
--    function does not depend on the caller's column grants.
create or replace function public.search_users(p_query text)
returns table (id uuid, display_name text, avatar_url text)
language sql
security definer set search_path = public
as $$
  select p.id, p.display_name, p.avatar_url
  from public.profiles p
  where lower(p.username) = lower(btrim(p_query))
    and p.id <> auth.uid()
  limit 1;
$$;
