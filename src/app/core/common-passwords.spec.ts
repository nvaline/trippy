import { COMMON_PASSWORDS } from './common-passwords';
import { CommonPasswordError, assertPasswordAcceptable } from './pwned-password';

/**
 * The local common-password list and its matcher (F-139).
 *
 * `fetch` is stubbed to answer "not breached" throughout, so every rejection
 * here is attributable to the LOCAL list. Without that, a HIBP hit could satisfy
 * these specs and the local check could be broken without anything noticing —
 * the two checks refuse the same passwords, which is exactly what makes them
 * able to stand in for one another undetected.
 */
describe('common passwords', () => {
  let hibpCalls: number;

  beforeEach(() => {
    hibpCalls = 0;
    spyOn(window, 'fetch').and.callFake(() => {
      hibpCalls++;
      // A range response containing a suffix that cannot match anything.
      return Promise.resolve({ ok: true, text: () => Promise.resolve('FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF:1') } as Response);
    });
  });

  describe('the list itself', () => {
    it('is big enough to be worth loading', () => {
      // If a regeneration ever collapsed this to a handful of entries, every
      // spec below would still pass — they only assert specific members.
      expect(COMMON_PASSWORDS.size).toBeGreaterThan(4000);
    });

    it('contains the perennials', () => {
      for (const password of ['password', '123456', 'qwerty', 'letmein', 'iloveyou', 'monkey']) {
        expect(COMMON_PASSWORDS.has(password)).withContext(password).toBeTrue();
      }
    });

    it('contains this app\'s own vocabulary, which no generic list would', () => {
      // The reason for building a list rather than downloading one.
      for (const password of ['trippy', 'trippy123', 'itrippy', 'roadtrip', 'vacation2026']) {
        expect(COMMON_PASSWORDS.has(password)).withContext(password).toBeTrue();
      }
    });

    it('holds nothing below the app\'s minimum length, which could never be submitted', () => {
      for (const entry of COMMON_PASSWORDS) {
        expect(entry.length).withContext(entry).toBeGreaterThanOrEqual(4);
      }
    });

    it('is entirely lower-case, since matching lower-cases first', () => {
      for (const entry of COMMON_PASSWORDS) {
        expect(entry).withContext(entry).toBe(entry.toLowerCase());
      }
    });
  });

  describe('matching', () => {
    async function rejects(password: string): Promise<boolean> {
      try {
        await assertPasswordAcceptable(password);
        return false;
      } catch (error) {
        return error instanceof CommonPasswordError;
      }
    }

    it('refuses an exact match', async () => {
      expect(await rejects('password')).toBeTrue();
    });

    it('refuses regardless of case', async () => {
      expect(await rejects('PassWord')).toBeTrue();
    });

    it('refuses a base with a trailing year — the dominant real-world shape', async () => {
      expect(await rejects('Password2024')).toBeTrue();
      expect(await rejects('summer2025')).toBeTrue();
    });

    it('refuses a base with trailing punctuation and digits together', async () => {
      expect(await rejects('Password2024!')).toBeTrue();
    });

    it('short-circuits before HIBP, so the local check costs no network', async () => {
      await rejects('password');

      expect(hibpCalls).toBe(0);
    });
  });

  describe('what it must NOT refuse', () => {
    async function accepts(password: string): Promise<boolean> {
      try {
        await assertPasswordAcceptable(password);
        return true;
      } catch {
        return false;
      }
    }

    it('accepts a long passphrase that happens to end in a year', async () => {
      // The false positive that matters. Stripping the trailing digits leaves a
      // base nobody would guess, and judging the password by that fragment
      // would reject a good password with a message the user cannot act on.
      expect(await accepts('correct-horse-battery-2026')).toBeTrue();
    });

    it('accepts a strong password that merely starts with a common word', async () => {
      // Only the exact string and its stripped base are consulted — never a
      // prefix — or every password beginning "password…" would be refused.
      expect(await accepts('passwordless-authentication-is-better')).toBeTrue();
    });

    it('accepts a random password', async () => {
      expect(await accepts('Zq7-vX92-mple-4821')).toBeTrue();
    });

    it('does not reduce a short digit string to nothing and match on the empty base', async () => {
      // '1234' is in the list on its own merits; '9182' is not, and must not be
      // caught by an empty base slipping through the length floor.
      expect(await accepts('9182')).toBeTrue();
    });
  });
});
