import {
  ApplicationConfig,
  ErrorHandler,
  inject,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
  provideZoneChangeDetection,
} from '@angular/core';
import { provideRouter } from '@angular/router';

import { routes } from './app.routes';
import { AppErrorHandler } from './core/app-error-handler';
import { ErrorReporter } from './core/error-reporter';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideZoneChangeDetection({ eventCoalescing: true }),
    provideRouter(routes),
    { provide: ErrorHandler, useClass: AppErrorHandler },
    // CSP violations don't throw, so the ErrorHandler funnel never sees them;
    // the listener has to exist before the first one fires (F-180).
    provideAppInitializer(() => {
      inject(ErrorReporter).installGlobalListeners();
    }),
  ],
};
