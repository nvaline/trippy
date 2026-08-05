// Creates trippy's UptimeRobot monitors from code rather than by clicking.
//
// Why a script for four monitors: this repo has been bitten repeatedly by
// configuration that lives only in someone's dashboard — the Supabase auth
// settings (F-118, F-134), the Netlify build switches, the deploy-notification
// toggles. Each is real, load-bearing, and invisible to every check in CI.
// Four monitors is small enough to click and exactly small enough to forget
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
// CLAUDE.md) or the environment. Use the account's *main* API key; a
// monitor-specific key cannot create monitors.
//
// Idempotent: monitors are matched by friendly name, and an existing one is
// left alone rather than duplicated. Safe to re-run.
//
// Targets the v2 API deliberately. v3 exists and is the future, but v2 is
// stable, documented, and its request shape is a flat form POST that is easy
// to read in a log when something goes wrong. Revisit if v2 is retired.

import { readFileSync, existsSync } from 'node:fs';

const API = 'https://api.uptimerobot.com/v2';
const SECRETS_FILE = '.env.audit';

/** Free plan's floor, and the whole reason for using this instead of cron. */
const INTERVAL_SECONDS = 300;

const MONITOR_TYPE = { http: 1, keyword: 2 };
const KEYWORD_TYPE = { exists: 1, notExists: 2 };

// The production publishable key, already shipped in the client bundle and
// public by design (RLS is the boundary, not this key). Inline for the same
// reason it is inline in the workflow: it is not a secret, and putting it in
// .env.audit would imply it is one.
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_8fMvSPx1myYVRW7nF7M5Sw_x_--TAWO';
const SUPABASE_PROJECT = 'mbbgexgpxcljjukjkgav';

/**
 * Three of the workflow's four checks. The CSP one is absent on purpose —
 * see the header comment.
 *
 * Both page checks are *keyword* monitors, not plain HTTP. A plain check
 * passes on any 200, and the failure this needs to catch is a 200 that serves
 * the wrong thing: F-181's superseded-chunk case answered 200 with the app
 * shell, and a broken SPA fallback would answer 200 with something that is not
 * the app. Asserting `<app-root>` is present is what makes the check mean
 * "trippy is being served" rather than "a web server replied".
 */
const MONITORS = [
  {
    friendly_name: 'trippy — apex serves the app',
    url: 'https://itrippy.net/',
    type: MONITOR_TYPE.keyword,
    keyword_type: KEYWORD_TYPE.notExists,
    keyword_value: '<app-root>',
  },
  {
    // The deep route proves public/_redirects is still doing its job. Same
    // keyword, different path: a 404 page would also be a 200 here.
    friendly_name: 'trippy — SPA fallback serves deep routes',
    url: 'https://itrippy.net/dashboard',
    type: MONITOR_TYPE.keyword,
    keyword_type: KEYWORD_TYPE.notExists,
    keyword_value: '<app-root>',
  },
  {
    // Catches the free tier's week-of-inactivity pause, which nothing else
    // surfaces until a user meets a dead login form. The apikey header is
    // required: without it this endpoint answers 401 on both projects, which
    // is what made the workflow's first version fail every run.
    friendly_name: 'trippy — production Supabase auth',
    url: `https://${SUPABASE_PROJECT}.supabase.co/auth/v1/health`,
    type: MONITOR_TYPE.http,
    custom_http_headers: JSON.stringify({ apikey: SUPABASE_PUBLISHABLE_KEY }),
  },
];

// `keyword_type: notExists` reads backwards and is correct: UptimeRobot's
// keyword monitors alert when the condition is MET, so "alert when <app-root>
// does NOT exist" is the check we want. Getting this inverted produces a
// monitor that is green precisely when the site is broken, which is worse than
// no monitor — hence this comment rather than a bare 2.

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

async function call(endpoint, params) {
  const body = new URLSearchParams({ api_key: apiKey, format: 'json', ...params });
  const response = await fetch(`${API}/${endpoint}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Cache-Control': 'no-cache' },
    body,
  });

  const text = await response.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`${endpoint}: non-JSON reply (HTTP ${response.status}): ${text.slice(0, 300)}`);
  }

  // The API answers HTTP 200 with {"stat":"fail"} for real errors, so the
  // status code is not the arbiter — the same trap as a PostgREST 204.
  if (json.stat !== 'ok') {
    throw new Error(`${endpoint}: ${json.error?.message ?? JSON.stringify(json.error ?? json)}`);
  }
  return json;
}

const dryRun = process.argv.includes('--dry-run');
const apiKey = readSecret('UPTIMEROBOT_API_KEY');

if (!apiKey && !dryRun) {
  console.error(
    'setup-uptimerobot: no UPTIMEROBOT_API_KEY.\n\n' +
      `Add it to ${SECRETS_FILE} (gitignored) or the environment:\n` +
      '  UPTIMEROBOT_API_KEY=u1234567-abcdef...\n\n' +
      "It is the account's *main* API key (uptimerobot.com → Integrations & API →\n" +
      'Main API key). A monitor-specific key cannot create monitors.\n\n' +
      'Run with --dry-run to see what would be created without a key.',
  );
  process.exit(1);
}

if (dryRun) {
  console.log('DRY RUN: nothing will be created.\n');
  console.log(`Would ensure ${MONITORS.length} monitors exist at a ${INTERVAL_SECONDS}s interval:\n`);
  for (const monitor of MONITORS) {
    console.log(`  ${monitor.friendly_name}`);
    console.log(`    ${monitor.url}`);
    console.log(
      `    type=${monitor.type === MONITOR_TYPE.keyword ? 'keyword' : 'http'}` +
        (monitor.keyword_value ? `, alert when "${monitor.keyword_value}" is absent` : '') +
        (monitor.custom_http_headers ? ', with an apikey request header' : ''),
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
const contactsReply = await call('getAlertContacts', {});
const contacts = contactsReply.alert_contacts ?? [];

// 0 = not activated (the address has never confirmed), 1 = paused,
// 2 = active. Only 2 actually delivers, so only 2 counts as usable.
const STATUS = { 0: 'not activated — the confirmation email was never clicked', 1: 'paused', 2: 'active' };
const usable = contacts.filter((c) => String(c.status) === '2');

if (usable.length === 0) {
  // Distinguish "you have none" from "you have one that will not fire" — the
  // fix is completely different, and the second is the easy state to reach by
  // signing up and not clicking the confirmation mail.
  const detail = contacts.length
    ? 'Found ' +
      contacts.length +
      ', none of them active:\n' +
      contacts
        .map((c) => `  • ${c.friendly_name || c.value || `id ${c.id}`} — status ${c.status} (${STATUS[c.status] ?? 'unknown'})`)
        .join('\n') +
      '\n\nActivate it in UptimeRobot → My Settings → Alert Contacts (a "not activated"\n' +
      'contact needs the confirmation email clicking; a paused one needs resuming),\n' +
      'then re-run.'
    : 'The account has no alert contact at all. Add and confirm one in\n' +
      'UptimeRobot → My Settings → Alert Contacts, then re-run.';

  console.error(
    'setup-uptimerobot: no *active* alert contact, so nothing was created.\n\n' +
      detail +
      '\n\nRefusing rather than proceeding on purpose: monitors attached to no working\n' +
      'contact watch in silence, which looks exactly like a working setup until the\n' +
      'outage nobody is told about.',
  );
  process.exit(1);
}

// "id_threshold_recurrence" per contact, joined by '-'. 0_0 = alert
// immediately, once, which is what an uptime check should do.
const alertContacts = usable.map((c) => `${c.id}_0_0`).join('-');
console.log(`alerting ${usable.length} contact(s): ${usable.map((c) => c.friendly_name ?? c.value).join(', ')}\n`);

// ---- create what's missing -----------------------------------------------
const existingReply = await call('getMonitors', {});
const existing = new Map((existingReply.monitors ?? []).map((m) => [m.friendly_name, m]));

let created = 0;
for (const monitor of MONITORS) {
  const already = existing.get(monitor.friendly_name);
  if (already) {
    console.log(`exists, left alone: ${monitor.friendly_name} (id ${already.id})`);
    continue;
  }

  await call('newMonitor', {
    ...monitor,
    interval: String(INTERVAL_SECONDS),
    alert_contacts: alertContacts,
  });
  created++;
  console.log(`created: ${monitor.friendly_name}`);
}

// ---- verify by reading back ----------------------------------------------
// Never trust the create call: this repo's standing lesson is that a write's
// own reply is not evidence the write landed the way it was meant to.
const afterReply = await call('getMonitors', {});
const after = new Map((afterReply.monitors ?? []).map((m) => [m.friendly_name, m]));

const problems = [];
for (const monitor of MONITORS) {
  const live = after.get(monitor.friendly_name);
  if (!live) {
    problems.push(`missing after creation: ${monitor.friendly_name}`);
    continue;
  }
  if (Number(live.interval) !== INTERVAL_SECONDS) {
    problems.push(`${monitor.friendly_name}: interval is ${live.interval}s, expected ${INTERVAL_SECONDS}s`);
  }
  if (Number(live.type) !== monitor.type) {
    problems.push(`${monitor.friendly_name}: type is ${live.type}, expected ${monitor.type}`);
  }
}

console.log('');
if (problems.length) {
  console.error('verification FAILED:\n  ' + problems.join('\n  '));
  process.exit(1);
}

console.log(`verified: ${MONITORS.length} monitors live at ${INTERVAL_SECONDS}s (${created} created this run).`);
console.log('The CSP check stays in .github/workflows/uptime.yml — UptimeRobot cannot assert a response header.');
