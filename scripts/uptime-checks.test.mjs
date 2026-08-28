import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The uptime workflow's checks must remain capable of failing (F-171).
 *
 * That is not a figure of speech. Until 2026-08-10 three of its five steps were
 * green whenever the origin resolved at all: `<app-root>` is in `index.html`
 * whether or not the app boots, the CSP step grepped for the header's *name*,
 * and the deep-route step asserted a 200 that every path returned. The workflow
 * would have stayed green straight through the hour-long unstyled-CSS outage it
 * was written to catch.
 *
 * Each check below was run by hand against the live origin AND against a
 * deliberately broken input before it was written into the workflow. These
 * assertions exist because the natural direction of drift is back toward
 * something simpler that cannot fail — a `grep` is easier to read than a
 * content comparison, and looks just as reassuring when it is green.
 */

const HERE = fileURLToPath(new URL('.', import.meta.url));
const source = readFileSync(join(HERE, '..', '.github', 'workflows', 'uptime.yml'), 'utf8');

/**
 * The workflow with YAML comments stripped.
 *
 * Every assertion here is about what the workflow DOES, and this file is
 * heavily commented about what it does — so a raw-text scan reads the
 * explanation as the implementation. Verified: deleting the CSP step's
 * `public/_headers` read left the guard green, because the words survived in
 * the comment above it. Third instance of this exact mistake in one day
 * (migration-parity, storage-sweep, here), which is enough to call it a rule:
 * **a guard that reads source must strip prose first.**
 */
const workflow = source
  .split('\n')
  .filter((line) => !line.trim().startsWith('#'))
  .join('\n');

test('it fetches the assets index.html actually references', () => {
  // The replacement for `grep <app-root>`. An index.html referencing assets
  // that do not exist is a broken deploy — F-181's stale chunks, or the
  // unstyled outage — and it is the only browser-free proxy for "the app
  // works" that would have caught either.
  assert.match(workflow, /main-\[A-Z0-9\]\+\\\.js/, 'the workflow no longer extracts the main bundle name');
  assert.match(workflow, /styles-\[A-Z0-9\]\+\\\.css/, 'the workflow no longer extracts the stylesheet name');
  assert.doesNotMatch(
    workflow,
    /grep -q '<app-root>'/,
    'the app check is back to grepping <app-root>, which is present whether or not the app boots',
  );
});

test('the asset check discriminates on status and content type, not size', () => {
  // Measured: the SPA 404 body is 4,330 bytes while the real main-*.js is 6,861
  // compressed, so a size floor would happily pass a 404. Content type is what
  // separates "the asset" from "the app shell pretending to be the asset".
  assert.match(workflow, /content_type/, 'the asset check no longer inspects content type');
  assert.match(workflow, /http_code/, 'the asset check no longer inspects the status code');
});

test('the CSP check compares content, not presence', () => {
  // The OPERATIVE read, not a mention. `public/_headers` also appears in the
  // step's error message, so asserting the bare string passed against a
  // workflow whose comparison had been deleted — prose-versus-code one level
  // deeper, where the prose is a user-facing string.
  assert.match(
    workflow,
    /expected=\$\(grep [^\n]*public\/_headers/,
    'the CSP step no longer READS public/_headers — presence-only would pass a CSP that lost its hash',
  );
  assert.match(workflow, /\[ "\$served" = "\$expected" \]/, 'the CSP comparison itself is gone');
  assert.doesNotMatch(
    workflow,
    /grep -qi '\^content-security-policy:'/,
    'the CSP check is back to grepping for the header name',
  );
});

test('the CSP check has something to read, which means a checkout', () => {
  // It reads public/_headers from the working directory. This workflow had no
  // checkout at all until that step existed — every run would have failed on a
  // missing file, which is a very confusing way to discover a monitoring gap.
  assert.match(workflow, /actions\/checkout/, 'the CSP step reads the repo but nothing checks it out');
});

test('the migration parity check can actually match a healthy response', () => {
  // This one shipped broken and was caught before merge, which is the exact
  // failure mode this file exists for.
  //
  // `migration_gap` returns json_build_object output, and Postgres renders it
  // as `{"missing" : 0, "unknown" : 0}` — WITH SPACES around the colons. The
  // obvious `case "$gap" in *'"missing":0'*` therefore matches nothing, so the
  // step fails on every run including healthy ones: an alarm that cries wolf
  // permanently, which people learn to ignore faster than one that never
  // fires at all.
  //
  // So the pattern must tolerate whitespace. Asserted rather than trusted,
  // because the natural direction of drift is back toward the simpler literal
  // that reads fine and cannot work.
  const healthy = '{"missing" : 0, "unknown" : 0}';

  for (const field of ["missing", "unknown"]) {
    const pattern = new RegExp(`"${field}"\\[\\[:space:\\]\\]\\*:\\[\\[:space:\\]\\]\\*0`);
    assert.ok(
      pattern.test(workflow),
      `the parity step must match "${field}" tolerantly — json_build_object emits spaces around the colon`,
    );
  }

  // And prove the tolerant form really does match what the database sends,
  // rather than only looking tolerant.
  assert.match(healthy, /"missing"\s*:\s*0/);
  assert.match(healthy, /"unknown"\s*:\s*0/);
  assert.doesNotMatch(healthy, /"missing":0/, 'the compact form is NOT what Postgres sends');
});

test('the migration parity check reports both directions', () => {
  // Behind-main and hand-applied-SQL fail differently and need different
  // instructions. One check covering both would name the wrong remedy half
  // the time.
  assert.match(workflow, /production is BEHIND main/);
  assert.match(workflow, /production has a migration this repo does not/);
  assert.match(workflow, /rpc\/migration_gap/, 'it must call the function, not infer parity from something else');
});

test('the workflow measures its own cadence', () => {
  // The half of F-171 nothing watched: this file answers "is production
  // healthy" eight ways and could not answer "did I run". Measured 2026-08-28
  // from the runs API, the gap between scheduled runs went from a 49-minute
  // mean over 2026-08-23..26 to 502 minutes (worst 685) over the two days
  // after — the only deep watcher production has, degraded tenfold, in
  // silence, because a workflow that does not run emits no signal.
  //
  // It cannot detect an ongoing gap; nothing running can. It makes the gap loud
  // on the next run that does happen, which is the difference between finding
  // out from a report and finding out by counting API rows weeks later.
  assert.match(
    workflow,
    /actions\/workflows\/uptime\.yml\/runs/,
    'nothing reads this workflow\'s own run history — the cadence is unmeasured again',
  );
  assert.match(workflow, /actions: read/, 'the runs API read needs the actions: read scope declared');

  // Both tiers, and both numbers. They are measured rather than picked: 12h
  // sits just above the worst gap ever observed, so it is not an alarm that
  // fires daily by construction, and 3h sits comfortably above the healthy
  // median so a normal bad hour stays silent. Dropping either tier loses the
  // distinction between "GitHub is slow" and "GitHub has stopped".
  assert.match(workflow, /-gt 720/, 'the hard ceiling on the blind window is gone');
  assert.match(workflow, /-gt 180/, 'the warning tier is gone, so degradation is invisible until it is total');
});

test('the redirect rules are tested in both directions', () => {
  // A deep route must serve the app; a missing asset must 404 (F-267). Together
  // they prove the rules are ORDERED correctly, which neither shows alone — and
  // the permissive half on its own was a 200 that every path returned.
  assert.match(workflow, /\/dashboard/, 'the deep-route check is gone');
  assert.match(
    workflow,
    /assets\/images\/uptime-probe-should-404\.png/,
    'nothing asserts that a missing asset 404s — F-267 could regress silently',
  );
  assert.match(workflow, /"404"/, 'the 404 expectation is gone');
});
