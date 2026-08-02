import { ErrorHandler, Injectable } from '@angular/core';

/**
 * Backstop for errors nothing else caught.
 *
 * Angular's default ErrorHandler logs to the console and stops there, which
 * meant an unexpected throw anywhere in the app produced no signal at all —
 * the audit's most serious finding (every cold load of an experience page
 * rendering "not found") went unnoticed for exactly that reason.
 *
 * This is deliberately still console-only, because there is no error
 * monitoring service wired up yet. What it adds is a single named place to
 * send errors once there is one — swap the console call for the reporter and
 * every unhandled error in the app starts arriving somewhere, with no other
 * changes.
 */
@Injectable()
export class AppErrorHandler implements ErrorHandler {
  handleError(error: unknown): void {
    // eslint-disable-next-line no-console
    console.error('[trippy] Unhandled error:', error);
  }
}
