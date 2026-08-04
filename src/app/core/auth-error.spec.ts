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

  describe('weak_password reasons', () => {
    // The code alone is not the content: GoTrue says *why* in a `reasons`
    // array that grows with configuration. Keying off the code alone means
    // telling someone with a 14-character breached password to use at
    // least 8 — correct today, false the day leaked-password protection is
    // switched on (F-136).
    it('answers the length reason with the length rule', () => {
      expect(describeAuthError({ code: 'weak_password', reasons: ['length'] }, 'fallback')).toContain(
        'at least 8',
      );
    });

    it('does not mention length for a breached password', () => {
      const message = describeAuthError({ code: 'weak_password', reasons: ['pwned'] }, 'fallback');
      expect(message).toContain('data breach');
      expect(message).not.toContain('at least 8');
    });

    it('answers the character-mix reason on its own terms', () => {
      expect(
        describeAuthError({ code: 'weak_password', reasons: ['characters'] }, 'fallback'),
      ).toContain('mix of characters');
    });

    it('generalises rather than picking one when several reasons apply', () => {
      const message = describeAuthError(
        { code: 'weak_password', reasons: ['length', 'pwned'] },
        'fallback',
      );
      expect(message).toBe('That password was rejected. Try a longer, less common one.');
    });

    it('generalises for a reason it has never seen, rather than falling back to "Try again"', () => {
      // The safe-failure case: an unrecognised reason costs a vaguer sentence,
      // never a wrong instruction.
      const message = describeAuthError(
        { code: 'weak_password', reasons: ['some_future_rule'] },
        'fallback',
      );
      expect(message).toBe('That password was rejected. Try a longer, less common one.');
    });
  });

  it('names an expired session instead of saying "Try again", which cannot work', () => {
    // AuthSessionMissingError carries no `code`, so the lookup can never see
    // it — this is the shape every long-open tab eventually hits.
    const message = describeAuthError(
      { name: 'AuthSessionMissingError', status: 400, message: 'Auth session missing!' },
      "Couldn't change your password. Try again.",
    );
    expect(message).toBe('Your session expired — sign in again.');
  });

  it('maps a mail-provider rejection', () => {
    expect(describeAuthError({ code: 'email_address_invalid' }, 'fallback')).toContain(
      'rejected by our mail provider',
    );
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
