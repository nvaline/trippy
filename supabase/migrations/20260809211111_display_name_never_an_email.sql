-- F-235 / F-124: the user directory stops handing out email addresses.
--
-- `profiles` is readable by every authenticated user, and `display_name` could
-- hold a raw address — so `select id, display_name, created_at from profiles`
-- handed any signed-in account the headcount, the signup times, and a set of
-- real email addresses. Round 24 measured 5 of 12 dev rows as whole addresses.
--
-- The fix is the *data*, not the policy. ACCEPTED.md's `profiles` entry explains
-- why row-scoping is the wrong lever: "which profiles may I see" has an honestly
-- broad answer — member lists, the friends graph and search all read display
-- names app-wide — and scoping it needs a recursive policy across three tables.
-- F-186 already moved the payment handles out of the column grant. What changes
-- here is not who may read the column but what the column contains.
--
-- Note where the addresses came from: this trigger's own fallback, and F-138's
-- repair (`20260807202809`), which filled blank names with `u.email` — the right
-- call for the finding in front of it, and a source of this one.
--
-- Deliberately NOT added: a check constraint forbidding an address. It would
-- fire inside handle_new_user for any signup the sanitiser somehow missed, and
-- that aborts the auth.users insert and answers 500 on account creation — F-161,
-- measured. A user who types their own address into the profile editor is also
-- making a choice the app is not making for them.

-- 1. One definition of "a name, not an address", used by both the trigger and
--    the backfill below so the two cannot drift.
--
--    The pattern is `presentableName()`'s from src/app/dashboard/experience.ts,
--    character for character: only a value that is a whole address and nothing
--    else is reduced. "@ada" and "Ada @ Work" are names and are left alone.
--    Postgres ARE expands \s inside a bracket expression, so [^\s@] means what
--    it means in JavaScript.
--
--    left(..., 80) is kept here rather than at the call sites: display_name is
--    capped at 80, an address may be 254 characters, and a direct API signup can
--    send any metadata it likes (F-161).
create or replace function public.display_name_from(candidate text)
returns text
language sql
immutable
set search_path = public
as $$
  select left(
    case
      when btrim(candidate) ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$'
        then split_part(btrim(candidate), '@', 1)
      else btrim(candidate)
    end,
    80
  );
$$;

-- 2. The trigger. Both candidates go through it, not just the email: a direct
--    API signup can put an address in raw_user_meta_data.display_name, and that
--    was stored verbatim.
create or replace function handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  -- nullif(..., '') on each candidate so a whitespace-only metadata value falls
  -- through rather than satisfying coalesce and landing a blank name (F-138).
  -- display_name_from btrims and bounds, so the left(..., 80) that used to sit
  -- here lives inside it now. The literal at the end is unreachable in practice
  -- — auth.users.email is populated for every email signup — and exists so this
  -- can never be the thing that fails a signup.
  insert into public.profiles (id, display_name, avatar_url)
  values (
    new.id,
    coalesce(
      nullif(public.display_name_from(new.raw_user_meta_data ->> 'display_name'), ''),
      nullif(public.display_name_from(new.email), ''),
      'trippy user'
    ),
    new.raw_user_meta_data ->> 'avatar_url'
  );
  return new;
end;
$$;

-- 3. The rows already carrying an address. Non-empty by construction — the
--    pattern requires at least one character before the @ — so
--    profiles_display_name_not_blank (F-138) cannot fire.
--
--    Collisions are fine and are the reason this change is small: display_name
--    has no uniqueness constraint, so two people whose addresses share a local
--    part both become "dana". A username column is where that stops being free.
update public.profiles
set display_name = public.display_name_from(display_name)
where btrim(display_name) ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$';
