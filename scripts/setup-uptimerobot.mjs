// Creates trippy's UptimeRobot monitors from code rather than by clicking.
//
// Why a script for three monitors: this repo has been bitten repeatedly by
// configuration that lives only in someone's dashboard — the Supabase auth
// settings (F-118, F-134), the Netlify build switches, the deploy-notification
// toggles. Each is real, load-bearing, and invisible to every check in CI.
// Three monitors is small enough to click and exactly small enough to forget
// what was clicked, so the definition lives here and this file is the record.
//
// It does NOT replace .github/workflows/uptime.yml. UptimeRobot's "custom
// headers" are custom *request* headers; it cannot assert that a *response*
// carries one, so the CSP check has no equivalent here and stays in the
// workflow. The workflow also stays as the free fallback if the UptimeRobot
// account lapses. What UptimeRobot buys is cadence: a real 5-minute interval
// against a GitHub cron that delivers ~1 run per 138 minutes (measured).
//
// Usage:
//   node scripts/setup-uptimerobot.mjs --dry-run   # print, call nothing
//   node scripts/setup-uptimerobot.mjs             # create what's missing
//
// Needs UPTIMEROBOT_API_KEY in .env.audit (gitignored, LF-terminated — see
// CLAUDE.md) or the environment. Use the account's *main* API key.
//
// Idempotent, matched **by URL** rather than by name: a monitor added by hand
// in the dashboard is the same check under a different label, and matching on
// name alone silently creates a second monitor pointed at the same URL.
//
// **v3 only.** The legacy v2 API cannot do this job on a current account:
//
//   - it misreports state. This account's own email alert contact comes back
//     as `status: 1` — "paused" in every client library's enum — while v3 and
//     the dashboard both say Active for the same contact id. A guard built on
//     v2's status refuses to run against a perfectly healthy account.
//   - it cannot write at all. Every `newMonitor` call fails with "You are not
//     allowed to use some settings with your current plan", including a bare
//     HTTP monitor carrying no optional settings whatsoever. Bisected: not the
//     keyword type, not the custom headers, not the alert-contact syntax. v2
//     writes are simply unavailable here.
//
// v3's create schema is not published (no OpenAPI document is served), so the
// shape below was derived by driving the endpoint and reading its validation
// errors, then confirmed by reading each created monitor back. The probe
// monitors made during that were deleted. Required fields turn out to be
// friendlyName, url, type, interval and timeout; the API defaults the rest.

import { readFileSync, existsSync } from 'node:fs';

const API = 'https://api.uptimerobot.com/v3';
const SECRETS_FILE = '.env.audit';

/** Free plan's floor, and the whole reason for using this instead of cron. */
const INTERVAL_SECONDS = 300;

/** Required by the API; 30s is what it defaults a monitor to anyway. */
const TIMEOUT_SECONDS = 30;

const MONITOR_TYPE = { http: 'HTTP', keyword: 'KEYWORD' };

// Reads backwards and is correct: a keyword monitor alerts when its condition
// is MET, so "alert when <app-root> does NOT exist" is the check wanted here.
// Inverted, it would be green precisely when the site is broken — worse than
// no monitor, hence naming it rather than passing the string inline.
const ALERT_WHEN_MISSING = 'ALERT_NOT_EXISTS';

// The production publishable key, already shipped in the client bundle and
// public by design (RLS is the boundary, not this key). Inline for the same
// reason it is inline in the workflow: it is not a secret, and putting it in
// .env.audit would imply it is one.
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_8fMvSPx1myYVRW7nF7M5Sw_x_--TAWO';
const SUPABASE_PROJECT = 'mbbgexgpxcljjukjkgav';
// Dev's, for its keep-alive only — likewise publishable, from environment.development.ts.
const DEV_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_rEN6iJin-cezdCfn705_8A_Z5iXShzT';
const DEV_SUPABASE_PROJECT = 'iyajwrexifaeqqnkepvy';

/**
 * Three of the workflow's four checks. The CSP one is absent on purpose —
 * see the header comment.
 *
 * Both page checks are *keyword* monitors, not plain HTTP. A plain check
 * passes on any 200, and the failure this needs to catch is a 200 that serves
 * the wrong thing: F-181's superseded-chunk case answered 200 with the app
 * shell, and a broken SPA fallback would answer 200 with something that is not
 * the app. Asserting `<app-root>` is what makes the check mean "trippy is
 * being served" rather than "a web server replied".
 */
const MONITORS = [
  {
    friendlyName: 'trippy — apex serves the app',
    url: 'https://itrippy.net/',
    type: MONITOR_TYPE.keyword,
    keywordType: ALERT_WHEN_MISSING,
    keywordValue: '<app-root>',
    // Required whenever keywordType is set. Insensitive on purpose: the tag is
    // lowercase in every build today, and nothing else on the page could match
    // it by accident, so there is no precision to gain and a rename-by-casing
    // to lose.
    keywordCaseType: 'CaseInsensitive',
  },
  {
    // The deep route proves public/_redirects is still doing its job. Same
    // keyword, different path: a 404 page would also be a 200 here.
    friendlyName: 'trippy — SPA fallback serves deep routes',
    url: 'https://itrippy.net/dashboard',
    type: MONITOR_TYPE.keyword,
    keywordType: ALERT_WHEN_MISSING,
    keywordValue: '<app-root>',
    // Required whenever keywordType is set. Insensitive on purpose: the tag is
    // lowercase in every build today, and nothing else on the page could match
    // it by accident, so there is no precision to gain and a rename-by-casing
    // to lose.
    keywordCaseType: 'CaseInsensitive',
  },
  {
    // Catches the free tier's week-of-inactivity pause, which nothing else
    // surfaces until a user meets a dead login form. The apikey header is
    // required: without it this endpoint answers 401 on both projects, which
    // is what made the workflow's first version fail every run.
    friendlyName: 'trippy — production Supabase auth',
    url: `https://${SUPABASE_PROJECT}.supabase.co/auth/v1/health`,
    type: MONITOR_TYPE.http,
    customHttpHeaders: { apikey: SUPABASE_PUBLISHABLE_KEY },
  },
  // Portfolio-mode KEEP-ALIVES (2026-11-30), one per project. Supabase pauses
  // a free project after a week without *database* activity, and the auth
  // health check above may not count — GoTrue can answer it without touching
  // Postgres. These are real queries: a GET to a definer RPC that anon may
  // EXECUTE (hours_since_last_backup, audit/ACCEPTED.md), run every 5 minutes
  // from outside GitHub. Not uptime.yml: GitHub disables scheduled workflows
  // on a public repo after 60 days without a commit, which is exactly the
  // state a portfolio repo settles into. Not the nightly backup either: it is
  // tied to one desktop being on.
  //
  // The key rides in the query string because UptimeRobot only sends custom
  // headers on paid plans for some monitor types; PostgREST accepts `apikey`
  // either way. Both keys are publishable and ship in the client bundle.
  // Plain HTTP, not keyword: the point is the query happening, and dev's
  // answer (999999, never backed up there) is as good as production's.
  {
    friendlyName: 'trippy — production database keep-alive',
    url: `https://${SUPABASE_PROJECT}.supabase.co/rest/v1/rpc/hours_since_last_backup?apikey=${SUPABASE_PUBLISHABLE_KEY}`,
    type: MONITOR_TYPE.http,
  },
  {
    friendlyName: 'trippy — dev database keep-alive',
    url: `https://${DEV_SUPABASE_PROJECT}.supabase.co/rest/v1/rpc/hours_since_last_backup?apikey=${DEV_SUPABASE_PUBLISHABLE_KEY}`,
    type: MONITOR_TYPE.http,
  },
];

function readSecret(key) {
  if (process.env[key]) return process.env[key];
  if (existsSync(SECRETS_FILE)) {
    for (const line of readFileSync(SECRETS_FILE, 'utf8').split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Z_0-9]+)\s*=\s*(.*?)\s*$/);
      if (match && match[1] === key) return match[2].replace(/^["']|["']$/g, '');
    }
  }
  return null;
}

async function request(path, init = {}) {
  const response = await fetch(`${API}/${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      Accept: 'application/json',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...init.headers,
    },
  });

  const text = await response.text();

  // The free plan allows 10 requests a minute, and this script spends 2-3 per
  // run — so the only way to meet this is to re-run in quick succession, which
  // is exactly what someone iterating does. Say so instead of showing a stack.
  if (response.status === 429) {
    console.error(
      'setup-uptimerobot: rate limited by UptimeRobot (10 requests/minute on the free plan).\n' +
        'Nothing was changed. Wait a minute and re-run — this script is idempotent.',
    );
    process.exit(1);
  }

  if (!response.ok) {
    // v3 reports validation problems as a message array, and they are the
    // most useful thing in the whole exchange — surface them verbatim.
    let detail = text.slice(0, 400);
    try {
      const parsed = JSON.parse(text);
      if (parsed.message) detail = [].concat(parsed.message).join('; ');
    } catch {
      /* keep the raw body */
    }
    throw new Error(`${init.method ?? 'GET'} ${path}: HTTP ${response.status}: ${detail}`);
  }

  return text ? JSON.parse(text) : null;
}

const list = async (path) => (await request(path)).data ?? [];

const dryRun = process.argv.includes('--dry-run');
const apiKey = readSecret('UPTIMEROBOT_API_KEY');

if (!apiKey && !dryRun) {
  console.error(
    'setup-uptimerobot: no UPTIMEROBOT_API_KEY.\n\n' +
      `Add it to ${SECRETS_FILE} (gitignored) or the environment:\n` +
      '  UPTIMEROBOT_API_KEY=u1234567-abcdef...\n\n' +
      "It is the account's *main* API key (uptimerobot.com → Integrations & API).\n\n" +
      'Run with --dry-run to see what would be created without a key.',
  );
  process.exit(1);
}

if (dryRun) {
  console.log('DRY RUN: nothing will be created.\n');
  console.log(`Would ensure ${MONITORS.length} monitors exist at a ${INTERVAL_SECONDS}s interval:\n`);
  for (const monitor of MONITORS) {
    console.log(`  ${monitor.friendlyName}`);
    console.log(`    ${monitor.url}`);
    console.log(
      `    type=${monitor.type}` +
        (monitor.keywordValue ? `, alert when "${monitor.keywordValue}" is absent` : '') +
        (monitor.customHttpHeaders ? ', with an apikey request header' : ''),
    );
    console.log('');
  }
  console.log('The CSP header check is deliberately absent — UptimeRobot cannot assert a');
  console.log('response header, so .github/workflows/uptime.yml keeps that one.');
  process.exit(0);
}

// ---- alert contacts ------------------------------------------------------
// A monitor with no contact attached watches in silence, which is the one
// outcome indistinguishable from not having set this up at all.
const contacts = await list('alert-contacts');
const usable = contacts.filter((c) => String(c.status).toLowerCase() === 'active');

if (usable.length === 0) {
  const detail = contacts.length
    ? `Found ${contacts.length}, none reported Active:\n` +
      contacts.map((c) => `  • ${c.friendlyName || c.value || `id ${c.id}`} — status ${c.status}`).join('\n') +
      '\n\nActivate it in UptimeRobot → My Settings → Alert Contacts, then re-run.'
    : 'The account has no alert contact at all. Add and confirm one in\n' +
      'UptimeRobot → My Settings → Alert Contacts, then re-run.';

  console.error(
    'setup-uptimerobot: no Active alert contact, so nothing was created.\n\n' +
      detail +
      '\n\nRefusing rather than proceeding on purpose: monitors attached to no working\n' +
      'contact watch in silence, which looks exactly like a working setup until the\n' +
      'outage nobody is told about.',
  );
  process.exit(1);
}

// threshold/recurrence are required by the schema and 0/0 means "alert
// immediately, once" — the free plan's only behaviour, and the one wanted.
const assignedAlertContacts = usable.map((c) => ({ alertContactId: c.id, threshold: 0, recurrence: 0 }));
console.log(`alerting ${usable.length} contact(s): ${usable.map((c) => c.friendlyName || c.value).join(', ')}\n`);

// ---- create what's missing -----------------------------------------------
/** Trailing slashes and case differ between what a person types and what the
 *  API stores, and neither makes it a different check. */
const sameUrl = (a, b) => String(a).replace(/\/+$/, '').toLowerCase() === String(b).replace(/\/+$/, '').toLowerCase();

const before = await list('monitors');

let created = 0;
for (const monitor of MONITORS) {
  const already = before.find((m) => sameUrl(m.url, monitor.url));
  if (already) {
    const weaker = monitor.type === MONITOR_TYPE.keyword && already.type !== MONITOR_TYPE.keyword;
    console.log(
      `already covered by "${already.friendlyName || already.id}" (${already.url})` +
        (weaker
          ? ` — NOTE: a plain ${already.type} check, so it does not assert "${monitor.keywordValue}"; a 200 serving the wrong page would pass it`
          : ''),
    );
    continue;
  }

  await request('monitors', {
    method: 'POST',
    body: JSON.stringify({
      ...monitor,
      interval: INTERVAL_SECONDS,
      timeout: TIMEOUT_SECONDS,
      assignedAlertContacts,
    }),
  });
  created++;
  console.log(`created: ${monitor.friendlyName}`);
}

// ---- verify by reading back ----------------------------------------------
// Never trust the create call: this repo's standing lesson is that a write's
// own reply is not evidence the write landed the way it was meant to.
const after = await list('monitors');

const problems = [];
for (const monitor of MONITORS) {
  const live = after.find((m) => sameUrl(m.url, monitor.url));
  if (!live) {
    problems.push(`missing after creation: ${monitor.friendlyName}`);
    continue;
  }
  if (Number(live.interval) !== INTERVAL_SECONDS) {
    problems.push(`${monitor.friendlyName}: interval is ${live.interval}s, expected ${INTERVAL_SECONDS}s`);
  }
  if (!(live.assignedAlertContacts ?? []).length) {
    problems.push(`${monitor.friendlyName}: no alert contact attached — it would fail silently`);
  }
}

console.log('');
if (problems.length) {
  console.error('verification FAILED:\n  ' + problems.join('\n  '));
  process.exit(1);
}

console.log(`verified: ${MONITORS.length} URLs monitored at ${INTERVAL_SECONDS}s (${created} created this run).`);
console.log('The CSP check stays in .github/workflows/uptime.yml — UptimeRobot cannot assert a response header.');
