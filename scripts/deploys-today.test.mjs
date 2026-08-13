import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_DEPLOYS_PER_DAY, summarizeDeploys } from './deploys-today.mjs';

/**
 * The deploy-budget counter (the 3-a-day policy, 2026-08-12).
 *
 * The counting is the part a wrong answer makes expensive in one of two ways:
 * count too high and trains stop running while budget remains; count too low
 * and the policy quietly fails at its one job. Everything here runs against a
 * fixed `now` so the local-day boundary — the deliberate design decision —
 * stays pinned.
 */

/** now = local 2026-08-12 15:00. */
const NOW = new Date(2026, 7, 12, 15, 0, 0);

/** An ISO timestamp for a LOCAL time on the given day, expressed as the API would (UTC). */
function atLocal(y, m, d, hh) {
  return new Date(y, m - 1, d, hh, 0, 0).toISOString();
}

function deploy(overrides) {
  return { context: 'production', state: 'ready', created_at: atLocal(2026, 8, 12, 10), title: 'a deploy', ...overrides };
}

test('counts only published production deploys from the LOCAL day', () => {
  const summary = summarizeDeploys(
    [
      deploy({ title: 'this morning' }),
      // Late yesterday LOCAL — after midnight UTC, which is the trap: a
      // UTC-day filter would hand out fresh budget at dinner time.
      deploy({ created_at: atLocal(2026, 8, 11, 19), title: 'yesterday evening' }),
      deploy({ context: 'deploy-preview', title: 'a preview' }),
      deploy({ state: 'building', title: 'in flight' }),
    ],
    NOW,
  );

  assert.equal(summary.todayPublished.length, 1);
  assert.equal(summary.todayPublished[0].title, 'this morning');
});

test('a build the ignore rule canceled is counted as free, never against the budget', () => {
  const summary = summarizeDeploys(
    [
      deploy({ state: 'error', error_message: "Failed during stage 'checking build content for changes': Canceled build due to no content change" }),
      deploy({ state: 'error', error_message: 'build script returned non-zero exit code' }),
    ],
    NOW,
  );

  assert.equal(summary.todayPublished.length, 0);
  // The real failure is NOT counted as canceled — a broken build masquerading
  // as a free skip would hide exactly the deploys that need attention.
  assert.equal(summary.todayCanceled, 1);
});

test('the month total spans days but not months', () => {
  const summary = summarizeDeploys(
    [
      deploy({ created_at: atLocal(2026, 8, 1, 9) }),
      deploy({ created_at: atLocal(2026, 8, 11, 9) }),
      deploy(),
      deploy({ created_at: atLocal(2026, 7, 31, 9), title: 'July' }),
    ],
    NOW,
  );

  assert.equal(summary.monthPublished, 3);
});

test('the budget is three', () => {
  // The number is the owner's policy (2026-08-12). Changing it is a decision,
  // not a tweak — this makes the change show up somewhere reviewable.
  assert.equal(MAX_DEPLOYS_PER_DAY, 3);
});
