import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The suite must stay randomised AND reproducible (F-269).
 *
 * Those two properties pull in opposite directions, which is why they need a
 * guard rather than a comment. Random ordering is what catches a spec depending
 * on the leftovers of whichever spec ran before it. An unreported seed is what
 * makes such a failure impossible to investigate: the order that produced it is
 * gone when the run ends, and the next run asks a different question.
 *
 * F-269 sat in exactly that state through two sessions — one avatar-spec failure
 * inside a full suite, seven candidate mechanisms eliminated by measurement, and
 * no way to replay the run that produced it.
 *
 * The drift this exists to stop is specific and tempting: **the obvious way to
 * "fix" a flaky suite is to turn random ordering off.** That makes the symptom
 * disappear while retiring a whole defect class, and nothing else here would
 * notice.
 */

const HERE = fileURLToPath(new URL('.', import.meta.url));
const REPO = join(HERE, '..');

const source = readFileSync(join(REPO, 'karma.conf.js'), 'utf8');
const angularJson = JSON.parse(readFileSync(join(REPO, 'angular.json'), 'utf8'));

/**
 * Comments stripped first — the house rule, and this file is the reason it is a
 * house rule seven times over: karma.conf.js explains `random: true` and the
 * seed at length in prose, so a raw-text scan would pass on the explanation
 * alone with the config deleted.
 */
const config = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

test('angular.json actually points at the config', () => {
  // Without this the file is inert and every assertion below is theatre.
  const options = angularJson.projects.trippy.architect.test.options;
  assert.equal(options.karmaConfig, 'karma.conf.js', 'the test target no longer uses karma.conf.js');
});

test('spec order stays randomised', () => {
  assert.match(config, /random:\s*true/, 'random ordering was turned off — see the note above; this is the tempting wrong fix');
});

test('the seed is taken from the environment, so a failing order can be replayed', () => {
  assert.match(config, /process\.env\.JASMINE_SEED/, 'JASMINE_SEED is no longer read, so no run can be reproduced');
  assert.match(config, /seed,?\s*\n|seed:/, 'the seed is no longer passed to jasmine');
});

test('the seed is printed, and printed to stdout rather than through a reporter', () => {
  // The case that matters is a run that dies before any reporter emits — a
  // crashed or hung browser — which is precisely when the order is most worth
  // having.
  assert.match(config, /console\.log/, 'the seed is no longer printed, so a red CI run does not tell you how to replay it');
  assert.match(config, /JASMINE_SEED=/, 'the printed line no longer carries the replay command');
});

test('the built-in Angular config is still replicated', () => {
  // THE TRAP, encoded. `@angular/build:karma` does not merge a user config into
  // its generated one:
  //
  //     const karmaOptions = options.karmaConfig ? {} : getBuiltInKarmaConfig(...)
  //
  // Supplying karmaConfig at all replaces the built-in config with `{}`. A file
  // containing only `config.set({})` yields `Uncaught ReferenceError: describe
  // is not defined`, because the jasmine framework is never loaded. Verified by
  // doing it.
  assert.match(config, /frameworks:\s*\[\s*'jasmine'\s*\]/, 'the jasmine framework declaration is gone — every spec will fail with "describe is not defined"');
  for (const plugin of ['karma-jasmine', 'karma-chrome-launcher', 'karma-jasmine-html-reporter', 'karma-coverage']) {
    // The whole require call, not a substring. `includes('karma-jasmine')` is
    // satisfied by `require('karma-jasmine-html-reporter')`, so the version of
    // this check that scanned for bare names stayed green while the jasmine
    // plugin itself was deleted — found by mutating it, which is the only way
    // that class of hole ever shows up.
    assert.ok(
      config.includes(`require('${plugin}')`),
      `the ${plugin} plugin is no longer registered`,
    );
  }
});
