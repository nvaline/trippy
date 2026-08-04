-- F-161: handle_new_user could build a display_name its own table refuses,
-- turning account creation into an opaque 500.
--
-- profiles.display_name is capped at 80 characters. The trigger filled it from
-- coalesce(metadata->>'display_name', new.email) with no bound on either, so
-- any signup whose name or address exceeded 80 characters violated
-- profiles_display_name_length. The check fires inside the trigger, which
-- aborts the auth.users insert, so GoTrue answers 500 and no account is
-- created — on the one flow that has no signed-in user to show an error to.
--
-- Confirmed by execution before this fix (probe:
-- audit/probes/archive/code/2026-08-04-f161-long-email-signup.mjs), against a
-- 94-character address:
--
--   status 500
--   {"code":"23514","message":"new row for relation \"profiles\" violates
--    check constraint \"profiles_display_name_length\""}
--
-- The truncation wraps the whole coalesce rather than just the email. Round 11
-- named only the email fallback, but the metadata branch is unbounded too: the
-- app's signup form caps the field at 80, and a direct API signup does not.
--
-- Note what this does NOT change: left() on a string already within the limit
-- returns it unchanged, so every signup that works today produces a
-- byte-identical display_name. Only the currently-broken case behaves
-- differently — it now succeeds.
--
-- Not addressed here, and adjacent rather than the same bug: an empty-string
-- display_name still passes the length check (F-138), and a raw email as a
-- display name is still shown to every co-member (F-124, closed for app
-- signups by collecting a name at registration).

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  insert into public.profiles (id, display_name, avatar_url)
  values (
    new.id,
    left(coalesce(new.raw_user_meta_data ->> 'display_name', new.email), 80),
    new.raw_user_meta_data ->> 'avatar_url'
  );
  return new;
end;
$$;
