// RLS probe harness for the trippy-auditor agent.
//
// Runs a suite of probes against the DEV Supabase project as a normal signed-in
// user, and checks that each one is allowed or denied as expected. This is how
// an audit finding about a policy graduates from "the SQL reads like it should
// deny this" to "it was attempted and denied" — the technique that caught both
// the FOR ALL write-side gap and the storage name-scoping bug, neither of which
// was visible by reading the policy alone.
//
// Dev-only, enforced here rather than by convention:
//  - The URL and key are hard-coded constants for the dev project. There is no
//    flag, env var, or config file that can point this script at production.
//  - Probes authenticate with the publishable key as a real user, never a
//    service-role key — RLS is the thing under test, so bypassing it would make
//    every probe meaningless.
//
// Credentials come from .env.audit (gitignored) or the environment:
//   SUPABASE_AUDIT_EMAIL / SUPABASE_AUDIT_PASSWORD
// One-time setup: enable the email+password provider on the dev project and
// set a password for the dev test user (dashboard → Authentication). Dev has
// its own auth users and no real data; production auth config is untouched.
//
// Usage:
//   npm run audit:probe                                   # baseline suite
//   node scripts/audit-probe.mjs --file audit/probes/foo.mjs   # ad-hoc suite
//
// NOT `npm run audit:probe -- --file …`. In PowerShell the `--` separator does
// not survive and npm swallows `--file` as its own config, so the path arrived
// as a bare positional, this script ignored it, and it ran the BASELINE suite
// while reporting a clean pass — a green result attributed to a suite that
// never executed (F-071). The stray-argument guard below now refuses that
// invocation instead of guessing. See audit/AUDITOR-CONVENTIONS.md.
//
// A probe suite default-exports an array of:
//   { name, expect: 'deny' | 'allow' | 'empty', run(ctx) }
// where ctx = { authed, anon, userId, experienceId, state }. `state` is shared
// across probes in order, so later probes can use rows earlier ones created.
// run() returns either a supabase result ({ error, data }) — classified as
// deny (error), empty (no rows), or allow — or one of the verdict strings
// 'deny' | 'allow' | 'empty' | 'skip' directly, with an optional detail via
// { verdict, detail }. Probes that create rows clean them up themselves.

import { readFileSync, existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { createClient } from '@supabase/supabase-js';

const DEV_PROJECT_REF = 'iyajwrexifaeqqnkepvy';
const DEV_URL = `https://${DEV_PROJECT_REF}.supabase.co`;
const DEV_PUBLISHABLE_KEY = 'sb_publishable_rEN6iJin-cezdCfn705_8A_Z5iXShzT';

// Belt and braces: the constants above are the enforcement, but if anyone ever
// edits them, refuse to run against anything that isn't the dev ref.
if (!DEV_URL.includes(`https://${DEV_PROJECT_REF}.supabase.co`)) {
  console.error('audit-probe: target is not the dev project. Refusing to run.');
  process.exit(1);
}
for (const name of ['SUPABASE_URL', 'AUDIT_SUPABASE_URL']) {
  if (process.env[name] && !process.env[name].includes(DEV_PROJECT_REF)) {
    console.error(`audit-probe: ${name} is set to a non-dev project. Probes only ever run against dev; unset it.`);
    process.exit(1);
  }
}

function loadCredentials() {
  const env = { ...process.env };
  if (existsSync('.env.audit')) {
    for (const line of readFileSync('.env.audit', 'utf8').split('\n')) {
      const match = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
      if (match && !(match[1] in process.env)) {
        env[match[1]] = match[2];
      }
    }
  }

  const email = env.SUPABASE_AUDIT_EMAIL;
  const password = env.SUPABASE_AUDIT_PASSWORD;
  if (!email || !password) {
    console.error(
      'audit-probe: missing credentials. Provide SUPABASE_AUDIT_EMAIL and\n' +
        'SUPABASE_AUDIT_PASSWORD in .env.audit (gitignored) or the environment.\n\n' +
        'One-time setup: in the DEV project dashboard (Authentication → Providers),\n' +
        'enable Email+Password, then set a password for the dev test user.',
    );
    process.exit(1);
  }
  return { email, password };
}

/** Turn a probe's return value into a verdict + detail. */
function classify(result) {
  if (typeof result === 'string') {
    return { verdict: result, detail: '' };
  }
  if (result && typeof result.verdict === 'string') {
    return { verdict: result.verdict, detail: result.detail ?? '' };
  }
  if (result?.error) {
    return { verdict: 'deny', detail: result.error.message ?? String(result.error) };
  }
  const data = result?.data;
  if (data == null || (Array.isArray(data) && data.length === 0)) {
    return { verdict: 'empty', detail: '' };
  }
  return { verdict: 'allow', detail: '' };
}

async function main() {
  const fileArgIndex = process.argv.indexOf('--file');
  const suitePath =
    fileArgIndex !== -1 && process.argv[fileArgIndex + 1]
      ? resolve(process.argv[fileArgIndex + 1])
      : resolve('scripts/audit-probes/baseline.mjs');

  // Refuse the ambiguity rather than silently running the baseline: a bare
  // positional here means npm ate the --file flag (see the header note).
  const consumed = new Set(fileArgIndex === -1 ? [] : ['--file', process.argv[fileArgIndex + 1]]);
  const stray = process.argv.slice(2).filter((arg) => !consumed.has(arg));
  if (stray.length > 0) {
    console.error(
      `audit-probe: unrecognised argument "${stray[0]}".\n` +
        `If you meant to run a specific suite, npm swallowed the flag — invoke node directly:\n` +
        `  node scripts/audit-probe.mjs --file ${stray[0]}`,
    );
    process.exit(1);
  }

  const { default: probes } = await import(pathToFileURL(suitePath).href);
  if (!Array.isArray(probes) || probes.length === 0) {
    console.error(`audit-probe: ${suitePath} does not export a probe array.`);
    process.exit(1);
  }

  const { email, password } = loadCredentials();

  // Two clients: one signed in (the subject of most probes), one anonymous
  // (for "an outsider sees nothing" probes). Sessions are not persisted.
  const authed = createClient(DEV_URL, DEV_PUBLISHABLE_KEY, { auth: { persistSession: false } });
  const anon = createClient(DEV_URL, DEV_PUBLISHABLE_KEY, { auth: { persistSession: false } });

  const signIn = await authed.auth.signInWithPassword({ email, password });
  if (signIn.error) {
    console.error(
      `audit-probe: sign-in failed for ${email}: ${signIn.error.message}\n` +
        'If this is "Email logins are disabled", enable the Email+Password provider\n' +
        'on the DEV project and set a password for the test user.',
    );
    process.exit(1);
  }
  const userId = signIn.data.user.id;

  // Most probes need an experience the audit user belongs to — the seeded dev
  // experience. Probes that need one and find none should return 'skip'.
  const { data: experiences } = await authed.from('experiences').select('id').limit(1);
  const experienceId = experiences?.[0]?.id ?? null;

  const ctx = { authed, anon, userId, experienceId, state: {} };
  const results = [];

  for (const probe of probes) {
    let outcome;
    try {
      outcome = classify(await probe.run(ctx));
    } catch (error) {
      outcome = { verdict: 'error', detail: error.message ?? String(error) };
    }
    const pass = outcome.verdict === 'skip' ? null : outcome.verdict === probe.expect;
    results.push({ name: probe.name, expect: probe.expect, ...outcome, pass });
  }

  await authed.auth.signOut();

  const width = Math.max(...results.map((r) => r.name.length));
  let failed = 0;
  let skipped = 0;
  console.log(`\naudit-probe · dev (${DEV_PROJECT_REF}) · user ${email} · suite ${suitePath}\n`);
  for (const r of results) {
    const status = r.pass === null ? 'SKIP' : r.pass ? 'PASS' : 'FAIL';
    if (r.pass === false) failed++;
    if (r.pass === null) skipped++;
    const detail = r.detail ? ` — ${r.detail}` : '';
    console.log(`${status}  ${r.name.padEnd(width)}  expected ${r.expect}, got ${r.verdict}${detail}`);
  }
  console.log(
    `\n${results.length - failed - skipped} passed, ${failed} failed, ${skipped} skipped of ${results.length}`,
  );
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((error) => {
  console.error(`audit-probe: ${error.message ?? error}`);
  process.exit(1);
});
