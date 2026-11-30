#!/usr/bin/env node
// Asserts the Supabase auth configuration that lives in no file in this repo.
//
// ## Why this exists (F-179)
//
// The auth settings are dashboard-only: signups on/off, email confirmations
// on/off, the enabled providers, the Site URL and the whole redirect boundary.
// They can drift with nothing in the repository noticing, and the Site URL
// *alone* has already been the entire vulnerability once — F-118, where
// production's default `http://localhost:3000` was delivering auth tokens to
// whatever a user happened to run on their own port 3000.
//
// All of it is **publicly measurable** with the publishable key that already
// ships inside the client bundle. That is the whole argument for this file:
// there is no credential to arrange, so the check can run anywhere, including
// a scheduled workflow that was already probing this host and checking none of
// it.
//
// ## What made it look pointless
//
// `CLAUDE.md` used to describe the redirect boundary as "not stable — three
// measurements, three shapes". If the boundary genuinely moved on its own,
// asserting it would only produce noise. That description was **wrong**: the
// auth lane's 60-measurement characterisation found deterministic behaviour and
// exactly **one** drift event ever (dev, round 8 → 9). A boundary that changes
// once is precisely the thing worth an alarm, and the belief that it changed
// constantly is part of why it went unmonitored for so long.
//
// ## Technique
//
//   GET /auth/v1/settings   -> disable_signup, mailer_autoconfirm, providers
//   GET /auth/v1/health     -> GoTrue version (reported, not asserted)
//   GET /auth/v1/verify?token=<bogus>&type=magiclink&redirect_to=<candidate>
//                           -> the allow-list's answer in the Location header
//
// The last one works because GoTrue decides the redirect target *before* it
// validates the token: Location origin == candidate means accepted, Location
// origin == Site URL means rejected — and names the Site URL on the way past.
// Entirely read-only. An invalid token consumes nothing, creates nothing and
// sends no mail, which is what makes it safe to run against production on a
// schedule.
//
// ## The rate limit, so an UNMEASURED result is not mistaken for a broken script
//
// One run makes ~13 GETs of `/auth/v1/verify`, and GoTrue budgets that endpoint
// per window: two runs a minute apart will draw a **429 with no Location
// header**. That is reported as UNMEASURED, never as a configuration change,
// and the run retries the project once after 60s before giving up. If you are
// iterating on this file, expect to wait between runs — nothing is wrong.
//
// Usage:
//   node scripts/check-auth-config.mjs                 # both projects
//   node scripts/check-auth-config.mjs --project production

import { readFileSync } from 'node:fs';

/**
 * Keys are read from the environment files rather than repeated here.
 *
 * They are not secrets — the same strings are in the shipped bundle — but a
 * copy would rot the day one is rotated, and a check asserting against a stale
 * key reports the *project* as broken. One source, which is also the one the
 * app itself uses.
 */
function readEnvironment(path) {
  const source = readFileSync(path, 'utf8');
  const url = /supabaseUrl:\s*'([^']+)'/.exec(source)?.[1];
  const key = /supabasePublishableKey:\s*'([^']+)'/.exec(source)?.[1];
  if (!url || !key) {
    throw new Error(`${path}: could not read supabaseUrl / supabasePublishableKey`);
  }
  return { url, key };
}

/**
 * What each project is supposed to be, mirroring the table in `CLAUDE.md`'s
 * "Supabase auth configuration (dashboard-only)" section.
 *
 * Keep the two in step: this file is what *fails*, that one is what a human
 * reads, and a disagreement between them is itself a finding.
 */
const EXPECTED = {
  production: {
    environment: 'src/environments/environment.ts',
    // Signups were re-enabled 2026-08-04 when hosting shipped (F-118 rollout),
    // and CLOSED 2026-11-30 for portfolio mode: the demo stays live, existing
    // accounts still sign in, nobody new joins. The UI reads this same live
    // setting (src/app/core/signup-availability.ts), so reopening is the
    // dashboard toggle plus this line — no deploy.
    disable_signup: true,
    // Confirmations ON. `mailer_autoconfirm: true` would mean an unverified
    // address could hold an account — and it is the setting that decides
    // whether signup discloses `user_already_exists` (F-135).
    mailer_autoconfirm: false,
    siteUrl: 'https://itrippy.net',
    // Google (auth roadmap phase 2) is planned but SKIPPED: `handle_new_user`
    // has no `full_name` handling, so an OAuth signup would land a profile
    // named from whatever metadata happened to arrive. Enabling a provider in
    // the dashboard alone is therefore a real defect, and this is what catches
    // it.
    providers: ['email'],
    accept: ['https://itrippy.net/dashboard', 'https://itrippy.net/login?returnUrl=%2Fx'],
    reject: [
      'https://www.itrippy.net/',
      'https://evil.itrippy.net/x',
      'https://itrippy.net.attacker.example/x',
      'https://itrippy.netlify.app/',
      'http://itrippy.net/',
      'https://evil.example/steal',
      // Production rejects even its own former default, by name.
      'http://localhost:3000/',
    ],
  },
  dev: {
    environment: 'src/environments/environment.development.ts',
    disable_signup: false,
    // Dev has confirmations OFF, which is why signup completes there without an
    // inbox — and why "check your inbox" is a state no one developing the app
    // ever sees (F-135).
    mailer_autoconfirm: true,
    siteUrl: 'http://localhost:4200',
    providers: ['email'],
    accept: ['http://localhost:4200/dashboard?x=1'],
    reject: ['https://itrippy.net/', 'http://evil.localhost:4200/x', 'https://evil.example/steal'],
  },
};

/**
 * Loopback is accepted on **both** projects, on any scheme, port and path,
 * regardless of Site URL or allow-list. That is F-134, read at the source:
 * `IsRedirectURLValid` returns `ip.IsLoopback()` before the allow-list is
 * consulted, deliberately, citing RFC 8252 §7.3, with no configuration field
 * gating it.
 *
 * **Accepted** (see `audit/ACCEPTED.md`), so this asserts the behaviour rather
 * than failing on it — and that is the point: if Supabase ever changes it, this
 * turns from a documented acceptance into a *notice*, which is the monitoring
 * half F-179 asks for. A silent improvement is still drift.
 */
const LOOPBACK_ACCEPTED = ['http://127.0.0.1:8080/x', 'http://[::1]:9999/steal'];

const BOGUS_TOKEN = 'bogus-config-check-token-do-not-use';

function originOf(raw) {
  try {
    const parsed = new URL(raw);
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return null;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Raised when a probe could not be *taken*, as opposed to taken and
 * disagreeing.
 *
 * The distinction is the difference between a useful alarm and one people learn
 * to ignore. Caught during development: a burst of probes drew a throttle, the
 * Location header came back empty, and the check reported "Site URL measured as
 * null" — which reads as *the Site URL changed*, the single most alarming thing
 * this file can say, for a condition that was nothing of the sort.
 */
class NotMeasurable extends Error {}

/**
 * One read-only probe of the allow-list.
 *
 * Retries, because the endpoint throttles a burst and a scheduled check that
 * cries wolf on a rate limit is worse than no check. A 3xx with a Location is
 * the only answer that means anything; anything else is unmeasurable rather
 * than wrong.
 */
async function probeRedirect(base, candidate, attempts = 3) {
  const url =
    `${base}/auth/v1/verify?token=${BOGUS_TOKEN}&type=magiclink` +
    `&redirect_to=${encodeURIComponent(candidate)}`;

  let last = '';
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const response = await fetch(url, { redirect: 'manual' });
      const location = response.headers.get('location');
      if (response.status >= 300 && response.status < 400 && location) {
        return location;
      }
      last = `HTTP ${response.status}${location ? '' : ' with no Location header'}`;
    } catch (error) {
      last = error.message;
    }
    if (attempt < attempts) {
      // Seconds, not milliseconds: GoTrue's throttle window on this endpoint is
      // long enough that a sub-second retry is just another rejected request.
      await sleep([1000, 3000, 8000][attempt - 1] ?? 8000);
    }
  }
  throw new NotMeasurable(`${candidate}: ${last}`);
}

async function getJson(base, path, key) {
  const response = await fetch(`${base}${path}`, { headers: { apikey: key } });
  if (!response.ok) {
    throw new Error(`${path} answered ${response.status}`);
  }
  return response.json();
}

async function checkProject(name) {
  const expected = EXPECTED[name];
  const { url: base, key } = readEnvironment(expected.environment);
  const problems = [];
  const notes = [];

  console.log(`\n=== ${name} — ${base} ===`);

  // ---- /auth/v1/settings
  const settings = await getJson(base, '/auth/v1/settings', key);

  for (const field of ['disable_signup', 'mailer_autoconfirm']) {
    const actual = settings[field];
    const want = expected[field];
    console.log(`  ${field}: ${actual}${actual === want ? '' : `   EXPECTED ${want}`}`);
    if (actual !== want) {
      problems.push(`${field} is ${actual}, expected ${want}`);
    }
  }

  const enabled = Object.entries(settings.external ?? {})
    .filter(([, on]) => on === true)
    .map(([provider]) => provider)
    .sort();
  console.log(`  providers: ${enabled.join(', ') || '(none)'}`);
  const unexpected = enabled.filter((p) => !expected.providers.includes(p));
  if (unexpected.length > 0) {
    problems.push(`unexpected auth providers enabled: ${unexpected.join(', ')}`);
  }
  const missing = expected.providers.filter((p) => !enabled.includes(p));
  if (missing.length > 0) {
    problems.push(`expected providers not enabled: ${missing.join(', ')}`);
  }

  // ---- /auth/v1/health — reported, never asserted.
  //
  // Supabase upgrades GoTrue on its own schedule and a routine bump must not
  // fail anything. But the version is *why* F-134's source reading is valid, so
  // a change is an event worth seeing in the log and re-reading that analysis
  // against.
  try {
    const health = await getJson(base, '/auth/v1/health', key);
    notes.push(`GoTrue ${health.version ?? '(version not reported)'}`);
  } catch (error) {
    problems.push(`health endpoint unreachable: ${error.message}`);
  }

  // ---- The Site URL, measured rather than trusted.
  //
  // Any rejected candidate falls back to it, so one deliberately-hostile probe
  // names it. This is the F-118 assertion: the Site URL alone was the whole
  // vulnerability, and nothing in this repo could see it.
  // Per-probe rather than per-project: one throttled candidate must not abandon
  // the rest, or a genuine boundary change could hide behind a rate limit.
  const skipped = [];
  async function locationFor(candidate) {
    await sleep(600);
    try {
      return await probeRedirect(base, candidate);
    } catch (error) {
      if (error instanceof NotMeasurable) {
        skipped.push(error.message);
        return null;
      }
      throw error;
    }
  }

  const fallback = await locationFor('https://definitely-not-allowed.example/probe');
  if (fallback === null) {
    skipped.push('Site URL could not be measured');
  } else {
    const measuredSiteUrl = originOf(fallback);
    console.log(`  Site URL: ${measuredSiteUrl}`);
    if (measuredSiteUrl !== expected.siteUrl) {
      problems.push(`Site URL measured as ${measuredSiteUrl}, expected ${expected.siteUrl}`);
    }
  }

  // ---- The boundary itself.
  for (const candidate of expected.accept) {
    const location = await locationFor(candidate);
    if (location !== null && originOf(location) !== originOf(candidate)) {
      problems.push(`should be accepted but was not: ${candidate} -> ${location}`);
    }
  }
  for (const candidate of expected.reject) {
    const location = await locationFor(candidate);
    if (location !== null && originOf(location) === originOf(candidate)) {
      problems.push(`SHOULD BE REJECTED AND WAS ACCEPTED: ${candidate}`);
    }
  }
  console.log(
    `  boundary: ${expected.accept.length} to accept, ${expected.reject.length} to reject` +
      `${skipped.length > 0 ? ` (${skipped.length} probe(s) unmeasurable)` : ' — all as expected'}`,
  );

  // ---- The accepted anomaly, asserted so a change is visible.
  for (const candidate of LOOPBACK_ACCEPTED) {
    const location = await locationFor(candidate);
    if (location !== null && originOf(location) !== originOf(candidate)) {
      notes.push(
        `NOTICE: loopback ${candidate} is no longer accepted — F-134's acceptance in ` +
          `audit/ACCEPTED.md describes behaviour that has changed. This is good news and ` +
          `still drift: re-read the entry.`,
      );
    }
  }

  if (skipped.length > 0) {
    throw new NotMeasurable(
      `${skipped.length} probe(s) could not be taken (${skipped[0]}) — ` +
        `${problems.length > 0 ? 'AND real problems were found, listed above' : 'nothing measured disagreed'}`,
    );
  }

  for (const note of notes) {
    console.log(`  ${note}`);
  }

  return problems;
}

const requested = process.argv.includes('--project')
  ? [process.argv[process.argv.indexOf('--project') + 1]]
  : Object.keys(EXPECTED);

const unknown = requested.filter((name) => !EXPECTED[name]);
if (unknown.length > 0) {
  console.error(`unknown project(s): ${unknown.join(', ')}. Known: ${Object.keys(EXPECTED).join(', ')}`);
  process.exit(2);
}

/**
 * Runs a project, and gives it one more go after a pause if anything was
 * unmeasurable.
 *
 * A whole run is ~13 probes of one endpoint and GoTrue budgets that endpoint per
 * window, so two runs close together — a scheduled one and someone checking by
 * hand — can collide. This check emails a human when it fails, and an alarm that
 * fires for a rate limit is an alarm that gets muted. One retry costs a minute
 * of a daily job and removes almost all of that.
 */
async function checkWithRetry(name) {
  try {
    return { problems: await checkProject(name), unmeasured: null };
  } catch (error) {
    if (!(error instanceof NotMeasurable)) {
      throw error;
    }
    console.log(`\n  (${name}: some probes were throttled — pausing 60s and re-measuring once)`);
    await sleep(60_000);
    try {
      return { problems: await checkProject(name), unmeasured: null };
    } catch (retryError) {
      if (retryError instanceof NotMeasurable) {
        return { problems: [], unmeasured: retryError.message };
      }
      throw retryError;
    }
  }
}

const failures = [];
const unmeasured = [];
for (const name of requested) {
  try {
    const result = await checkWithRetry(name);
    failures.push(...result.problems.map((p) => `${name}: ${p}`));
    if (result.unmeasured) {
      // Kept apart from a configuration mismatch on purpose. "I could not ask"
      // and "the answer was wrong" want different reactions, and conflating
      // them is how a check earns a reputation for false alarms.
      unmeasured.push(`${name}: ${result.unmeasured}`);
    }
  } catch (error) {
    failures.push(`${name}: ${error.message}`);
  }
}

console.log('');
if (unmeasured.length > 0) {
  for (const item of unmeasured) {
    console.error(`UNMEASURED  ${item}`);
  }
  console.error(
    `\nCould not measure the auth configuration — this is NOT a report that anything ` +
      `changed. Most likely the endpoint throttled or the project is unreachable; the ` +
      `uptime workflow's health step is the one that answers "is Supabase up".`,
  );
  process.exit(1);
}

if (failures.length > 0) {
  for (const failure of failures) {
    console.error(`FAIL  ${failure}`);
  }
  console.error(
    `\n${failures.length} auth configuration problem(s). These settings live only in the ` +
      `Supabase dashboard — fix them there, then update the table in CLAUDE.md and the ` +
      `EXPECTED block in this file so the three agree.`,
  );
  process.exit(1);
}

console.log('Auth configuration matches CLAUDE.md for every project checked.');
