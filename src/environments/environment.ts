export const environment = {
  production: true,
  supabaseUrl: 'https://mbbgexgpxcljjukjkgav.supabase.co',
  // Project Settings -> API Keys -> "publishable" key (new-style sb_publishable_... key,
  // replaces the legacy anon/JWT key). Safe to expose client-side; RLS enforces access.
  supabasePublishableKey: 'sb_publishable_8fMvSPx1myYVRW7nF7M5Sw_x_--TAWO',
  // WP-A2 web push: the VAPID public half, per project like the key above —
  // subscribe() is called from the page, so this ships in the bundle by
  // design. The private half lives only in the push-sender's function
  // secrets (and .env.audit); a pair generated 2026-08-15.
  vapidPublicKey: 'BC385MFLwmHd6lDasXXTO_Eh-x4Kr-nE55EPIM3-z7EfP1qNkOf3wBEJsAgb_IfWV3CFHkbnvKEg36QFXUneCL0',
  // WP-A5 version lever (AS-23). Null on the WEB build, which is never gated —
  // it always deploys with the database. WP-A3's Capacitor build sets all
  // three: the platform, the build number baked into the binary, and the store
  // listing URL the forced-upgrade screen sends people to. Typed via `as` so
  // the property carries the union even while the value is null.
  nativeBuild: null as number | null,
  nativePlatform: null as 'ios' | 'android' | null,
  storeListingUrl: null as string | null,
};
