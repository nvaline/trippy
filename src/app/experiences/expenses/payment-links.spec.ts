import { normalizeHandle, paymentLinks, paymentNote, PaymentHandles } from './payment-links';

const NONE: PaymentHandles = { venmo: null, cashapp: null, paypal: null, zelle: null };

describe('payment links', () => {
  describe('the thing that must never break', () => {
    it('encodes a handle that would otherwise rewrite the query string', () => {
      // The whole reason this module exists as a tested unit: a handle is
      // user-controlled text pasted straight into a URL. Left raw, this one
      // would append its own amount and the payer would send $999.
      const [link] = paymentLinks({ ...NONE, venmo: 'nick?amount=999' }, 4200, 'note');

      expect(link.url).toContain('venmo.com/nick%3Famount%3D999');
      expect(link.url).toContain('amount=42.00');
      // Exactly one amount parameter, and it is ours.
      expect(link.url.match(/[?&]amount=/g)?.length).toBe(1);
    });

    it('encodes a handle containing a path separator', () => {
      const [link] = paymentLinks({ ...NONE, paypal: 'a/b' }, 100, 'note');
      expect(link.url).toBe('https://paypal.me/a%2Fb/1.00');
    });

    it('encodes notes with spaces, ampersands and unicode', () => {
      const [link] = paymentLinks({ ...NONE, venmo: 'nick' }, 100, 'Kyoto & Osaka — 日本');
      expect(link.url).toContain('note=Kyoto%20%26%20Osaka%20%E2%80%94%20%E6%97%A5%E6%9C%AC');
      expect(link.url.match(/[?&]txn=/g)?.length).toBe(1);
    });
  });

  describe('normalizeHandle', () => {
    it('strips the sigil each provider displays but the URL omits', () => {
      expect(normalizeHandle('venmo', '@nick')).toBe('nick');
      expect(normalizeHandle('cashapp', '$nick')).toBe('nick');
    });

    it('strips a pasted profile URL', () => {
      expect(normalizeHandle('venmo', 'https://venmo.com/nick')).toBe('nick');
      expect(normalizeHandle('venmo', 'venmo.com/nick')).toBe('nick');
      expect(normalizeHandle('paypal', 'https://www.paypal.me/nick')).toBe('nick');
      expect(normalizeHandle('cashapp', 'https://cash.app/$nick')).toBe('nick');
    });

    it('trims surrounding whitespace', () => {
      expect(normalizeHandle('venmo', '  nick  ')).toBe('nick');
    });

    it('treats absent, empty and whitespace-only as the same nothing', () => {
      for (const value of [null, undefined, '', '   ', '@', '$']) {
        expect(normalizeHandle('venmo', value)).toBeNull();
      }
    });
  });

  describe('paymentLinks', () => {
    const all: PaymentHandles = { venmo: '@nick', cashapp: '$nick', paypal: 'nick', zelle: 'nick@example.com' };

    it('builds the documented URL for each provider', () => {
      const links = paymentLinks(all, 1250, 'Kyoto');

      expect(links.map((link) => link.provider)).toEqual(['venmo', 'cashapp', 'paypal']);
      expect(links[0].url).toBe('https://venmo.com/nick?txn=pay&amount=12.50&note=Kyoto');
      expect(links[1].url).toBe('https://cash.app/$nick/12.50');
      expect(links[2].url).toBe('https://paypal.me/nick/12.50');
    });

    it('omits providers with no handle rather than rendering a dead link', () => {
      const links = paymentLinks({ ...NONE, cashapp: '$nick' }, 500, 'note');
      expect(links.map((link) => link.provider)).toEqual(['cashapp']);
    });

    it('returns nothing when the payee has published no handles', () => {
      expect(paymentLinks(NONE, 500, 'note')).toEqual([]);
    });

    it('requests only via Venmo, because the others have no request URL', () => {
      // Fabricating a request link for Cash App or PayPal would produce a URL
      // that sends money the wrong way.
      const links = paymentLinks(all, 500, 'note', 'request');

      expect(links.map((link) => link.provider)).toEqual(['venmo']);
      expect(links[0].url).toContain('txn=charge');
    });

    it('formats amounts as plain dollars with two decimals', () => {
      const url = (cents: number) => paymentLinks({ ...NONE, paypal: 'nick' }, cents, 'n')[0].url;

      expect(url(1)).toBe('https://paypal.me/nick/0.01');
      expect(url(100)).toBe('https://paypal.me/nick/1.00');
      expect(url(123450)).toBe('https://paypal.me/nick/1234.50');
      expect(url(0)).toBe('https://paypal.me/nick/0.00');
    });

    it('uses the magnitude of a negative balance', () => {
      // Balances are signed; a debt reaches here as a negative number and the
      // payment amount is never negative.
      expect(paymentLinks({ ...NONE, paypal: 'nick' }, -4200, 'n')[0].url).toBe('https://paypal.me/nick/42.00');
    });
  });

  describe('paymentNote', () => {
    it('names the trip and what it was for', () => {
      expect(paymentNote('Kyoto Autumn 2026', 'Kaiseki dinner')).toBe('Kyoto Autumn 2026 — Kaiseki dinner');
    });
  });
});
