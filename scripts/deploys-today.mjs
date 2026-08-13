#!/usr/bin/env node
// How much of today's deploy budget is spent — measured, not remembered.
//
// ## Why this exists
//
// Every merge to `main` that changes a build input publishes a production
// deploy. On 2026-08-12 that happened ELEVEN times in one day, against a
// budget whose recorded arithmetic ("~15 credits each, 300/month") the same
// day's measurements contradicted — 51 published deploys stood in August with
// the site still deploying. Whatever the true price, the owner set the policy:
// **at most 3 published production deploys per day**, batched into merge
// trains, with docs/tooling merges free because the build-ignore in
// netlify.toml skips them.
//
// Run this BEFORE merging any PR that touches a build input. It exits 1 when
// today's budget is spent, so a train that shouldn't leave the station gets a
// red light rather than a memory test.
//
// ## Mechanics worth knowing
//
// - Talks to the Netlify API directly with the CLI's stored token (or
//   NETLIFY_AUTH_TOKEN), not through `npx netlify api` — spawning `npx` needs
//   a shell on Windows, and cmd.exe's quoting mangles a JSON `--data`
//   argument. Found by running it, per house custom. Deliberately NOT wired
//   into CI: that would put a full-access Netlify PAT in GitHub secrets,
//   against the F-191 posture, to enforce a rule only the person merging can
//   act on anyway.
// - "Today" is the LOCAL day. The API timestamps are UTC, and a 5pm merge
//   must not get a fresh budget because UTC rolled over at dinner time.
// - A build the ignore rule canceled appears as state "error" with "Canceled
//   build due to no content change". That is the rule WORKING; it is counted
//   separately and never against the budget.

import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const SITE_ID = '2a0e7031-4e97-4b9b-9709-1d2086c2797b';

/**
 * The CLI keeps its login in a per-OS config file (env-paths layout). Checked
 * in order; NETLIFY_AUTH_TOKEN wins so an explicit choice always can.
 */
function netlifyToken() {
  if (process.env.NETLIFY_AUTH_TOKEN) {
    return process.env.NETLIFY_AUTH_TOKEN;
  }
  const candidates = [
    process.env.APPDATA && join(process.env.APPDATA, 'netlify', 'Config', 'config.json'),
    join(homedir(), 'Library', 'Preferences', 'netlify', 'config.json'),
    join(homedir(), '.config', 'netlify', 'config.json'),
  ].filter(Boolean);
  for (const path of candidates) {
    try {
      const config = JSON.parse(readFileSync(path, 'utf8'));
      for (const user of Object.values(config.users ?? {})) {
        if (user?.auth?.token) {
          return user.auth.token;
        }
      }
    } catch {
      // Try the next location; a missing file is the normal case on two of three OSes.
    }
  }
  return null;
}
export const MAX_DEPLOYS_PER_DAY = 3;

/** A Date's local calendar day as YYYY-MM-DD — never the UTC one. */
function localDay(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/**
 * Buckets a deploy list against `now`. Pure, so the counting — the part a
 * wrong answer makes expensive — is testable without an API.
 */
export function summarizeDeploys(deploys, now = new Date()) {
  const today = localDay(now);
  const month = today.slice(0, 7);

  const summary = { todayPublished: [], todayCanceled: 0, monthPublished: 0 };
  for (const deploy of deploys) {
    if (deploy.context !== 'production' || !deploy.created_at) {
      continue;
    }
    const day = localDay(new Date(deploy.created_at));
    const canceled = deploy.state === 'error' && /no content change/i.test(deploy.error_message ?? '');

    if (deploy.state === 'ready' && day.slice(0, 7) === month) {
      summary.monthPublished++;
    }
    if (day !== today) {
      continue;
    }
    if (deploy.state === 'ready') {
      summary.todayPublished.push({
        at: new Date(deploy.created_at).toTimeString().slice(0, 5),
        title: (deploy.title ?? '').split('\n')[0].slice(0, 64),
      });
    } else if (canceled) {
      summary.todayCanceled++;
    }
  }
  return summary;
}

// Only run when invoked directly, so the test can import the pure part —
// check-live-schema.mjs's arrangement.
if (process.argv[1]?.endsWith('deploys-today.mjs')) {
  const token = netlifyToken();
  if (!token) {
    console.error(
      'deploys-today: no Netlify credential found.\n' +
        '  Sign the CLI in (`npx netlify login`) or set NETLIFY_AUTH_TOKEN.',
    );
    process.exit(2);
  }

  let deploys;
  try {
    const response = await fetch(`https://api.netlify.com/api/v1/sites/${SITE_ID}/deploys?per_page=100`, {
      headers: { authorization: `Bearer ${token}` },
    });
    if (!response.ok) {
      throw new Error(`API answered ${response.status}`);
    }
    deploys = await response.json();
  } catch (error) {
    console.error(
      'deploys-today: could not read the deploy list from Netlify.\n' +
        `  ${String(error.message ?? error).split('\n')[0]}`,
    );
    process.exit(2);
  }

  const { todayPublished, todayCanceled, monthPublished } = summarizeDeploys(deploys);

  console.log(`Published production deploys today: ${todayPublished.length} of ${MAX_DEPLOYS_PER_DAY}`);
  for (const deploy of todayPublished) {
    console.log(`  ${deploy.at}  ${deploy.title}`);
  }
  if (todayCanceled > 0) {
    console.log(`Skipped by the build-ignore today: ${todayCanceled} (free — the rule working, not failures)`);
  }
  console.log(`Published this month: ${monthPublished}${deploys.length >= 100 ? '+ (list truncated at 100)' : ''}`);

  if (todayPublished.length >= MAX_DEPLOYS_PER_DAY) {
    console.error(
      `\nToday's deploy budget is SPENT. Hold app-touching merges for tomorrow's first train,\n` +
        'or fold the change into a PR that has not merged yet. Docs/audit/scripts/supabase-only\n' +
        'merges are still free — the build-ignore skips them.',
    );
    process.exit(1);
  }
}
