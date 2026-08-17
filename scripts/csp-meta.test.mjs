import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cspFromHeaders, metaCspFromHeaders, META_INVALID_DIRECTIVES } from './inject-csp-meta.mjs';

/**
 * The native WebView's CSP is DERIVED from `public/_headers` (WP-A3 / AS-21),
 * so the derivation is the guard: the header policy and the meta policy cannot
 * drift, because one is computed from the other. If a directive is added to
 * `_headers` it appears in the WebView automatically; if the injector ever
 * starts dropping something it should keep, this fails.
 */

const headers = readFileSync('public/_headers', 'utf8');
const headerCsp = cspFromHeaders(headers);
const metaCsp = metaCspFromHeaders(headers);

test('the meta policy is the header policy minus exactly the meta-invalid directives', () => {
  const headerDirectives = headerCsp
    .split(';')
    .map((d) => d.trim())
    .filter(Boolean);
  const expected = headerDirectives
    .filter((d) => !META_INVALID_DIRECTIVES.includes(d.split(/\s+/, 1)[0].toLowerCase()))
    .join('; ');
  assert.equal(metaCsp, expected, 'the meta CSP is not the header CSP minus the invalid directives');
});

test('meta-invalid directives are removed (they are silently ignored in a <meta> policy)', () => {
  for (const name of META_INVALID_DIRECTIVES) {
    assert.ok(!new RegExp(`(^|;\\s*)${name}\\b`, 'i').test(metaCsp), `${name} survived into the meta CSP`);
  }
  // frame-ancestors is the one actually present in _headers today — prove the
  // drop is real, not vacuous.
  assert.ok(/frame-ancestors/i.test(headerCsp), 'guard-the-guard: _headers no longer has frame-ancestors to drop');
});

test('the inline-script hash is preserved — the theme snippet must still run', () => {
  const hash = /'sha256-[A-Za-z0-9+/=]+'/.exec(headerCsp);
  assert.ok(hash, 'guard-the-guard: no script-src hash in _headers');
  assert.ok(metaCsp.includes(hash[0]), 'the inline-script hash was dropped — the WebView would blank on boot');
});

test('the load-bearing connect/media origins carry over — the app can still reach its backend', () => {
  // A meta CSP that lost these would render but never talk to Supabase.
  for (const needed of ['connect-src', 'media-src', "'self'"]) {
    assert.ok(metaCsp.includes(needed), `${needed} missing from the meta CSP`);
  }
  assert.ok(/supabase\.co/.test(metaCsp), 'the Supabase origins were dropped from the meta CSP');
});

test('guard-the-guard: _headers actually contains a CSP', () => {
  // A parse that quietly found nothing would make every assertion above vacuous.
  assert.ok(headerCsp.length > 100, 'the parsed header CSP is implausibly short — the parser is broken');
  assert.ok(metaCsp.length > 100, 'the meta CSP is implausibly short');
});
