import { Injectable, inject } from '@angular/core';
import { SupabaseService } from './supabase.service';

/** Mirror of the client_reports length constraints — enforced there, respected here. */
export const REPORT_LIMITS = {
  message: 500,
  detail: 4000,
  page: 300,
  userAgent: 300,
} as const;

/**
 * Reports sent per session before going quiet. An error loop — a render that
 * throws on every change-detection pass, say — would otherwise turn one bug
 * into an unbounded write stream from every affected client at once.
 */
export const SESSION_REPORT_CAP = 10;

/** One error, flattened to what the client_reports row can carry. */
export function describeError(error: unknown): { message: string; detail: string | null } {
  if (error instanceof Error) {
    return { message: error.message || error.name, detail: error.stack ?? null };
  }
  if (typeof error === 'object' && error !== null && 'message' in error && typeof error.message === 'string') {
    return { message: error.message, detail: null };
  }
  return { message: String(error), detail: null };
}

/**
 * A CSP violation, flattened the same way. This event is the reporting channel
 * F-180 asked the CSP header for: `securitypolicyviolation` fires on the
 * document for every violation the header would have sent to a report-uri, and
 * unlike report-uri it needs no endpoint that accepts header-less POSTs —
 * which Supabase, wanting its apikey header, could never be.
 */
export function describeCspViolation(event: SecurityPolicyViolationEvent): { message: string; detail: string } {
  const blocked = event.blockedURI || 'inline';
  return {
    message: `CSP: ${event.effectiveDirective} blocked ${blocked}`,
    detail: `${event.sourceFile || 'unknown source'}:${event.lineNumber ?? 0}:${event.columnNumber ?? 0} violated ${event.violatedDirective || event.effectiveDirective} (${event.disposition || 'enforce'})`,
  };
}

/**
 * The other end of AppErrorHandler's "swap the console call for the reporter"
 * promise (F-180). Writes to the write-only client_reports table,
 * fire-and-forget: reporting is a diagnostic side channel, so nothing here may
 * ever throw, reject, or slow the app down — a failed report is simply gone,
 * which is still one more signal than the console-only era delivered.
 */
@Injectable({ providedIn: 'root' })
export class ErrorReporter {
  private readonly supabase = inject(SupabaseService);

  /** kind:message keys already sent — the same error twice teaches nothing. */
  private readonly seen = new Set<string>();
  private sent = 0;
  /** Re-entrancy guard: a throw while reporting must not try to report itself. */
  private inFlight = false;

  /** Wired up once at bootstrap via provideAppInitializer (app.config.ts). */
  installGlobalListeners(): void {
    document.addEventListener('securitypolicyviolation', (event) => {
      const { message, detail } = describeCspViolation(event);
      this.report('csp', message, detail);
    });
  }

  report(kind: 'error' | 'csp', message: string, detail: string | null): void {
    if (this.inFlight || this.sent >= SESSION_REPORT_CAP) {
      return;
    }

    const truncatedMessage = message.slice(0, REPORT_LIMITS.message);
    const key = `${kind}:${truncatedMessage}`;
    if (this.seen.has(key)) {
      return;
    }
    this.seen.add(key);
    this.sent += 1;

    this.inFlight = true;
    try {
      void this.supabase.client
        .from('client_reports')
        .insert({
          kind,
          message: truncatedMessage,
          detail: detail ? detail.slice(0, REPORT_LIMITS.detail) : null,
          // pathname only, deliberately: the query can carry a returnUrl and
          // the fragment carries auth tokens on the reset-password route —
          // neither belongs in a diagnostics table.
          page: location.pathname.slice(0, REPORT_LIMITS.page),
          user_agent: navigator.userAgent.slice(0, REPORT_LIMITS.userAgent),
        })
        .then(
          () => undefined,
          () => undefined,
        );
    } catch {
      // A reporter that can crash the app it watches is worse than none.
    } finally {
      this.inFlight = false;
    }
  }
}
