// Development environment — a SEPARATE Supabase project from production.
//
// Swapped in for environment.ts by the `development` build configuration in
// angular.json, which is what `ng serve` uses. Until this split existed, both
// files pointed at the same project, so every experience created while
// developing and every migration tried out landed in production data.
//
// Its auth users are separate: signing in here means a magic link to the dev
// project, independent of any production account.
export const environment = {
  production: false,
  supabaseUrl: 'https://iyajwrexifaeqqnkepvy.supabase.co',
  // Project Settings -> API Keys -> "publishable" key (new-style sb_publishable_... key,
  // replaces the legacy anon/JWT key). Safe to expose client-side; RLS enforces access.
  supabasePublishableKey: 'sb_publishable_rEN6iJin-cezdCfn705_8A_Z5iXShzT',
};
