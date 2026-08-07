import { TestBed } from '@angular/core/testing';
import { ErrorHandler } from '@angular/core';
import { AppErrorHandler } from './app-error-handler';
import {
  ErrorReporter,
  REPORT_LIMITS,
  SESSION_REPORT_CAP,
  describeCspViolation,
  describeError,
} from './error-reporter';
import { SupabaseService } from './supabase.service';

/**
 * F-180's client half. The probe suite (client-reports.mjs) proves the
 * database side — insert allowed, reads/updates/deletes denied, the count RPC
 * answering. This covers what only exists here: flattening, dedupe, the
 * session cap, and the promise that the reporter itself can never throw.
 */
describe('ErrorReporter (F-180)', () => {
  let insert: jasmine.Spy;
  let insertResult: Promise<{ error: unknown }>;
  let reporter: ErrorReporter;

  beforeEach(() => {
    insertResult = Promise.resolve({ error: null });
    insert = jasmine.createSpy('insert').and.callFake(() => insertResult);

    TestBed.configureTestingModule({
      providers: [
        { provide: SupabaseService, useValue: { client: { from: () => ({ insert }) } } },
        { provide: ErrorHandler, useClass: AppErrorHandler },
      ],
    });

    reporter = TestBed.inject(ErrorReporter);
  });

  describe('describeError', () => {
    it('takes message and stack from an Error', () => {
      const error = new Error('boom');
      const described = describeError(error);
      expect(described.message).toBe('boom');
      expect(described.detail).toBe(error.stack ?? null);
    });

    it('reads a message property off non-Error rejection reasons', () => {
      expect(describeError({ message: 'supabase said no' })).toEqual({
        message: 'supabase said no',
        detail: null,
      });
    });

    it('stringifies everything else', () => {
      expect(describeError('just a string').message).toBe('just a string');
      expect(describeError(undefined).message).toBe('undefined');
    });
  });

  describe('describeCspViolation', () => {
    it('names the directive, the blocked URI, and the source location', () => {
      const event = new SecurityPolicyViolationEvent('securitypolicyviolation', {
        blockedURI: 'https://evil.example/x.js',
        effectiveDirective: 'script-src',
        violatedDirective: 'script-src',
        sourceFile: 'https://itrippy.net/main.js',
        lineNumber: 10,
        columnNumber: 3,
        disposition: 'enforce',
        documentURI: 'https://itrippy.net/',
        originalPolicy: "default-src 'self'",
        statusCode: 200,
      });

      const described = describeCspViolation(event);
      expect(described.message).toBe('CSP: script-src blocked https://evil.example/x.js');
      expect(described.detail).toContain('https://itrippy.net/main.js:10:3');
      expect(described.detail).toContain('violated script-src');
    });

    it('labels an empty blockedURI as inline', () => {
      const event = new SecurityPolicyViolationEvent('securitypolicyviolation', {
        blockedURI: '',
        effectiveDirective: 'style-src',
        disposition: 'enforce',
        documentURI: 'https://itrippy.net/',
        originalPolicy: "default-src 'self'",
        statusCode: 200,
      });
      expect(describeCspViolation(event).message).toBe('CSP: style-src blocked inline');
    });
  });

  it('writes a report with the page path and user agent', () => {
    reporter.report('error', 'boom', 'stack');

    expect(insert).toHaveBeenCalledTimes(1);
    const row = insert.calls.mostRecent().args[0];
    expect(row.kind).toBe('error');
    expect(row.message).toBe('boom');
    expect(row.detail).toBe('stack');
    expect(row.page).toBe(location.pathname);
    expect(row.user_agent).toBe(navigator.userAgent.slice(0, REPORT_LIMITS.userAgent));
  });

  it('sends the same message once', () => {
    reporter.report('error', 'boom', null);
    reporter.report('error', 'boom', 'different detail, same error');

    expect(insert).toHaveBeenCalledTimes(1);
  });

  it('treats the same message under a different kind as a different report', () => {
    reporter.report('error', 'boom', null);
    reporter.report('csp', 'boom', null);

    expect(insert).toHaveBeenCalledTimes(2);
  });

  it('goes quiet after the session cap', () => {
    for (let i = 0; i < SESSION_REPORT_CAP + 5; i++) {
      reporter.report('error', `distinct error ${i}`, null);
    }

    expect(insert).toHaveBeenCalledTimes(SESSION_REPORT_CAP);
  });

  it('truncates to the column limits before sending', () => {
    reporter.report('error', 'm'.repeat(REPORT_LIMITS.message + 100), 'd'.repeat(REPORT_LIMITS.detail + 100));

    const row = insert.calls.mostRecent().args[0];
    expect(row.message.length).toBe(REPORT_LIMITS.message);
    expect(row.detail.length).toBe(REPORT_LIMITS.detail);
  });

  it('survives the insert call throwing synchronously', () => {
    insert.and.throwError(new Error('client exploded'));

    expect(() => reporter.report('error', 'boom', null)).not.toThrow();
  });

  it('survives the insert promise rejecting', async () => {
    insertResult = Promise.reject(new Error('network gone'));

    reporter.report('error', 'boom', null);
    // The rejection is swallowed inside report(); reaching the next line
    // without an unhandled rejection is the assertion.
    await insertResult.catch(() => undefined);

    expect(insert).toHaveBeenCalledTimes(1);
  });

  it('reports CSP violations dispatched on the document once listeners are installed', () => {
    reporter.installGlobalListeners();

    document.dispatchEvent(
      new SecurityPolicyViolationEvent('securitypolicyviolation', {
        blockedURI: 'https://cdn.example/font.woff2',
        effectiveDirective: 'font-src',
        disposition: 'enforce',
        documentURI: 'https://itrippy.net/',
        originalPolicy: "default-src 'self'",
        statusCode: 200,
      }),
    );

    expect(insert).toHaveBeenCalledTimes(1);
    expect(insert.calls.mostRecent().args[0].kind).toBe('csp');
  });

  it('is the sink AppErrorHandler drains into', () => {
    const handler = TestBed.inject(ErrorHandler);
    spyOn(console, 'error');

    handler.handleError(new Error('unhandled'));

    expect(console.error).toHaveBeenCalled();
    expect(insert).toHaveBeenCalledTimes(1);
    expect(insert.calls.mostRecent().args[0].message).toBe('unhandled');
  });
});
