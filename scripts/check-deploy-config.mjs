// Asserts that the production build and the Netlify config that serves it agree.
//
// Three defects reached production on launch day (2026-08-04), all the same
// shape: a config file that was valid, looked correct, and did not describe
// what the build actually produced. Nothing compared the two, so each was
// found by measuring a live URL hours later (F-182).
//
//   1. Angular's critical-CSS inliner rewrote the stylesheet link to
//      `media="print" onload="this.media='all'"`. The CSP blocked the inline
//      handler, the stylesheet stayed on media=print, and the site served
//      unstyled for an hour. Only production builds run the inliner, so the
//      whole local toolchain was green throughout.
//   2. `_redirects` used `/*.js`, which Netlify never matches — its splat
//      consumes the rest of the path, so a suffix after it matches nothing.
//      The rules deployed without complaint and did nothing.
//   3. Those rules now name four hashed prefixes explicitly. A build that
//      emits a fifth gets the SPA fallback's HTML at status 200 again, and
//      nothing says so.
//
// Runs against dist/, so it needs a production build first — `npm run
// verify:deploy` does both. Reads only files in the repo: it proves the build
// and the config agree, not that Netlify honours them. Only a deployed URL
// shows that, which is the standing lesson from all three defects above.

import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

const DIST = 'dist/trippy/browser';
const HEADERS = join(DIST, '_headers');
const REDIRECTS = join(DIST, '_redirects');
const INDEX = join(DIST, 'index.html');

const problems = [];
const checked = [];

if (!existsSync(INDEX)) {
  console.error(`check-deploy-config: no build at ${DIST}.\n\nRun \`npm run build\` first, or use \`npm run verify:deploy\`.`);
  process.exit(1);
}

const html = readFileSync(INDEX, 'utf8');
const headers = existsSync(HEADERS) ? readFileSync(HEADERS, 'utf8') : '';
const redirects = existsSync(REDIRECTS) ? readFileSync(REDIRECTS, 'utf8') : '';

if (!headers) problems.push(`${HEADERS} is missing from the build output — public/_headers should be copied verbatim`);
if (!redirects) problems.push(`${REDIRECTS} is missing from the build output — public/_redirects should be copied verbatim`);

const csp = /^\s*Content-Security-Policy:\s*(.+)$/m.exec(headers)?.[1] ?? '';
if (headers && !csp) problems.push(`no Content-Security-Policy line in ${HEADERS}`);

/** Directive body from the CSP, e.g. directive('script-src'). */
const directive = (name) =>
  new RegExp(`(?:^|;)\\s*${name}\\s+([^;]+)`).exec(csp)?.[1]?.trim() ?? '';

// --- 1. Inline scripts are hash-allowed -------------------------------------
//
// Defect 1's general form. Every inline <script> in the built HTML must have a
// matching sha256 in script-src. An edited theme snippet, or a new inline
// script from any future tool, fails here instead of in a browser console.
const scriptSrc = directive('script-src');
const inlineScripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);

for (const body of inlineScripts) {
  const hash = 'sha256-' + createHash('sha256').update(body).digest('base64');
  if (!scriptSrc.includes(hash)) {
    problems.push(
      `an inline <script> in the built index.html has no matching hash in script-src.\n` +
        `    add this to public/_headers:  '${hash}'`,
    );
  }
}
checked.push(`${inlineScripts.length} inline script(s) hash-allowed`);

if (scriptSrc.includes("'unsafe-inline'") || scriptSrc.includes("'unsafe-eval'")) {
  problems.push(`script-src contains 'unsafe-inline' or 'unsafe-eval' — the hashes above stop meaning anything`);
}

// --- 2. No inline event handlers --------------------------------------------
//
// Defect 1 exactly. Hashes never apply to event handler attributes, so any
// on*= in the built HTML is blocked at runtime no matter what the CSP allows.
// The attribute must be preceded by whitespace, or `content=` matches as
// "ontent=".
const handlers = [...html.matchAll(/\son([a-z]+)\s*=/gi)].map((m) => m[0].trim());
if (handlers.length > 0) {
  problems.push(
    `built index.html contains inline event handler(s): ${[...new Set(handlers)].join(', ')}\n` +
      `    CSP hashes never cover these. This is how the critical-CSS inliner\n` +
      `    (optimization.styles.inlineCritical) shipped an unstyled site.`,
  );
}
checked.push('no inline event handlers');

// --- 3. Every hashed asset prefix has a _redirects rule ---------------------
//
// Defects 2 and 3. A missing rule means a stale chunk request gets the SPA
// fallback's HTML at status 200, which nosniff then refuses — a silently dead
// navigation for anyone with the app open across a deploy.
const hashed = readdirSync(DIST).filter((f) => /-[A-Z0-9]{8}\.(js|css)$/.test(f));
const prefixes = [...new Set(hashed.map((f) => f.replace(/-[A-Z0-9]{8}\.(js|css)$/, '')))].sort();

for (const prefix of prefixes) {
  // Netlify matches a splat only at the end of a pattern, so the rule has to
  // be `/<prefix>-*`. `/*.js` is the shape that silently matched nothing.
  if (!new RegExp(`^\\s*/${prefix}-\\*\\s`, 'm').test(redirects)) {
    problems.push(
      `the build emits ${prefix}-*.js/css but ${REDIRECTS} has no rule for it.\n` +
        `    add:  /${prefix}-*  /index.html  404`,
    );
  }
}
checked.push(`${prefixes.length} hashed prefix(es) covered: ${prefixes.join(', ')}`);

for (const bad of redirects.match(/^\s*\/\*\.\S+/gm) ?? []) {
  problems.push(`${REDIRECTS} has \`${bad.trim()}\` — Netlify's splat only matches at the end, so this rule matches nothing`);
}

// --- 4. The SPA fallback is present and unforced ----------------------------
if (redirects && !/^\s*\/\*\s+\/index\.html\s+200\s*$/m.test(redirects)) {
  problems.push(`${REDIRECTS} has no plain \`/*  /index.html  200\` fallback, or it is forced with \`!\` (which would shadow real files, including /.well-known/*)`);
}
checked.push('SPA fallback present and unforced');

// --- 5. The CSP's reporting endpoint is actually routed ---------------------
//
// F-180's own version of the `/*.js` lesson. `report-uri` and `report-to` both
// deploy fine while pointing at a path nothing serves — and the failure is
// perfectly silent, because a browser never surfaces a failed report delivery.
// The endpoint would look configured and collect nothing, which is the state
// F-180 was filed about in the first place.
// `[^\s;]+`, not `\S+`: directives are semicolon-separated, so `\S+` captures
// `/api/report;` and every path comparison below silently stops matching.
const reportUri = /(?:^|;)\s*report-uri\s+([^\s;]+)/.exec(csp)?.[1] ?? '';
const reportTo = /(?:^|;)\s*report-to\s+([^\s;]+)/.exec(csp)?.[1] ?? '';

if (csp && !reportUri && !reportTo) {
  problems.push(
    `the CSP names no reporting endpoint (report-uri / report-to).\n` +
      `    A violation is then as invisible as it was before F-180.`,
  );
} else if (reportUri) {
  // Same-origin path: something must answer it ahead of the SPA fallback,
  // otherwise the report is swallowed by index.html at status 200.
  const routed =
    new RegExp(`^\\s*${reportUri}\\s+\\S+\\s+200\\s*$`, 'm').test(redirects) ||
    existsSync(join('netlify/functions', 'report.mjs'));
  if (!routed) {
    problems.push(
      `the CSP reports to ${reportUri}, but no _redirects rule and no Netlify\n` +
        `    function serves that path — the SPA fallback would answer it with HTML.`,
    );
  }

  // report-to is inert unless a Reporting-Endpoints header defines the group.
  if (reportTo && !new RegExp(`Reporting-Endpoints:.*\\b${reportTo}\\s*=`, 'm').test(headers)) {
    problems.push(
      `the CSP uses \`report-to ${reportTo}\` but no Reporting-Endpoints header defines\n` +
        `    a "${reportTo}" group — modern Chrome will send nothing.`,
    );
  }
}
checked.push(`CSP reporting endpoint ${reportUri || reportTo} is routed`);

// --- 6. External origins are allowed by the CSP -----------------------------
//
// A new fetch/image/tile host added in code but not here fails only in a
// browser, on whichever page uses it.
const SOURCE_DIRS = ['src/app', 'src/index.html', 'src/environments'];
const origins = new Set();
const scanFile = (full) => {
  for (const m of readFileSync(full, 'utf8').matchAll(/https:\/\/([a-z0-9.*-]+\.[a-z]{2,})/gi)) {
    origins.add(m[1].toLowerCase());
  }
};
const walk = (path) => {
  if (!existsSync(path)) return;
  if (!statSync(path).isDirectory()) {
    scanFile(path);
    return;
  }
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const full = join(path, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (/\.(ts|html|css)$/.test(entry.name) && !entry.name.endsWith('.spec.ts')) scanFile(full);
  }
};
for (const dir of SOURCE_DIRS) walk(dir);

// Hosts that are never fetched by the page: documentation links, attribution
// text, and the payment deep-links, which are user-initiated navigations
// governed by form-action/navigation, not by a fetch directive.
const NOT_FETCHED = new Set([
  'angular.dev', 'docs.docker.com', 'nodejs.org', 'www.openstreetmap.org',
  'venmo.com', 'cash.app', 'paypal.me', 'supabase.com', 'github.com',
  'example.com', 'evil.example', 'sign-in-disabled.invalid', 'itrippy.net',
]);

const allowed = `${directive('connect-src')} ${directive('img-src')} ${directive('media-src')} ${directive('font-src')}`;
const covered = (host) => {
  if (allowed.includes(host)) return true;
  // Wildcard entries such as https://*.tile.openstreetmap.org.
  const parts = host.split('.');
  return parts.some((_, i) => allowed.includes(`*.${parts.slice(i + 1).join('.')}`) && i === 0);
};

for (const host of [...origins].sort()) {
  if (!NOT_FETCHED.has(host) && !covered(host)) {
    problems.push(
      `source references https://${host} but no CSP fetch directive allows it.\n` +
        `    add it to connect-src/img-src/media-src in public/_headers, or to\n` +
        `    NOT_FETCHED in this script if the page never requests it.`,
    );
  }
}
checked.push(`${origins.size} external origin(s) reconciled against the CSP`);

// --- Report -----------------------------------------------------------------
if (problems.length > 0) {
  console.error('check-deploy-config: the build and the Netlify config disagree.\n');
  console.error(problems.map((p) => `  • ${p}`).join('\n\n'));
  console.error(
    '\nThese only ever fail on a deployed URL otherwise — that is F-182, and it cost\n' +
      'three production defects on 2026-08-04.',
  );
  process.exit(1);
}

console.log(`${DIST} agrees with its Netlify config:\n${checked.map((c) => `  ✓ ${c}`).join('\n')}`);
