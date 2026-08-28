#!/usr/bin/env node
/**
 * The browser check F-171 has been open for: does production actually BOOT?
 *
 * Everything else that watches production is browser-free, and that is the
 * whole of the finding's remainder. `.github/workflows/uptime.yml` pulls the
 * hashed `main-*.js` and `styles-*.css` out of the served `index.html` and
 * fetches them, which is a good proxy and catches a half-finished deploy — but
 * a proxy is what it is. The three UptimeRobot monitors are weaker still:
 * `scripts/setup-uptimerobot.mjs` shows two of them are KEYWORD matches on
 * `<app-root>`, a string that is in `index.html` whether or not one line of
 * Angular ever runs.
 *
 * So the failure this cannot see is an app whose assets all return 200 and
 * which does not come up: a bootstrap that throws, a lazy chunk the router
 * cannot resolve (F-181's shape), a stylesheet that loads and is then refused
 * by the CSP, an environment that points somewhere dead. Every one of those
 * serves a perfect `index.html`.
 *
 * Four checks, chosen so that each fails for a DIFFERENT reason:
 *
 *   1. boots            a link that only exists after Angular bootstraps and
 *                       the lazy welcome chunk resolves. `<app-root>` is in the
 *                       static HTML; "Create account" is not.
 *   2. styled           two independent properties of that same link. The
 *                       background is `bg-indigo-600`; without the stylesheet
 *                       an `<a>` has a transparent background AND `display:
 *                       inline` rather than `block`. Two signals rather than
 *                       one because they can break separately: a CSP that
 *                       refuses the stylesheet kills both, while a partial
 *                       build could plausibly kill one. This is the check the
 *                       hour-long unstyled outage would have tripped.
 *   3. quiet            no console error, no uncaught exception, and no
 *                       `securitypolicyviolation` while the page loads. This is
 *                       the one uptime.yml structurally cannot do: it compares
 *                       the CSP header byte-for-byte against `public/_headers`,
 *                       so a header that MATCHES the repo and still blocks
 *                       something the app newly needs passes it and fails here.
 *   4. deep route       `/login` does the same, which exercises the SPA rewrite
 *                       and a second lazy chunk rather than re-testing the one
 *                       already in the shell.
 *
 * What it deliberately does NOT do: sign in. There is no production account to
 * use that is not a real person's, and creating one to watch production is a
 * worse trade than not watching this deeply. It therefore proves the app boots
 * and renders, never that a signed-in screen works. State that rather than
 * letting a green check imply it.
 *
 * Reads no secret and writes nothing — every URL it opens is public.
 *
 * Run it here:
 *
 *   npm install --prefix /tmp/pw --ignore-scripts playwright@1.55.0
 *   PLAYWRIGHT_BROWSERS_PATH=/tmp/browsers /tmp/pw/node_modules/.bin/playwright install chromium
 *   PLAYWRIGHT_MODULE=/tmp/pw/node_modules/playwright/index.mjs \
 *     PLAYWRIGHT_BROWSERS_PATH=/tmp/browsers node scripts/smoke-production.mjs
 *
 * `PLAYWRIGHT_MODULE` exists because Playwright is deliberately NOT a
 * dependency of this repo. Adding it would put a browser in the tree that
 * `npm audit --audit-level=moderate` gates on for everyone, and — the reason
 * that actually decided it — `package.json` is a Netlify build input, so
 * merging it would spend one of the three daily production deploys on a change
 * no user can see. It is installed in the job instead, and this file lives in
 * `scripts/` where the build-ignore already skips it.
 *
 * `SMOKE_ORIGIN` overrides the target, which is how the fail-first proof is
 * done: serve a copy of the site with the stylesheet link removed and watch
 * check 2 fail while 1 stays green.
 */

import { pathToFileURL } from 'node:url';

const ORIGIN = (process.env.SMOKE_ORIGIN ?? 'https://itrippy.net').replace(/\/$/, '');

/**
 * A bare specifier when Playwright is resolvable, a file:// URL when it is a
 * path. Both machines matter here: `import('C:\\...')` throws
 * ERR_UNSUPPORTED_ESM_URL_SCHEME on the Windows desktop while the same string
 * imports fine on the Mac and on the runner, so the conversion is not optional
 * even though the CI path would never notice.
 */
const MODULE = process.env.PLAYWRIGHT_MODULE
  ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href
  : 'playwright';

/**
 * Long enough for a cold lazy chunk over a slow runner link, short enough that
 * a dead app fails the job rather than hanging it. The whole run is bounded by
 * the workflow's own timeout as a backstop.
 */
const TIMEOUT_MS = Number(process.env.SMOKE_TIMEOUT_MS ?? 20000);

/** Transparent, i.e. no background was ever painted. */
const UNPAINTED = 'rgba(0, 0, 0, 0)';

const failures = [];
const note = (line) => console.log(`    ${line}`);

function check(name, condition, detail) {
  if (condition) {
    console.log(`  ok   ${name}`);
    return true;
  }
  console.log(`  FAIL ${name}`);
  failures.push(`${name} — ${detail}`);
  return false;
}

/**
 * Everything the page said about itself while it loaded. Collected per page,
 * because attaching to the browser would blur which route was noisy.
 */
function watch(page) {
  const noise = [];
  page.on('console', (message) => {
    if (message.type() === 'error') noise.push(`console.error: ${message.text()}`);
  });
  page.on('pageerror', (error) => noise.push(`uncaught: ${error.message}`));
  return noise;
}

/** Records CSP violations, which fire as events and never as console errors. */
const RECORD_CSP_VIOLATIONS = () => {
  window.__smokeCspViolations = [];
  document.addEventListener('securitypolicyviolation', (event) => {
    window.__smokeCspViolations.push(`${event.violatedDirective} blocked ${event.blockedURI || '(inline)'}`);
  });
};

async function openRoute(context, path) {
  const page = await context.newPage();
  const noise = watch(page);
  await page.addInitScript(RECORD_CSP_VIOLATIONS);
  const response = await page.goto(`${ORIGIN}${path}`, { waitUntil: 'load', timeout: TIMEOUT_MS });
  return { page, noise, status: response?.status() ?? 0 };
}

async function cspViolations(page) {
  // The init script may not have run if the document never parsed; treat an
  // absent array as "could not tell", not as "clean".
  return page.evaluate(() => window.__smokeCspViolations ?? null);
}

const { chromium } = await import(MODULE);

console.log(`smoke: ${ORIGIN}`);
const browser = await chromium.launch();
// A fresh context per run: no storage state, no service worker carried over,
// so this measures a first visit rather than a warm one.
const context = await browser.newContext();

try {
  // --- 1 + 2 + 3: the landing route ----------------------------------------
  const landing = await openRoute(context, '/');
  check('/ responds 200', landing.status === 200, `got HTTP ${landing.status}`);

  const cta = landing.page.getByRole('link', { name: 'Create account' });
  let booted = false;
  try {
    await cta.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
    booted = true;
  } catch {
    booted = false;
  }
  check(
    'the app boots (the welcome CTA renders)',
    booted,
    `no visible "Create account" link after ${TIMEOUT_MS} ms — index.html served but Angular did ` +
      `not render. The static shell being present proves nothing; this is what proves it.`,
  );

  if (booted) {
    const style = await cta.evaluate((el) => {
      const computed = getComputedStyle(el);
      return { background: computed.backgroundColor, display: computed.display };
    });
    note(`CTA computed: background=${style.background} display=${style.display}`);
    check(
      'the stylesheet applied (CTA has a painted background)',
      style.background !== UNPAINTED,
      `the CTA's background is ${style.background} — the stylesheet did not apply. This is the ` +
        `unstyled outage; the asset can return 200 and still be refused by the CSP.`,
    );
    check(
      'the stylesheet applied (CTA is a block, not an inline link)',
      style.display === 'block',
      `the CTA computes display:${style.display}; Tailwind's \`block\` did not apply. Kept ` +
        `separate from the background check because a partial stylesheet can break one and not ` +
        `the other, and one assertion cannot see that.`,
    );
  }

  const landingCsp = await cspViolations(landing.page);
  check(
    '/ raised no CSP violation',
    Array.isArray(landingCsp) && landingCsp.length === 0,
    landingCsp === null
      ? 'the violation recorder never ran — the document did not parse'
      : `blocked: ${landingCsp.join('; ')}`,
  );
  check('/ logged no error', landing.noise.length === 0, landing.noise.join(' | '));

  // --- 4: a second lazy chunk, through the SPA rewrite -----------------------
  const login = await openRoute(context, '/login');
  check('/login responds 200', login.status === 200, `got HTTP ${login.status}`);

  let loginBooted = false;
  try {
    await login.page.getByRole('heading', { name: 'Sign in' }).waitFor({ state: 'visible', timeout: TIMEOUT_MS });
    loginBooted = true;
  } catch {
    loginBooted = false;
  }
  check(
    'the deep route boots (login heading renders)',
    loginBooted,
    `no visible "Sign in" heading after ${TIMEOUT_MS} ms — the SPA rewrite served the shell but ` +
      `the route's chunk did not resolve (F-181's shape).`,
  );

  const loginCsp = await cspViolations(login.page);
  check(
    '/login raised no CSP violation',
    Array.isArray(loginCsp) && loginCsp.length === 0,
    loginCsp === null ? 'the violation recorder never ran' : `blocked: ${loginCsp.join('; ')}`,
  );
  check('/login logged no error', login.noise.length === 0, login.noise.join(' | '));
} finally {
  await context.close();
  await browser.close();
}

if (failures.length) {
  console.log('');
  for (const failure of failures) console.log(`::error::smoke: ${failure}`);
  console.log(`\n${failures.length} check(s) failed against ${ORIGIN}`);
  process.exit(1);
}

console.log(`\nall checks passed against ${ORIGIN}`);
