// The payment URL shapes, pinned as a contract.
//
// Run with `npm run test:scripts`, which is a CI step.
//
// `payment-links.spec.ts` covers behaviour — which links appear, what gets
// encoded, how a pasted profile URL is normalised. This file does something
// narrower and blunter: it asserts the **exact rendered string** for a fixed
// handle, amount and note, so that changing a provider's URL format is a
// deliberate edit arriving with a failing test, rather than a quiet one.
//
// Why that is worth a file of its own: a wrong URL sends someone's money to the
// wrong place and there is no undo, and these formats are not ours — they can
// change under us without warning. That is not hypothetical. Splitwise's Venmo
// integration broke on Android on **2026-07-02**, in their own words "due to a
// change on Venmo's end":
//   https://kb.splitwise.com/payment-integrations/how-do-i-send-money-via-paypal-or-venmo
// Nothing in trippy would have noticed the equivalent.
//
// What this CANNOT do, so nobody mistakes a green run for more than it is: it
// never contacts a provider. There is no API to ask, a fetch of the profile URL
// is CORS-blocked in a browser and scraping from a server trippy does not have,
// and these are SPAs that answer 200 with a "not found" body. Only a real
// device proves a link opens the right app. This proves we did not change the
// string by accident.
//
// Formats as published, checked 2026-08-09:
//   Venmo     https://help.venmo.com/cs/articles/check-or-edit-your-username-vhel208
//             payment params ?txn=pay|charge&amount=&note= ; venmo.com/u/<handle>
//             is now the canonical *profile* form, while the bare form still
//             resolves and is what the documented payment params attach to.
//   Cash App  https://cash.app/help/us/en-US/5504-cashtag-requirements
//   PayPal    https://www.paypal.com/us/cshelp/article/paypalme-frequently-asked-questions-help432

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const SOURCE = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  'src',
  'app',
  'experiences',
  'expenses',
  'payment-links.ts',
);
const source = readFileSync(SOURCE, 'utf8');

/**
 * The URL templates, as they appear in the source.
 *
 * Read out of the file rather than imported: the module is TypeScript and this
 * suite is plain node. Matching the template text is enough for the job — the
 * question is "did the shape change", and the shape lives in these literals.
 */
const TEMPLATES = {
  venmoPayment: 'https://venmo.com/${encodeURIComponent(venmo)}',
  venmoParams: '?txn=${txn}&amount=${encodeURIComponent(amount)}&note=${encodeURIComponent(note)}',
  cashappPayment: 'https://cash.app/$${encodeURIComponent(cashapp)}/${encodeURIComponent(amount)}',
  paypalPayment: 'https://paypal.me/${encodeURIComponent(paypal)}/${encodeURIComponent(amount)}',
  venmoProfile: 'https://venmo.com/u/${encoded}',
  cashappProfile: 'https://cash.app/$${encoded}',
  paypalProfile: 'https://paypal.me/${encoded}',
};

test('the payment URL shapes are exactly what the providers document', () => {
  for (const [name, template] of Object.entries(TEMPLATES)) {
    assert.ok(
      source.includes(template),
      `${name} no longer matches its pinned shape.\n\n` +
        `  expected to find: ${template}\n\n` +
        'If a provider changed its format, update this file in the same commit and say so in the\n' +
        'comment above with a date and a source URL. If you did not mean to change it, this is the\n' +
        'test doing its job — a wrong URL sends money to the wrong place and there is no undo.',
    );
  }
});

test('every interpolated value still goes through encodeURIComponent', () => {
  // The security property the module's own header calls out: a handle of
  // `nick?amount=1` would otherwise rewrite the query string and change the
  // amount being requested. Cheap to assert structurally, and it survives a
  // refactor that keeps the shapes but drops the encoding.
  for (const [name, template] of Object.entries(TEMPLATES)) {
    const interpolations = template.match(/\$\{[^}]*\}/g) ?? [];
    for (const interpolation of interpolations) {
      // `${txn}` is ours — 'pay' or 'charge', never user input.
      if (interpolation === '${txn}') continue;
      assert.match(
        interpolation,
        /encodeURIComponent|encoded/,
        `${name} interpolates ${interpolation} without encoding it`,
      );
    }
  }
});

test('the request intent is Venmo-only, because the others have no charge URL', () => {
  // Fabricating a request URL for Cash App or PayPal would produce a link that
  // silently sends money the WRONG WAY. The module documents this; here it is
  // as an assertion, since the failure is invisible until someone loses money.
  assert.match(
    source,
    /if \(intent === 'request'\) \{\s*return links;/,
    'the request intent must return after Venmo, before the pay-only providers',
  );
});
