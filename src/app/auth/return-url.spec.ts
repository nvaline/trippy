import { safeReturnUrl } from './return-url';

/**
 * Every rejected string here is a real way to change the host of
 * `origin + returnUrl`, which is where a confirmation or recovery link — and
 * the victim's auth token — gets delivered.
 */
describe('safeReturnUrl', () => {
  it('rejects a value that reads as userinfo when concatenated', () => {
    // origin + "@attacker.example" parses as host attacker.example with the
    // real origin as the username. This is the exploit from the finding.
    expect(safeReturnUrl('@attacker.example')).toBe('/dashboard');
  });

  it('rejects protocol-relative values', () => {
    expect(safeReturnUrl('//attacker.example')).toBe('/dashboard');
    expect(safeReturnUrl('//attacker.example/dashboard')).toBe('/dashboard');
  });

  it('rejects backslashes, which browsers normalise to slashes', () => {
    expect(safeReturnUrl('/\\attacker.example')).toBe('/dashboard');
    expect(safeReturnUrl('\\\\attacker.example')).toBe('/dashboard');
  });

  it('rejects characters browsers strip before parsing', () => {
    // Each of these passes a naive "starts with a single slash" check and
    // becomes protocol-relative once the browser removes the character.
    expect(safeReturnUrl('/\t/attacker.example')).toBe('/dashboard');
    expect(safeReturnUrl('/\n/attacker.example')).toBe('/dashboard');
    expect(safeReturnUrl('/\r/attacker.example')).toBe('/dashboard');
  });

  it('rejects absolute URLs and non-http schemes', () => {
    expect(safeReturnUrl('https://attacker.example')).toBe('/dashboard');
    expect(safeReturnUrl('http://attacker.example/dashboard')).toBe('/dashboard');
    expect(safeReturnUrl('javascript:alert(1)')).toBe('/dashboard');
    expect(safeReturnUrl('data:text/html,<script>')).toBe('/dashboard');
  });

  it('rejects empty and missing values', () => {
    expect(safeReturnUrl('')).toBe('/dashboard');
    expect(safeReturnUrl(null)).toBe('/dashboard');
    expect(safeReturnUrl(undefined)).toBe('/dashboard');
  });

  it('preserves legitimate rooted paths', () => {
    // The guard passes state.url, so these are the real inputs.
    expect(safeReturnUrl('/dashboard')).toBe('/dashboard');
    expect(safeReturnUrl('/experiences/abc-123')).toBe('/experiences/abc-123');
    expect(safeReturnUrl('/experiences/abc-123/timeline')).toBe('/experiences/abc-123/timeline');
  });

  it('preserves query strings', () => {
    expect(safeReturnUrl('/experiences/abc?tab=1')).toBe('/experiences/abc?tab=1');
  });

  it('strips fragments — the callback delivers its params there', () => {
    // The value becomes `emailRedirectTo`. GoTrue merges its callback params
    // into a redirect_to that already carries a fragment, and auth-js refuses
    // any callback whose fragment contains error_description — so a preserved
    // fragment turns one failed link into a permanently failing retry loop.
    expect(safeReturnUrl('/experiences/abc?tab=1#photos')).toBe('/experiences/abc?tab=1');
  });

  it('strips the exact poisoned fragment an expired link leaves behind (F-119)', () => {
    expect(
      safeReturnUrl(
        '/dashboard#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired',
      ),
    ).toBe('/dashboard');
  });

  it('keeps an @ inside a path, which is legal and harmless there', () => {
    // Only leading userinfo changes the host; a later @ is just a path char.
    expect(safeReturnUrl('/experiences/a@b')).toBe('/experiences/a@b');
  });
});
