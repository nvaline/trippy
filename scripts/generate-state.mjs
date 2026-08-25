#!/usr/bin/env node
/**
 * Regenerates `docs/STATE.md` — the current measured state of the repo.
 *
 * Why this exists (CM-06, see `docs/claude-md-restructure.md`): CLAUDE.md
 * carried 133 lines of hand-written point-in-time numbers — spec counts, bundle
 * sizes, migration leads, check-live readings. Its own retired policy already
 * said they were "cheap to re-measure and worthless once stale; if you cannot
 * re-run them, delete them rather than leaving them to be believed", and that
 * policy went unenforced for weeks because a convention with no mechanism is a
 * wish. `scripts/claude-md-size.test.mjs` now rejects them from CLAUDE.md, and
 * this produces the honest version instead.
 *
 * Two rules this file follows, both house rules:
 *
 * 1. **Every parser throws when its pattern does not match.** A parser that
 *    silently yields "unknown" writes a document that reads as measured and is
 *    not — strictly worse than no document. The guard-the-guard direction here
 *    is a parse that finds nothing and reports it cheerfully.
 * 2. **A measurement names its machine.** Two sections of CLAUDE.md once
 *    contradicted each other for days because each was true on its own machine.
 *
 * What it deliberately does NOT run: `db:check-live`. That reads
 * `supabase/.temp/project-ref` and so answers only for whatever was linked
 * last, and the link is global state this command must not disturb. Its row
 * says so and names the command. `db:check-parity` IS run when credentials are
 * present, because it is link-independent and reads both projects.
 *
 * Takes a few minutes: it runs the real suite and a real production build.
 * Anything less would be an estimate.
 */
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { hostname, platform } from 'node:os';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const ROOT = join(HERE, '..');

const stripAnsi = (s) => s.replace(/\u001b\[[0-9;]*[A-Za-z]/g, '');

/** Throws rather than guessing. See rule 1 in the header. */
function must(pattern, text, what) {
  const match = pattern.exec(stripAnsi(text));
  if (!match) {
    throw new Error(
      `could not read ${what} from the output — the pattern ${pattern} matched nothing.\n` +
        `    Do NOT relax this into a default: a number nobody measured is worse than an absent one.\n` +
        `    The tool's output format probably changed; fix the pattern and its test.`,
    );
  }
  return match;
}

export const parseSpecs = (out) => Number(must(/^TOTAL: (\d+) SUCCESS$/m, out, 'the spec count')[1]);

export const parseScriptTests = (out) => Number(must(/^# pass (\d+)$/m, out, 'the script-test count')[1]);

export function parseBuild(out) {
  const m = must(
    /\|\s*Initial total\s*\|\s*([\d,.]+) kB\s*\|\s*([\d,.]+) kB/,
    out,
    'the bundle size',
  );
  return { raw: m[1], transfer: m[2] };
}

export function parseFindings(out) {
  const m = must(
    /(\d+) findings, one canonical row each \(([^)]*)\)/,
    out,
    'the ledger finding count',
  );
  return { total: Number(m[1]), breakdown: m[2] };
}

/** Every project's `N/M applied` (or `up to date — N/M`), keyed by name. */
export function parseParity(out) {
  const rows = [
    ...stripAnsi(out).matchAll(/^(\w+) \(([a-z0-9]+)\): (?:up to date — )?(\d+)\/(\d+)/gm),
  ].map((m) => ({ name: m[1], ref: m[2], applied: Number(m[3]), total: Number(m[4]) }));
  if (rows.length === 0) {
    throw new Error('could not read any project row from db:check-parity output');
  }
  return rows;
}

function run(command) {
  return execSync(command, { cwd: ROOT, encoding: 'utf8', stdio: 'pipe', maxBuffer: 1e8 });
}

/** Returns {value, note} — never throws for a missing credential, which is UNMEASURED, not failure. */
function attempt(label, fn) {
  try {
    return { value: fn(), note: null };
  } catch (error) {
    return { value: null, note: String(error.message).split('\n')[0].slice(0, 160) };
  }
}

export function render(rows, meta) {
  const eol = '\r\n';
  const cell = (r) =>
    r.value === null ? `**UNMEASURED** — ${r.note ?? 'not run'}` : String(r.value);
  return [
    '# Measured state',
    '',
    '**Generated — do not edit.** Run `npm run state` to refresh; it takes a few minutes because it',
    'runs the real suite and a real production build. Anything less would be an estimate.',
    '',
    `Measured on **${meta.machine}** (${meta.platform}), ${meta.date}, at commit \`${meta.commit}\`${meta.dirty ? ' **(working tree dirty)**' : ''}.`,
    '',
    'A measurement names its machine because the two differ — see CLAUDE.md, "The two machines".',
    'Every number here is true of that commit on that machine and nothing more; re-run rather than',
    'believe a stale one. **UNMEASURED is not zero and not a pass** — it means this run could not',
    'measure it, and the reason is given.',
    '',
    '| | measured | how |',
    '|---|---|---|',
    ...rows.map((r) => `| ${r.label} | ${cell(r)} | \`${r.how}\` |`),
    '',
  ].join(eol);
}

if (process.argv[1] && process.argv[1].endsWith('generate-state.mjs')) {
  const rows = [];
  const say = (label, how, value, note = null) => {
    rows.push({ label, how, value, note });
    console.log(`  ${label.padEnd(28)} ${value ?? `UNMEASURED (${note})`}`);
  };

  console.log('measuring (this runs the suite and a real build)…');

  const specs = attempt('specs', () => parseSpecs(run('npm run test:ci')));
  say('Specs', 'npm run test:ci', specs.value, specs.note);

  const scripts = attempt('script tests', () => parseScriptTests(run('npm run test:scripts')));
  say('Script tests', 'npm run test:scripts', scripts.value, scripts.note);

  const build = attempt('build', () => parseBuild(run('npm run build')));
  say(
    'Bundle (initial)',
    'npm run build',
    build.value ? `${build.value.raw} kB raw / ${build.value.transfer} kB transfer` : null,
    build.note,
  );

  const migrations = readdirSync(join(ROOT, 'supabase', 'migrations')).filter((f) =>
    f.endsWith('.sql'),
  ).length;
  say('Migrations in the repo', 'supabase/migrations/*.sql', migrations);

  const schema = readFileSync(join(ROOT, 'supabase', 'schema.sql'), 'utf8');
  say(
    'Indexes declared',
    "grep -c '^create index' supabase/schema.sql",
    (schema.match(/^create index/gm) ?? []).length,
  );

  const findings = attempt('findings', () => parseFindings(run('npm run audit:check-ledger')));
  say(
    'Ledger findings',
    'npm run audit:check-ledger',
    findings.value ? `${findings.value.total} (${findings.value.breakdown})` : null,
    findings.note,
  );

  const parity = attempt('parity', () => parseParity(run('npm run db:check-parity')));
  say(
    'Migration parity',
    'npm run db:check-parity',
    parity.value ? parity.value.map((p) => `${p.name} ${p.applied}/${p.total}`).join(', ') : null,
    parity.note ? `needs .env.audit DB passwords — ${parity.note}` : null,
  );

  rows.push({
    label: 'Live schema (columns / policies / indexes)',
    how: 'npm run db:check-live',
    value: null,
    note:
      'deliberately not run here — it reads supabase/.temp/project-ref, so it answers only for ' +
      'whatever was linked last, and the link is global state this command must not change. ' +
      'Run it per project, checking `npm run db:which` first.',
  });

  const commit = run('git rev-parse --short HEAD').trim();
  const dirty = run('git status --porcelain').trim().length > 0;
  const date = run('git log -1 --format=%cI').trim().slice(0, 10);

  const out = render(rows, { machine: hostname(), platform: platform(), date, commit, dirty });
  writeFileSync(join(ROOT, 'docs', 'STATE.md'), out, 'utf8');
  console.log(`\ndocs/STATE.md written (commit ${commit}${dirty ? ', working tree dirty' : ''})`);
  if (!existsSync(join(ROOT, 'docs', 'STATE.md'))) process.exit(1);
}
