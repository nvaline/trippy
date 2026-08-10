/**
 * Deep links into Venmo / Cash App / PayPal — MVP item 4.
 *
 * Links only. trippy never handles funds, never sees a credential, and never
 * calls a payment API: it hands the other app a payee and an amount, and the
 * user completes (or abandons) the payment there. That is the deliberate MVP
 * position in CLAUDE.md, and it is why this module is a string builder rather
 * than an integration.
 *
 * Pure and dependency-free so the URL shapes can be tested exhaustively without
 * a TestBed — which matters more here than anywhere else in the app, because a
 * wrong URL sends someone's money to the wrong handle and there is no undo.
 *
 * SECURITY: every interpolated value is user-controlled text, so every one goes
 * through encodeURIComponent. A handle of `nick?amount=1` would otherwise
 * rewrite the query string and change the amount being requested. The specs
 * cover that case specifically.
 */

import { fromCents } from './expense-math';

export type PaymentProvider = 'venmo' | 'cashapp' | 'paypal';

/** What the payee has published on their profile. Any of them may be absent. */
export interface PaymentHandles {
  venmo: string | null;
  cashapp: string | null;
  paypal: string | null;
}

export interface PaymentLink {
  provider: PaymentProvider;
  label: string;
  url: string;
}

/** `pay` = I owe them. `request` = they owe me. */
export type PaymentIntent = 'pay' | 'request';

const PROVIDER_LABELS: Record<PaymentProvider, string> = {
  venmo: 'Venmo',
  cashapp: 'Cash App',
  paypal: 'PayPal',
};

/**
 * Prefixes a user might paste in instead of a bare handle. People copy their
 * profile URL far more often than they type the handle, and silently building
 * `venmo.com/https://venmo.com/nick` would be a dead link with no clue why.
 */
const PASTED_PREFIXES: Record<PaymentProvider, RegExp> = {
  venmo: /^(https?:\/\/)?(www\.)?venmo\.com\//i,
  cashapp: /^(https?:\/\/)?(www\.)?cash\.app\//i,
  paypal: /^(https?:\/\/)?(www\.)?paypal\.me\//i,
};

/**
 * The handle as the provider's URL wants it: no leading sigil, no pasted URL
 * prefix, no surrounding whitespace. Returns null when nothing usable is left,
 * so callers can treat "absent" and "blank" identically.
 */
export function normalizeHandle(provider: PaymentProvider, raw: string | null | undefined): string | null {
  if (!raw) {
    return null;
  }

  const withoutPrefix = raw.trim().replace(PASTED_PREFIXES[provider], '');
  // Venmo writes @handle, Cash App writes $cashtag; the URLs take neither.
  const handle = withoutPrefix.replace(/^[@$]+/, '').trim();

  return handle.length > 0 ? handle : null;
}

/**
 * The published rules for each provider's handle, and the reason this is as
 * lenient as it is.
 *
 * There is no way to *verify* a handle: none of the three offers an API to ask,
 * a request to the profile URL is CORS-blocked from the browser and would be
 * scraping from a server trippy does not have, and these are SPAs that answer
 * 200 with a "not found" body — a status code that cannot support a claim about
 * where someone's money goes. Existence would not prove ownership either.
 *
 * So this rejects only what is *provably* wrong: a space, an @ (an email pasted
 * into the box), a value that normalises to nothing, one that is too long. A
 * validator stricter than the provider blocks a real handle belonging to a real
 * user, which is worse than the dead link it was trying to prevent — so where a
 * published rule is vague, this stays quiet.
 *
 * Rules as published (checked 2026-08-09; see the URLs in
 * scripts/payment-link-contract.test.mjs):
 *   Venmo    5-30 chars, letters/digits plus - and _
 *   Cash App <= 20 chars, at least one letter
 *   PayPal   <= 20 chars, letters and digits
 */
const HANDLE_RULES: Record<PaymentProvider, { pattern: RegExp; message: string }> = {
  venmo: {
    pattern: /^[A-Za-z0-9_-]{5,30}$/,
    message: 'Venmo usernames are 5–30 characters: letters, numbers, dashes and underscores.',
  },
  // Cash App and PayPal publish a length and (for Cash App) a
  // must-contain-a-letter rule, but neither states its allowed character set.
  // So `-` and `_` are permitted here rather than guessed at: the suite caught
  // the stricter first version rejecting `$my-cashapp` and `my-paypal`, both
  // entirely plausible handles. Where a published rule is vague, this stays
  // quiet — the failure mode of over-strictness is blocking a real user from
  // being paid, which is worse than the dead link it was trying to prevent.
  cashapp: {
    pattern: /^(?=.*[A-Za-z])[A-Za-z0-9_-]{1,20}$/,
    message: 'Cashtags are up to 20 characters and must include a letter.',
  },
  paypal: {
    pattern: /^[A-Za-z0-9_-]{1,20}$/,
    message: 'PayPal.Me links are up to 20 characters, without spaces or symbols.',
  },
};

/**
 * What is wrong with this handle, or null if nothing detectably is.
 *
 * Validates what `normalizeHandle` produces, not the raw text — someone pasting
 * `@nick` or `https://venmo.com/nick` is doing something reasonable, and the
 * normaliser already understands both.
 *
 * Null for an empty value: every handle is optional, and "you left it blank" is
 * not a problem.
 */
export function handleProblem(provider: PaymentProvider, raw: string | null | undefined): string | null {
  if (!raw || !raw.trim()) {
    return null;
  }

  const handle = normalizeHandle(provider, raw);
  if (!handle) {
    // Normalised away to nothing — a lone "@" or "$", or a bare profile URL
    // with no handle after it.
    return HANDLE_RULES[provider].message;
  }

  return HANDLE_RULES[provider].pattern.test(handle) ? null : HANDLE_RULES[provider].message;
}

/**
 * The provider's profile page for a handle — no amount, no note.
 *
 * The one verification actually available: a user opens their own link and sees
 * their own account, or does not. Deliberately not a payment URL, so tapping it
 * cannot start a transfer to a handle that is wrong.
 */
export function profileUrl(provider: PaymentProvider, raw: string | null | undefined): string | null {
  const handle = normalizeHandle(provider, raw);
  if (!handle) {
    return null;
  }

  const encoded = encodeURIComponent(handle);
  switch (provider) {
    // venmo.com/u/<handle> is the canonical profile form as of 2026-08-09; the
    // bare venmo.com/<handle> still resolves and is what the *payment* URLs
    // below use, because that is the form the txn/amount parameters are
    // documented against.
    case 'venmo':
      return `https://venmo.com/u/${encoded}`;
    case 'cashapp':
      return `https://cash.app/$${encoded}`;
    case 'paypal':
      return `https://paypal.me/${encoded}`;
  }
}

/** Dollars, two decimals, no separators — what every one of these URLs expects. */
function amountParam(amountCents: number): string {
  return fromCents(Math.abs(amountCents)).toFixed(2);
}

/**
 * The links that can actually be built, in a stable order. A provider the payee
 * hasn't published is omitted rather than rendered dead — an empty list is a
 * meaningful answer that the UI turns into "ask them to add a handle".
 *
 * Only Venmo supports requesting money by URL (`txn=charge`), so a `request`
 * intent yields at most one link. Cash App and PayPal deep links are pay-only;
 * fabricating a request URL for them would produce a link that silently sends
 * money the wrong way.
 */
export function paymentLinks(
  handles: PaymentHandles,
  amountCents: number,
  note: string,
  intent: PaymentIntent = 'pay',
): PaymentLink[] {
  const amount = amountParam(amountCents);
  const links: PaymentLink[] = [];

  const venmo = normalizeHandle('venmo', handles.venmo);
  if (venmo) {
    const txn = intent === 'request' ? 'charge' : 'pay';
    links.push({
      provider: 'venmo',
      label: PROVIDER_LABELS.venmo,
      url:
        `https://venmo.com/${encodeURIComponent(venmo)}` +
        `?txn=${txn}&amount=${encodeURIComponent(amount)}&note=${encodeURIComponent(note)}`,
    });
  }

  if (intent === 'request') {
    return links;
  }

  const cashapp = normalizeHandle('cashapp', handles.cashapp);
  if (cashapp) {
    links.push({
      provider: 'cashapp',
      label: PROVIDER_LABELS.cashapp,
      url: `https://cash.app/$${encodeURIComponent(cashapp)}/${encodeURIComponent(amount)}`,
    });
  }

  const paypal = normalizeHandle('paypal', handles.paypal);
  if (paypal) {
    links.push({
      provider: 'paypal',
      label: PROVIDER_LABELS.paypal,
      url: `https://paypal.me/${encodeURIComponent(paypal)}/${encodeURIComponent(amount)}`,
    });
  }

  return links;
}

/**
 * The memo the payment app pre-fills: which trip, and what for.
 *
 * This is the one piece of trippy's content that leaves for a third party, so
 * it is deliberately narrow — the experience name and the expense description,
 * both of which the user typed. No member names, emails or ids. Recorded in
 * audit/ACCEPTED.md.
 */
export function paymentNote(experienceName: string, expenseDescription: string): string {
  return `${experienceName} — ${expenseDescription}`;
}
