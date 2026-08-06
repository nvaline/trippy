import { Injectable } from '@angular/core';

import { environment } from '../../environments/environment';

/**
 * F-180, client half. Turns an unhandled error into something that leaves the
 * device, without turning the error channel into a data leak.
 *
 * The sanitising here is the load-bearing part, not the transport. This app
 * receives Supabase auth tokens in the URL **fragment** (`#access_token=…`,
 * `#error_description=…` on a recovery link), so posting `location.href` with
 * an error would hand a live session token to the log of any endpoint that ever
 * receives it. Fragments are stripped before anything is sent, and so are query
 * strings — `?token=` appears on `/join/:token` style links.
 */

export interface ClientErrorReport {
  kind: 'client-error';
  name: string;
  message: string;
  stack: string | null;
  route: string;
  release: string;
}

/** Reports dropped after this many in one page session. */
const MAX_REPORTS_PER_SESSION = 10;

const MAX_MESSAGE_CHARS = 500;
const MAX_STACK_CHARS = 2000;

function truncate(value: string, limit: number): string {
  return value.length > limit ? `${value.slice(0, limit)}…[truncated]` : value;
}

/**
 * Reduce a URL to origin + path.
 *
 * Everything that can carry a credential in this app lives in the query or the
 * fragment, so both are discarded rather than filtered — a deny-list of token
 * parameter names is exactly the thing that rots when a new link shape ships.
 */
export function sanitizeRoute(href: string): string {
  try {
    const url = new URL(href, 'https://itrippy.net');
    return `${url.pathname}`;
  } catch {
    return '/unknown';
  }
}

/** Normalise anything thrown into a fixed-shape, size-capped report. */
export function buildReport(error: unknown, href: string): ClientErrorReport {
  const isError = error instanceof Error;
  return {
    kind: 'client-error',
    name: isError ? error.name : typeof error,
    message: truncate(isError ? error.message : String(error), MAX_MESSAGE_CHARS),
    stack: isError && error.stack ? truncate(error.stack, MAX_STACK_CHARS) : null,
    route: sanitizeRoute(href),
    release: environment.production ? 'production' : 'development',
  };
}

@Injectable({ providedIn: 'root' })
export class ErrorReporter {
  private sent = 0;

  /**
   * Post one error to the collector.
   *
   * Deliberately fire-and-forget and deliberately silent on failure: a
   * reporter that throws, or that reports its own failure to report, is a loop
   * inside an error handler. `sendBeacon` survives a page teardown, which is
   * exactly when the interesting errors happen.
   */
  report(error: unknown, href: string = location.href): void {
    // Dev has no function host, so this would be a guaranteed 404 on every
    // error — noise that trains you to ignore the console during development,
    // which is the one place the console is actually read.
    if (!environment.production) return;
    if (this.sent >= MAX_REPORTS_PER_SESSION) return;
    this.sent++;

    const payload = JSON.stringify(buildReport(error, href));

    try {
      if (navigator.sendBeacon?.('/api/report', new Blob([payload], { type: 'application/json' }))) {
        return;
      }
      void fetch('/api/report', {
        method: 'POST',
        body: payload,
        headers: { 'Content-Type': 'application/json' },
        keepalive: true,
      }).catch(() => undefined);
    } catch {
      // Nothing to do — reporting is best-effort by definition.
    }
  }
}
