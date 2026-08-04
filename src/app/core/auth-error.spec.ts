import { describeAuthError } from './auth-error';

describe('describeAuthError', () => {
  it('maps invalid credentials without leaking which half was wrong', () => {
    expect(describeAuthError({ code: 'invalid_credentials', status: 400 }, 'fallback')).toBe(
      'Email or password is incorrect.',
    );
  });

  it('maps both spellings of the existing-account collision', () => {
    const expected = 'An account with this email already exists. Sign in instead.';
    expect(describeAuthError({ code: 'email_exists' }, 'fallback')).toBe(expected);
    expect(describeAuthError({ code: 'user_already_exists' }, 'fallback')).toBe(expected);
  });

  it('maps weak and unchanged passwords to their fixes', () => {
    expect(describeAuthError({ code: 'weak_password' }, 'fallback')).toContain('at least 8');
    expect(describeAuthError({ code: 'same_password' }, 'fallback')).toContain('different');
  });

  it('maps unconfirmed email to the inbox, not to "wrong password"', () => {
    expect(describeAuthError({ code: 'email_not_confirmed' }, 'fallback')).toContain('inbox');
  });

  it('maps 429 by status even when no code is present', () => {
    // The shared-sender rate limit historically arrived code-less.
    expect(describeAuthError({ status: 429 }, 'fallback')).toContain('Too many attempts');
  });

  it('maps the email-send rate limit, observed live during phase-1 verification', () => {
    expect(
      describeAuthError({ code: 'over_email_send_rate_limit', status: 429 }, 'fallback'),
    ).toContain('Too many attempts');
  });

  it('falls back for unknown codes, non-objects and null', () => {
    expect(describeAuthError({ code: 'something_new' }, 'fallback')).toBe('fallback');
    expect(describeAuthError('boom', 'fallback')).toBe('fallback');
    expect(describeAuthError(null, 'fallback')).toBe('fallback');
  });

  it('does not treat an inherited property as a mapping', () => {
    // 'toString' exists on Object.prototype; `in` would find it if the map
    // were a plain lookup without a own-key guard. Record built from a literal
    // has Object.prototype behind it, so this guards the `code in BY_CODE`
    // check against prototype pollution of the copy.
    expect(describeAuthError({ code: 'toString' }, 'fallback')).toBe('fallback');
  });
});
