// Development environment — a SEPARATE Supabase project from production.
//
// Swapped in for environment.ts by the `development` build configuration in
// angular.json, which is what `ng serve` uses. Until this split existed, both
// files pointed at the same project, so every experience created while
// developing and every migration tried out landed in production data.
//
// Its auth users are separate: an account here is independent of any
// production account, and dev has email confirmation off so signup completes
// without an inbox.
export const environment = {
  production: false,
  supabaseUrl: 'https://iyajwrexifaeqqnkepvy.supabase.co',
  // Project Settings -> API Keys -> "publishable" key (new-style sb_publishable_... key,
  // replaces the legacy anon/JWT key). Safe to expose client-side; RLS enforces access.
  supabasePublishableKey: 'sb_publishable_rEN6iJin-cezdCfn705_8A_Z5iXShzT',
  // WP-A2 web push: the VAPID public half, per project like the key above —
  // subscribe() is called from the page, so this ships in the bundle by
  // design. The private half lives only in the push-sender's function
  // secrets (and .env.audit); a pair generated 2026-08-15.
  vapidPublicKey: 'BG1iBS9UXxcVzTAPP_PPc4Bij7OTkhHhZfW00YBLgtCM5FwXN1f7CDQrkc7fUA2v5sl8wNxEX19AGCkchtEmeJw',
  // WP-A5 version lever (AS-23). Null on the WEB build, which is never gated —
  // it always deploys with the database. WP-A3's Capacitor build sets all
  // three: the platform, the build number baked into the binary, and the store
  // listing URL the forced-upgrade screen sends people to. Typed via `as` so
  // the property carries the union even while the value is null (a bare `null`
  // would type it `null` and break the native code paths).
  nativeBuild: null as number | null,
  nativePlatform: null as 'ios' | 'android' | null,
  storeListingUrl: null as string | null,
};
