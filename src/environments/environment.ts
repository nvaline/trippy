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
};
