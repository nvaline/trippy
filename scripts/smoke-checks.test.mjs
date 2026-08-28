import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The production smoke check must keep asserting things that can fail (F-171).
 *
 * Same disease this repository has now caught three times, and the reason
 * `uptime-checks.test.mjs` exists: the natural direction of drift in a monitor
 * is back toward something simpler that reads just as reassuringly when green.
 * `<app-root>` instead of a rendered element. A header's name instead of its
 * value. A 200 that every path returns.
 *
 * The smoke check's whole justification is that it does what a curl cannot, so
 * each assertion below pins one of those four things:
 *
 *   boots       waits for an element that only exists after Angular runs
 *   styled      reads TWO computed properties, because they break separately
 *   quiet       collects console errors, uncaught exceptions AND CSP violations
 *   deep route  a second lazy chunk through the SPA rewrite
 *
 * Verified by reproduction before any of it was written in: against a mirror of
 * production with the stylesheet link stripped, `styled` failed both ways and
 * `boots` stayed green (they are genuinely independent); against a mirror
 * 404ing main-*.js, `boots` and `quiet` failed on both routes. Production
 * itself passed all eleven.
 */

const HERE = fileURLToPath(new URL('.', import.meta.url));
const read = (...parts) => readFileSync(join(HERE, '..', ...parts), 'utf8');

/**
 * Prose stripped, line count preserved. House rule, and this file is the reason
 * it keeps being restated: `scripts/smoke-production.mjs` explains every check
 * at length directly above the code that performs it, so a raw scan would find
 * `securitypolicyviolation` in a comment and call the check present after the
 * listener had been deleted.
 */
const code = (text) =>
  text
    .split('\n')
    .map((line) => {
      if (/^\s*(\*|\/\*|\/\/|#)/.test(line)) return '';
      return line.replace(/\s+(\/\/|#).*$/, '');
    })
    .join('\n');

const script = code(read('scripts', 'smoke-production.mjs'));
const workflow = code(read('.github', 'workflows', 'smoke.yml'));

test('it proves the app booted, not that HTML was served', () => {
  assert.match(
    script,
    /getByRole\('link', \{ name: 'Create account' \}\)/,
    'the boot check no longer waits for a rendered element — a string in index.html proves nothing',
  );
  assert.doesNotMatch(
    script,
    /app-root/,
    'the boot check is back to <app-root>, which is in the static HTML whether or not Angular runs',
  );
});

test('the stylesheet check reads two independent properties', () => {
  // One assertion cannot see a partially applied stylesheet. Background and
  // display fail together when the sheet is missing entirely and can fail
  // separately otherwise, which is the whole reason there are two — a property
  // guaranteed by two paths is invisible to a check watching only one.
  assert.match(script, /backgroundColor/, 'the painted-background assertion is gone');
  assert.match(script, /computed\.display/, 'the display assertion is gone');
  assert.match(
    script,
    /rgba\(0, 0, 0, 0\)/,
    'the transparent sentinel is gone — measured, that is what the CTA computes with no stylesheet',
  );
});

test('it collects console errors, uncaught exceptions and CSP violations', () => {
  // The CSP one is the reason this check exists at all: uptime.yml compares the
  // served header byte-for-byte against public/_headers, so a header that
  // MATCHES the repo and still blocks something the app newly needs passes
  // there and can only fail here.
  assert.match(script, /securitypolicyviolation/, 'CSP violations are no longer recorded');
  assert.match(script, /'pageerror'/, 'uncaught exceptions are no longer collected');
  assert.match(script, /message\.type\(\) === 'error'/, 'console errors are no longer collected');
});

test('an absent violation recorder is a failure, not a pass', () => {
  // If the document never parsed, the init script never ran and the array is
  // undefined. Reading that as "no violations" would turn the worst outcome
  // into the quietest one.
  assert.match(
    script,
    /Array\.isArray\(landingCsp\) && landingCsp\.length === 0/,
    'the CSP check no longer distinguishes "clean" from "could not tell"',
  );
});

test('it checks a deep route as well as the landing page', () => {
  assert.match(script, /'\/login'/, 'the deep-route check is gone — one lazy chunk is not the SPA rewrite');
});

test('it never signs in', () => {
  // Deliberate and worth guarding: there is no production account to use that
  // is not a real person's. A green run must not come to imply that a
  // signed-in screen works.
  for (const forbidden of [/\.fill\(/, /password/i, /signIn/i]) {
    assert.doesNotMatch(
      script,
      forbidden,
      'the smoke check appears to authenticate against production — it must stay signed-out',
    );
  }
});

test('the workflow runs the script and pins its browser', () => {
  assert.match(workflow, /node scripts\/smoke-production\.mjs/, 'the workflow no longer runs the check');
  assert.match(
    workflow,
    /playwright@\d+\.\d+\.\d+/,
    'Playwright is unpinned — a monitor whose tooling floats reports on a moving target',
  );
  assert.match(workflow, /timeout-minutes:/, 'a hung browser must fail the job rather than burn the budget');
});

test('the smoke check stays out of the shipped dependency tree', () => {
  // Not tidiness. package.json is a Netlify build input, so adding Playwright
  // would spend one of the three daily production deploys on a change no user
  // can see, and it would join the tree that `npm audit --audit-level=moderate`
  // gates on for every future PR. scripts/ is excluded by netlify.toml's
  // build-ignore, which is why the check lives there.
  const pkg = JSON.parse(read('package.json'));
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  for (const name of Object.keys(deps)) {
    assert.ok(
      !/^(playwright|@playwright\/)/.test(name),
      `${name} is in package.json. If Playwright must become a dependency, that is a deliberate ` +
        `decision about the build-input and audit surface — make it deliberately, and delete this test.`,
    );
  }
});

test('guard the guard: the parse still finds the code it judges', () => {
  // Broken toward finding nothing, every assertion above is vacuous and passes
  // forever. These are strings that obviously exist in the operative code.
  assert.ok(script.includes('chromium.launch()'), 'the script parse found no browser launch — is it still ESM?');
  assert.ok(script.length > 2000, `the script parsed to ${script.length} chars — prose stripping ate the code`);
  assert.ok(workflow.includes('runs-on:'), 'the workflow parse found no job');
  // And the stripper must actually strip, or "prose stripped" is decoration.
  assert.ok(
    !code('  // securitypolicyviolation\ncode()').includes('securitypolicyviolation'),
    'the comment stripper no longer removes a line comment',
  );
});
