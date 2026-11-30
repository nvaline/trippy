import {
  ApplicationConfig,
  ErrorHandler,
  inject,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
  provideZoneChangeDetection,
} from '@angular/core';
import { provideRouter, withNavigationErrorHandler } from '@angular/router';

import { routes } from './app.routes';
import { AppErrorHandler } from './core/app-error-handler';
import { ErrorReporter } from './core/error-reporter';
import { PushService } from './core/push.service';
import { VersionGateService } from './core/version-gate.service';
import { staleChunkNavigationErrorHandler } from './core/stale-chunk-recovery';
import { SignupAvailability, readSignupsOpen } from './core/signup-availability';
import { environment } from '../environments/environment';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideZoneChangeDetection({ eventCoalescing: true }),
    // Every route is lazy, so a deploy strands the chunk names an open tab
    // still asks for and the router rejects the navigation in silence — the
    // user clicks and nothing moves (F-181). The handler reloads into the URL
    // they asked for, and only for that error; returning nothing leaves every
    // other navigation error on its existing path to AppErrorHandler.
    provideRouter(routes, withNavigationErrorHandler(staleChunkNavigationErrorHandler)),
    { provide: ErrorHandler, useClass: AppErrorHandler },
    // CSP violations don't throw, so the ErrorHandler funnel never sees them;
    // the listener has to exist before the first one fires (F-180).
    provideAppInitializer(() => {
      inject(ErrorReporter).installGlobalListeners();
    }),
    // WP-A2: register the push service worker and reconcile an
    // already-granted subscription with the registry. Fire-and-forget — the
    // service swallows every failure, because boot must never fail (or wait)
    // over an enhancement. This is the app's FIRST service worker, ending
    // F-249's deliberate abstention: sw.js carries push handlers and no fetch
    // handler at all, so the F-181/caching invariants that abstention
    // protected hold by construction.
    provideAppInitializer(() => {
      void inject(PushService).initialize();
    }),
    // WP-A5: ask the database whether this native build is too old. Web builds
    // return immediately (never gated). Fire-and-forget, NOT awaited — a
    // too-old native client renders for one beat and is then covered by the
    // forced-upgrade overlay, rather than hanging boot on a DB round trip.
    provideAppInitializer(() => {
      void inject(VersionGateService).check();
    }),
    // Portfolio mode: are new accounts open? Read from GoTrue's live
    // `disable_signup`, so re-opening is a dashboard toggle with no deploy.
    // Fire-and-forget and fails open — see signup-availability.ts.
    provideAppInitializer(() => {
      const availability = inject(SignupAvailability);
      void readSignupsOpen(environment.supabaseUrl, environment.supabasePublishableKey).then((open) =>
        availability.set(open),
      );
    }),
  ],
};
