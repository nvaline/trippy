import { ErrorHandler, Injectable, inject } from '@angular/core';
import { ErrorReporter, describeError } from './error-reporter';

/**
 * Backstop for errors nothing else caught.
 *
 * Angular's default ErrorHandler logs to the console and stops there, which
 * meant an unexpected throw anywhere in the app produced no signal at all —
 * the audit's most serious finding (every cold load of an experience page
 * rendering "not found") went unnoticed for exactly that reason.
 *
 * The console line stays for whoever is looking at this browser; the reporter
 * is for everyone who isn't (F-180). provideBrowserGlobalErrorListeners routes
 * window `error` and `unhandledrejection` through here too, so this one method
 * is the funnel for everything except CSP violations, which never surface as
 * errors — ErrorReporter listens for those separately.
 */
@Injectable()
export class AppErrorHandler implements ErrorHandler {
  private readonly reporter = inject(ErrorReporter);

  handleError(error: unknown): void {
    console.error('[trippy] Unhandled error:', error);
    const { message, detail } = describeError(error);
    this.reporter.report('error', message, detail);
  }
}
