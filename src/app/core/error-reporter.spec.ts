import { buildReport, sanitizeRoute } from './error-reporter';

/**
 * F-180. The reporting channel is only safe if nothing sensitive rides along.
 *
 * This app receives Supabase auth tokens in the URL *fragment* — a recovery
 * link lands on `#access_token=…&refresh_token=…` — and invite links carry a
 * token in the path or query. An error reporter that sent `location.href`
 * would post live credentials to a public, unauthenticated endpoint on every
 * unhandled throw, which would be a worse bug than the one it was added to
 * detect.
 */
describe('error reporter sanitisation (F-180)', () => {
  describe('sanitizeRoute', () => {
    it('drops the fragment, where auth tokens live', () => {
      const href =
        'https://itrippy.net/reset-password#access_token=eyJhbGciOi.SECRET.sig&refresh_token=r-SECRET&type=recovery';
      const route = sanitizeRoute(href);
      expect(route).toBe('/reset-password');
      expect(route).not.toContain('access_token');
      expect(route).not.toContain('SECRET');
    });

    it('drops the query string, where invite tokens live', () => {
      const route = sanitizeRoute('https://itrippy.net/login?returnUrl=%2Fdashboard&token=abc123');
      expect(route).toBe('/login');
      expect(route).not.toContain('token');
    });

    it('keeps the path, which is the part worth having', () => {
      expect(sanitizeRoute('https://itrippy.net/experiences/abc-123/timeline')).toBe(
        '/experiences/abc-123/timeline',
      );
    });

    it('never throws, whatever it is handed', () => {
      // It runs inside an error handler, so throwing here would replace the
      // error being reported with one from the reporter. Parsing against a base
      // means almost anything resolves to a path rather than failing — junk
      // comes back as a harmless path, which is the point: no credentials, no
      // exception.
      for (const input of ['', '::::', 'not a url', '//', 'javascript:alert(1)']) {
        expect(() => sanitizeRoute(input)).not.toThrow();
        expect(sanitizeRoute(input)).not.toContain('#');
        expect(sanitizeRoute(input)).not.toContain('?');
      }
    });
  });

  describe('buildReport', () => {
    it('carries name, message and stack for a real Error', () => {
      const report = buildReport(new TypeError('boom'), 'https://itrippy.net/dashboard');
      expect(report.kind).toBe('client-error');
      expect(report.name).toBe('TypeError');
      expect(report.message).toBe('boom');
      expect(report.stack).toContain('TypeError');
      expect(report.route).toBe('/dashboard');
    });

    it('handles a non-Error throw without losing it', () => {
      const report = buildReport('just a string', 'https://itrippy.net/');
      expect(report.name).toBe('string');
      expect(report.message).toBe('just a string');
      expect(report.stack).toBeNull();
    });

    it('caps an enormous message instead of posting it whole', () => {
      const report = buildReport(new Error('x'.repeat(5000)), 'https://itrippy.net/');
      expect(report.message.length).toBeLessThan(600);
      expect(report.message.endsWith('…[truncated]')).toBe(true);
    });

    it('never lets a fragment reach the payload', () => {
      // The whole finding, as one assertion: serialise the report exactly as it
      // would be sent and check the token is not in the bytes.
      const payload = JSON.stringify(
        buildReport(new Error('failed'), 'https://itrippy.net/reset-password#access_token=SECRET'),
      );
      expect(payload).not.toContain('SECRET');
      expect(payload).not.toContain('access_token');
    });
  });
});
