import { handleProblem, normalizeZelleContact, profileUrl, zelleContactProblem } from './payment-links';

/**
 * What we can and cannot say about a payment handle.
 *
 * There is no way to *verify* one. None of the three providers offers an API to
 * ask (Venmo's was retired to new developers years ago, Cash App publishes only
 * merchant checkout), a request to the profile URL is CORS-blocked from the
 * browser and would be scraping from a server trippy does not have, and these
 * are SPAs that answer 200 with a "not found" body — a status code that cannot
 * carry a claim about where someone's money goes. Existence would not prove
 * ownership anyway.
 *
 * So the honest job is narrow: reject what is *provably* malformed, and let the
 * user open their own profile link to see for themselves.
 *
 * **The leniency cases below matter more than the rejections.** A validator
 * stricter than the provider stops a real person from being paid, which is
 * worse than the dead link it was trying to prevent — and the first version of
 * these rules did exactly that, rejecting `$my-cashapp` and `my-paypal` over a
 * hyphen because the published docs never state a character set.
 */
describe('handleProblem', () => {
  describe('says nothing about a blank field', () => {
    it('treats absent and empty alike — every handle is optional', () => {
      expect(handleProblem('venmo', null)).toBeNull();
      expect(handleProblem('venmo', '')).toBeNull();
      expect(handleProblem('venmo', '   ')).toBeNull();
    });
  });

  describe('accepts what people actually type', () => {
    it('takes a plain handle', () => {
      expect(handleProblem('venmo', 'nick-valine')).toBeNull();
      expect(handleProblem('cashapp', 'nickv')).toBeNull();
      expect(handleProblem('paypal', 'nickv')).toBeNull();
    });

    it('takes the sigils the apps themselves display', () => {
      // Venmo shows @handle and Cash App shows $cashtag; normalizeHandle strips
      // them, so validation must run on the normalised value, not the raw one.
      expect(handleProblem('venmo', '@nick-valine')).toBeNull();
      expect(handleProblem('cashapp', '$nickv')).toBeNull();
    });

    it('takes a pasted profile URL, which is what people copy', () => {
      expect(handleProblem('venmo', 'https://venmo.com/nick-valine')).toBeNull();
      expect(handleProblem('cashapp', 'https://cash.app/$nickv')).toBeNull();
      expect(handleProblem('paypal', 'paypal.me/nickv')).toBeNull();
    });

    it('allows hyphens and underscores where the provider never said otherwise', () => {
      // The regression that broke ten specs. Cash App publishes a length and a
      // must-contain-a-letter rule; PayPal publishes a length. Neither states a
      // character set, so neither gets one invented for it.
      expect(handleProblem('cashapp', '$my-cashapp')).toBeNull();
      expect(handleProblem('paypal', 'my-paypal')).toBeNull();
      expect(handleProblem('venmo', 'my_venmo')).toBeNull();
    });
  });

  describe('rejects what is provably wrong', () => {
    it('rejects a space, which no handle has', () => {
      expect(handleProblem('venmo', 'nick valine')).not.toBeNull();
      expect(handleProblem('cashapp', 'nick v')).not.toBeNull();
    });

    it('rejects an email address pasted into the box', () => {
      // A realistic mistake: the field sits next to nothing that says "not your
      // email", and an @ survives normalisation once the leading sigil is gone.
      expect(handleProblem('paypal', 'nick@example.com')).not.toBeNull();
      expect(handleProblem('cashapp', 'nick@example.com')).not.toBeNull();
    });

    it('rejects a value that normalises away to nothing', () => {
      expect(handleProblem('venmo', '@')).not.toBeNull();
      expect(handleProblem('cashapp', '$')).not.toBeNull();
      expect(handleProblem('venmo', 'https://venmo.com/')).not.toBeNull();
    });

    it('rejects over-long values, per each published limit', () => {
      expect(handleProblem('venmo', 'a'.repeat(31))).not.toBeNull();
      expect(handleProblem('cashapp', 'a'.repeat(21))).not.toBeNull();
      expect(handleProblem('paypal', 'a'.repeat(21))).not.toBeNull();
    });

    it('holds Venmo to its 5-character floor, which it does publish', () => {
      expect(handleProblem('venmo', 'nick')).not.toBeNull();
      expect(handleProblem('venmo', 'nicky')).toBeNull();
    });

    it('holds a cashtag to containing a letter, which it does publish', () => {
      expect(handleProblem('cashapp', '12345')).not.toBeNull();
      expect(handleProblem('cashapp', '1234a')).toBeNull();
    });

    it('names the rule it broke, rather than saying "invalid"', () => {
      expect(handleProblem('venmo', 'nick valine')).toContain('5–30');
      expect(handleProblem('cashapp', '12345')).toContain('letter');
    });
  });
});

/**
 * The self-check link.
 *
 * The only verification available, and deliberately a *profile* URL rather than
 * a payment one: tapping it must never be able to start a transfer to a handle
 * that turns out to be wrong.
 */
describe('profileUrl', () => {
  it('points at the provider profile, with no amount or note', () => {
    // venmo.com/u/<handle> is the canonical profile form as of 2026-08-09,
    // while the payment URLs keep the bare form the txn/amount parameters are
    // documented against — the two are deliberately different.
    expect(profileUrl('venmo', 'nick-valine')).toBe('https://venmo.com/u/nick-valine');
    expect(profileUrl('cashapp', '$nickv')).toBe('https://cash.app/$nickv');
    expect(profileUrl('paypal', 'nickv')).toBe('https://paypal.me/nickv');
  });

  it('is null when there is no usable handle, so nothing renders a dead link', () => {
    expect(profileUrl('venmo', '')).toBeNull();
    expect(profileUrl('venmo', '@')).toBeNull();
  });

  it('encodes, like every other URL this module builds', () => {
    // The module's standing security note: a handle carrying URL syntax must
    // not be able to rewrite the address it is interpolated into.
    expect(profileUrl('venmo', 'nick?x=1')).toBe('https://venmo.com/u/nick%3Fx%3D1');
  });
});

/**
 * Zelle, which is a different kind of thing.
 *
 * The other three take a username trippy can put in a URL. Zelle takes the
 * email address or US mobile number the account is registered to, and there is
 * no URL to put it in — so the whole value of validating it is catching the
 * person who typed a Venmo-style username into the wrong box and would
 * otherwise never be paid.
 *
 * Lenient by the same rule as the handles above: reject only what cannot be
 * either of the two things Zelle accepts. A validator stricter than the
 * provider blocks a real person from being paid.
 */
describe('zelleContactProblem', () => {
  it('accepts an email address', () => {
    expect(zelleContactProblem('nick@example.com')).toBeNull();
    expect(zelleContactProblem('nick.valine+trips@example.co.uk')).toBeNull();
  });

  it('accepts a US mobile number however it is written', () => {
    // People paste these from a contact card, and every one of these forms is
    // the same number.
    expect(zelleContactProblem('5551234567')).toBeNull();
    expect(zelleContactProblem('555-123-4567')).toBeNull();
    expect(zelleContactProblem('(555) 123-4567')).toBeNull();
    expect(zelleContactProblem('555.123.4567')).toBeNull();
    expect(zelleContactProblem('+1 555 123 4567')).toBeNull();
    expect(zelleContactProblem('1-555-123-4567')).toBeNull();
  });

  it('refuses a username, which is the mistake worth catching', () => {
    // The failure this exists for: a Venmo-style handle typed into the Zelle
    // box looks fine, saves fine, and silently cannot receive money.
    expect(zelleContactProblem('@nickv')).not.toBeNull();
    expect(zelleContactProblem('nickv')).not.toBeNull();
  });

  it('refuses a number that is not a US mobile', () => {
    expect(zelleContactProblem('1234567')).not.toBeNull();
    expect(zelleContactProblem('555123456789')).not.toBeNull();
  });

  it('refuses a malformed address rather than storing a dead one', () => {
    expect(zelleContactProblem('nick@example')).not.toBeNull();
    expect(zelleContactProblem('nick@')).not.toBeNull();
  });

  it('says what to type', () => {
    expect(zelleContactProblem('nickv')).toContain('email address or US mobile number');
  });

  it('treats blank as absent, because every handle is optional', () => {
    expect(zelleContactProblem('')).toBeNull();
    expect(zelleContactProblem('   ')).toBeNull();
    expect(zelleContactProblem(null)).toBeNull();
    expect(zelleContactProblem(undefined)).toBeNull();
  });
});

describe('normalizeZelleContact', () => {
  it('trims and otherwise leaves the contact exactly as typed', () => {
    // Unlike the handles above, nothing is stripped: this string is copied
    // verbatim into a banking app, so a helpfully-removed character would be
    // a payment sent nowhere.
    expect(normalizeZelleContact('  nick@example.com  ')).toBe('nick@example.com');
    expect(normalizeZelleContact('+1 (555) 123-4567')).toBe('+1 (555) 123-4567');
  });

  it('is null when nothing usable is left', () => {
    expect(normalizeZelleContact('   ')).toBeNull();
    expect(normalizeZelleContact(null)).toBeNull();
  });
});
