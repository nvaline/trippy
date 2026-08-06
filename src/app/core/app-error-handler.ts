import { ErrorHandler, Injectable, inject } from '@angular/core';

import { ErrorReporter } from './error-reporter';

/**
 * Backstop for errors nothing else caught.
 *
 * Angular's default ErrorHandler logs to the console and stops there, which
 * meant an unexpected throw anywhere in the app produced no signal at all —
 * the audit's most serious finding (every cold load of an experience page
 * rendering "not found") went unnoticed for exactly that reason.
 *
 * As of F-180 the console log is joined by a report to `/api/report`, so an
 * error on someone else's device is visible to us and not only to them. The
 * console call stays: it is the only channel during development, where the
 * reporter deliberately stays quiet.
 */
@Injectable()
export class AppErrorHandler implements ErrorHandler {
  private readonly reporter = inject(ErrorReporter);

  handleError(error: unknown): void {
    console.error('[trippy] Unhandled error:', error);

    // Reporting must never be able to mask the error it is reporting.
    try {
      this.reporter.report(error);
    } catch {
      // Swallowed on purpose — see ErrorReporter.report.
    }
  }
}
