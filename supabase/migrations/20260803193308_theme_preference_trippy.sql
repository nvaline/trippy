-- A fourth theme: "trippy", the app's namesake — psychedelic styling layered
-- on the dark base. Purely additive: existing rows keep light/dark/system.
--
-- The constraint keeps its Postgres-default name (supabase-error.spec.ts
-- asserts against it), but is now declared *named* on both sides so
-- db:check-sync tracks it — the inline unnamed form was invisible to the
-- checker.

alter table public.profiles
  drop constraint profiles_theme_preference_check,
  add constraint profiles_theme_preference_check
    check (theme_preference in ('light', 'dark', 'system', 'trippy'));
