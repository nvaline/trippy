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

// --- 3b. …and an immutable cache rule for the same prefixes (F-183) ---------
//
// Derived from the build rather than from a list, for the same reason as the
// rule above: the two files must name the same set, and a fifth prefix that
// gets one rule and not the other is the silent case. The redirect makes a
// stale chunk legible; the cache header is why it is not re-fetched in the
// first place. Losing either is invisible without measuring a live response.
//
// Comments are stripped first — the block above this list EXPLAINS which paths
// are deliberately excluded, and naming them there must not read as declaring
// them. House rule since 2026-08-10: a guard that reads source strips prose.
const headerRules = headers
  .split('\n')
  .filter((line) => !line.trimStart().startsWith('#'))
  .join('\n');

for (const prefix of prefixes) {
  const rule = new RegExp(`^\\s*/${prefix}-\\*\\s*$\\n(?:\\s+\\S.*$\\n?)*?\\s+Cache-Control:.*immutable`, 'm');
  if (!rule.test(headerRules)) {
    problems.push(
      `${prefix}-*.js/css is content-hashed but ${HEADERS} does not cache it immutably.\n` +
        `    add:  /${prefix}-*\\n      Cache-Control: public, max-age=31536000, immutable`,
    );
  }
}
checked.push(`${prefixes.length} hashed prefix(es) cached immutably`);

for (const bad of redirects.match(/^\s*\/\*\.\S+/gm) ?? []) {
  problems.push(`${REDIRECTS} has \`${bad.trim()}\` — Netlify's splat only matches at the end, so this rule matches nothing`);
}

// --- 4. The SPA fallback is present and unforced ----------------------------
if (redirects && !/^\s*\/\*\s+\/index\.html\s+200\s*$/m.test(redirects)) {
  problems.push(`${REDIRECTS} has no plain \`/*  /index.html  200\` fallback, or it is forced with \`!\` (which would shadow real files, including /.well-known/*)`);
}
checked.push('SPA fallback present and unforced');

// --- 5. External origins are allowed by the CSP -----------------------------
//
// A new fetch/image/tile host added in code but not here fails only in a
// browser, on whichever page uses it.
const SOURCE_DIRS = ['src/app', 'src/index.html', 'src/environments'];
const origins = new Set();
// Comments first. A host named in prose is not a host the page fetches, and
// the difference matters most in exactly the case that flushed it out (F-086,
// 2026-08-10): removing picsum.photos left five files *explaining* the removal,
// and this check read every explanation as the offence — demanding a CSP entry
// for the very origin the change had deleted. Its own advice would have been to
// re-add it, or to silence the host permanently in NOT_FETCHED, and both undo
// the fix. The house rule, arrived at the hard way and now in four scripts: a
// guard that reads source must strip prose before matching.
const stripComments = (text) =>
  text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .split('\n')
    .filter((line) => !/^\s*(\/\/|\*|#)/.test(line))
    .join('\n');

const scanFile = (full) => {
  for (const m of stripComments(readFileSync(full, 'utf8')).matchAll(/https:\/\/([a-z0-9.*-]+\.[a-z]{2,})/gi)) {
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
  // "Add to calendar" is an <a target=_blank> like the payment links — a
  // user-initiated navigation, never fetched by the page.
  'calendar.google.com',
  'example.com', 'evil.example', 'sign-in-disabled.invalid', 'itrippy.net',
  // The canonical hostile-host placeholder in this codebase, and the reason
  // `evil.example` is already here: it appears in `return-url.ts`'s rejected
  // shapes and in the return-url specs as an *input* the app refuses, never as
  // a host the page fetches. Spec files are skipped by the walk above, so this
  // only matters when a doc comment spells the name out in full.
  'attacker.example',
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

// --- 6. The build-skip rule cannot exclude anything that reaches the site ----
//
// `netlify.toml`'s `ignore` command skips a build when a commit range changed
// nothing that matters. The failure mode is silent and expensive: exclude a
// path that CAN reach the served site and that change simply never deploys,
// while every local check stays green and the symptom — "the live site does not
// match the repo" — looks exactly like Netlify ignoring public/_headers, which
// is a real defect this project has already spent a day on.
//
// So the paths that produce the deploy are named here, and excluding any of
// them fails. Note the check runs against the source of the rule rather than
// its effect; the effect is only observable on Netlify.
const toml = existsSync('netlify.toml') ? readFileSync('netlify.toml', 'utf8') : '';
const ignoreLine = /^\s*ignore\s*=\s*"(.*)"\s*$/m.exec(
  // Comments first — this file explains the rule at length directly above it,
  // and a raw scan reads the explanation as the rule. House rule by now.
  toml
    .split('\n')
    .filter((line) => !/^\s*#/.test(line))
    .join('\n'),
);

if (ignoreLine) {
  const rule = ignoreLine[1];
  // Everything the served output is a function of. `.nvmrc` picks Netlify's
  // Node version, the tsconfigs shape compilation, tailwind.config feeds the
  // stylesheet, and `.gitattributes` pins the LF checkout the CSP's inline
  // hash depends on (F-216) — added 2026-08-12 when the exclusion list was
  // widened, because the moment exclusions become routine is the moment one
  // of these gets excluded by someone pattern-matching.
  const MUST_BUILD = [
    'src',
    'public',
    'angular.json',
    'package.json',
    'package-lock.json',
    'netlify.toml',
    '.nvmrc',
    'tsconfig',
    'tailwind.config',
    '.gitattributes',
  ];
  const wronglyExcluded = MUST_BUILD.filter((path) =>
    new RegExp(`':\\(exclude\\)${path.replace('.', '\\.')}`).test(rule),
  );

  if (wronglyExcluded.length > 0) {
    problems.push(
      `netlify.toml's ignore rule excludes ${wronglyExcluded.join(', ')}, which the deploy is built from.\n` +
        `    A change there would silently never reach the live site, and the symptom is\n` +
        `    indistinguishable from Netlify not honouring the config at all.`,
    );
  }

  // Netlify's contract is exit 0 = skip. `git diff --quiet` also exits non-zero
  // when it ERRORS — a missing $CACHED_COMMIT_REF on a first or shallow build —
  // so the rule must be built on it rather than on anything that swallows a
  // failure into a 0. "Could not tell" has to mean "build".
  if (!/git diff --quiet/.test(rule)) {
    problems.push(
      `netlify.toml's ignore rule does not use \`git diff --quiet\`.\n` +
        `    Whatever replaces it must still exit NON-ZERO when it cannot tell, or an\n` +
        `    error becomes a silently skipped deploy.`,
    );
  }
  // Netlify sets $CACHED_COMMIT_REF to $COMMIT_REF when it has no build cache
  // to restore, and a diff of a commit against itself is empty — exit 0, skip,
  // whatever the commit changed. That cancelled #131 (a dependency security
  // fix) on 2026-11-30, three months after the last real build. So the rule
  // must refuse to skip when the two refs are equal, before it ever diffs.
  if (!/^test \\?"?\$CACHED_COMMIT_REF\\?"? != \\?"?\$COMMIT_REF\\?"? && git diff --quiet /.test(rule)) {
    problems.push(
      `netlify.toml's ignore rule does not build when $CACHED_COMMIT_REF equals $COMMIT_REF.\n` +
        `    Netlify sets them equal when it has no build cache, the diff is then empty, and\n` +
        `    the build is skipped whatever changed — how #131 never deployed. Lead with\n` +
        `    test "$CACHED_COMMIT_REF" != "$COMMIT_REF" && git diff --quiet …`,
    );
  }
  if (/\|\||;\s*(true|exit 0)/.test(rule)) {
    problems.push(
      `netlify.toml's ignore rule swallows a failure into exit 0, which turns "I could not\n` +
        `    tell whether anything changed" into "skip the deploy".`,
    );
  }

  checked.push('build-skip rule excludes only non-deploying paths, fails toward building, and builds on a cold cache');
}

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
