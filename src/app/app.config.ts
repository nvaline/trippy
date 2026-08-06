import {
  ApplicationConfig,
  ErrorHandler,
  inject,
  provideBrowserGlobalErrorListeners,
  provideZoneChangeDetection,
} from '@angular/core';
import { provideRouter, withNavigationErrorHandler } from '@angular/router';

import { routes } from './app.routes';
import { AppErrorHandler } from './core/app-error-handler';
import {
  browserRecoveryEnvironment,
  recoverFromStaleDeploy,
} from './core/stale-deploy-recovery';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideZoneChangeDetection({ eventCoalescing: true }),
    provideRouter(
      routes,
      // F-181: a deploy invalidates the chunk names an already-open tab holds,
      // and the SPA fallback answers with HTML, so the navigation dies with no
      // visible effect. Re-enter at the attempted URL to pick up the new
      // index.html. Anything that isn't a stale chunk is reported rather than
      // swallowed — a navigation error was previously silent either way.
      withNavigationErrorHandler((navigationError) => {
        const errorHandler = inject(ErrorHandler);
        const recovered = recoverFromStaleDeploy(
          navigationError.error,
          navigationError.url,
          browserRecoveryEnvironment(),
        );
        if (!recovered) {
          errorHandler.handleError(navigationError.error);
        }
      }),
    ),
    { provide: ErrorHandler, useClass: AppErrorHandler },
  ],
};
