-- F-138: a whitespace-only display name is accepted end to end.
--
-- Angular's Validators.required passes '   ', the client's .trim() then writes
-- '', and profiles only constrained the *upper* bound (<= 80). The auditor
-- confirmed it by writing '' and reverting. A blank name renders as an empty
-- avatar and an empty row on every surface that shows people — which since
-- F-228 is most of them.
--
-- The client gains a non-blank validator in the same commit. This is the half
-- that is actually enforced: "a rule enforced only in TypeScript is not
-- enforced" (AUDITOR-CONVENTIONS.md).
--
-- ORDER MATTERS HERE, and getting it wrong is a 500 on account creation.
-- handle_new_user is hardened *before* the constraint is added, because a check
-- that fires inside that trigger aborts the auth.users insert it runs on — that
-- is F-161 exactly, measured then, and this migration would reproduce it for
-- any signup whose metadata display_name is blank.

-- 1. Repair any existing blank, using the same fallback the trigger uses.
update public.profiles p
set display_name = u.email
from auth.users u
where u.id = p.id
  and btrim(p.display_name) = ''
  and btrim(coalesce(u.email, '')) <> '';

-- Belt and braces for a row whose auth user has no usable email either. There
-- should be none; leaving one behind would fail the constraint below and take
-- the whole migration with it.
update public.profiles
set display_name = 'trippy user'
where btrim(display_name) = '';

-- 2. Harden the trigger so it can never produce a blank in the first place.
create or replace function handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  -- left(..., 80) because display_name is capped at 80 and neither source is
  -- bounded: an address may be 254 characters, and a direct API signup can send
  -- any metadata it likes. Without it the check fires *inside* this trigger,
  -- aborting the auth.users insert and answering 500 on account creation —
  -- confirmed by execution before it was fixed (F-161). For any value already
  -- within the limit left() is a no-op, so existing behaviour is unchanged.
  --
  -- nullif(btrim(...), '') on each candidate so a whitespace-only metadata
  -- value falls through to the email rather than satisfying coalesce and
  -- landing a blank name (F-138). The literal at the end is unreachable in
  -- practice — auth.users.email is populated for every email signup — and
  -- exists so this can never be the thing that fails a signup.
  insert into public.profiles (id, display_name, avatar_url)
  values (
    new.id,
    left(
      coalesce(
        nullif(btrim(new.raw_user_meta_data ->> 'display_name'), ''),
        nullif(btrim(new.email), ''),
        'trippy user'
      ),
      80
    ),
    new.raw_user_meta_data ->> 'avatar_url'
  );
  return new;
end;
$$;

-- 3. Now the constraint. Named, or db:check-sync cannot see it.
alter table public.profiles
  add constraint profiles_display_name_not_blank check (btrim(display_name) <> '');
