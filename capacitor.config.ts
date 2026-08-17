// Capacitor shell config (WP-A3 / AS-22).
//
// Deliberately NO `import type { CapacitorConfig } from '@capacitor/cli'` and no
// @capacitor/* npm deps yet: `@capacitor/cli` drags a vulnerable `uuid` (via
// `xcode`) that CI's `npm audit --audit-level=moderate` rejects, and nothing in
// this repo needs those packages until the Mac actually runs `cap` (Group B).
// The CLI reads this file structurally, so the plain object below is enough;
// Group B adds `@capacitor/core` + `@capacitor/cli` (with a `uuid` override)
// and the type annotation, tested there against real `cap` commands.
//
// `appId` is IMMUTABLE after the first store release — aligned with the Play
// road's `applicationId` so both stores share one identity. `webDir` is the
// Angular production output; `build:ios` runs `ng build`, injects the CSP meta
// (scripts/inject-csp-meta.mjs, AS-21), then `cap sync`.
//
// No `server.hostname` / `iosScheme` override: we took auth-fork Option A
// (AuthService pins email links to the web origin when native), so the shell
// keeps Capacitor's default `capacitor://localhost` origin and the production
// Redirect-URL allow-list is untouched.
//
// This file is not part of the Angular app build (tsconfig.app / ng lint cover
// src/ only).
const config = {
  appId: 'net.itrippy.app',
  appName: 'trippy',
  webDir: 'dist/trippy/browser',
};

export default config;
