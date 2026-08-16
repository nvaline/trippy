// Re-establish the CSP inside the Capacitor WebView (WP-A3 / AS-21).
//
// `public/_headers` is a NETLIFY response header. A WebView loading bundled
// assets receives no response headers at all, so the CSP that protects the web
// app simply is not there in the native shell (ACCEPTED.md records this as a
// measured Capacitor blocker). This restores it as a `<meta http-equiv>` in the
// bundled index.html — but ONLY in the native build pipeline (`build:ios`),
// which runs this after `ng build` and before `cap sync`. The web deploy runs
// `npm run build` and never calls this, so the served web copy is untouched and
// its inline-script hash and `verify:deploy` are unaffected.
//
// The policy is DERIVED from `_headers`, never re-typed — the derivation is the
// guard (scripts/csp-meta.test.mjs), so the two copies cannot drift silently.
// A few directives are meaningless in a meta CSP and are dropped per spec
// (a `<meta>` policy cannot express them); everything else carries over
// verbatim, including the script-src hash the inline theme snippet needs.
//
// NOTE (device spike, WP-A7): Capacitor serves from `capacitor://localhost`, so
// `'self'` resolves to that origin. Whether the WebView's own bridge needs any
// scheme added (e.g. to default-src) is a real question only a device answers;
// this injector produces the _headers-derived baseline, and any WebView-only
// addition is a documented follow-up, not a silent divergence.

import { readFileSync, writeFileSync, existsSync } from 'node:fs';

// Directives a `<meta http-equiv="Content-Security-Policy">` cannot express and
// browsers ignore there (CSP Level 3, §3.3). Dropped so the meta policy is
// exactly what the WebView will actually enforce — no dead directives.
export const META_INVALID_DIRECTIVES = ['frame-ancestors', 'report-uri', 'report-to', 'sandbox'];

/** Pull the Content-Security-Policy value out of a `_headers` file body. */
export function cspFromHeaders(headersText) {
  // Comment lines first — house rule: a guard that reads source strips prose
  // (`_headers` documents its rules at length in `#` lines above them).
  const body = headersText
    .split('\n')
    .filter((line) => !/^\s*#/.test(line))
    .join('\n');
  const match = /Content-Security-Policy:\s*(.+)/i.exec(body);
  if (!match) {
    throw new Error('inject-csp-meta: no Content-Security-Policy found in _headers');
  }
  return match[1].trim();
}

/** Turn a header CSP into the meta-safe policy: same directives, minus the ones a meta cannot express. */
export function metaCspFromHeaders(headersText) {
  const csp = cspFromHeaders(headersText);
  const kept = csp
    .split(';')
    .map((d) => d.trim())
    .filter((d) => d.length > 0)
    .filter((d) => {
      const name = d.split(/\s+/, 1)[0].toLowerCase();
      return !META_INVALID_DIRECTIVES.includes(name);
    });
  return kept.join('; ');
}

// --- main: inject into a built index.html --------------------------------
// Only invoked by build:ios, never by the web build.
if (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}` || process.argv[1]?.endsWith('inject-csp-meta.mjs')) {
  const headersPath = 'public/_headers';
  const indexPath = process.argv[2] ?? 'dist/trippy/browser/index.html';

  if (!existsSync(indexPath)) {
    console.error(`inject-csp-meta: ${indexPath} not found — run after \`ng build\`.`);
    process.exit(1);
  }

  const meta = metaCspFromHeaders(readFileSync(headersPath, 'utf8'));
  const tag = `<meta http-equiv="Content-Security-Policy" content="${meta}">`;

  let html = readFileSync(indexPath, 'utf8');
  if (/http-equiv="Content-Security-Policy"/i.test(html)) {
    // Idempotent: replace an existing injected tag rather than stacking a second.
    html = html.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/i, tag);
  } else {
    html = html.replace(/<head>/i, `<head>${tag}`);
  }
  writeFileSync(indexPath, html);
  console.log(`inject-csp-meta: wrote a ${meta.length}-char meta CSP into ${indexPath}`);
}
