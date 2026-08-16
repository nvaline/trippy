import type { CapacitorConfig } from '@capacitor/cli';

/**
 * Capacitor shell config (WP-A3 / AS-22).
 *
 * `appId` is IMMUTABLE after the first store release — align it with the Play
 * road's `applicationId` so both stores share one identity. `webDir` is the
 * Angular production output; `build:ios` runs `ng build`, injects the CSP meta
 * (scripts/inject-csp-meta.mjs, AS-21), then `cap sync` copies dist into ios/.
 *
 * No `server.hostname` / `iosScheme` override: we took auth-fork Option A
 * (AuthService pins email links to the web origin when native), so the shell
 * keeps Capacitor's default `capacitor://localhost` origin and the production
 * Redirect-URL allow-list is untouched. If a device spike ever forces Option B,
 * the server block is added here and `app.itrippy.net/**` joins both projects'
 * allow-lists (docs/ios-technical-plan.md).
 *
 * This file is read by the Capacitor CLI on the Mac; it is not part of the
 * Angular app build (tsconfig.app / ng lint cover src/ only).
 */
const config: CapacitorConfig = {
  appId: 'net.itrippy.app',
  appName: 'trippy',
  webDir: 'dist/trippy/browser',
};

export default config;
