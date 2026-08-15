// Which machine is this session on, and what does it hold?
//
// Run with `node scripts/whereami.mjs`. Deliberately NOT an npm script:
// package.json is a build input, and this file earning a line there would turn
// a docs-class change into a production deploy.
//
// trippy is developed from two machines — a Windows desktop and a MacBook —
// and the assistant's per-session memory does not travel between them. The
// repo is the only shared brain, so cross-machine facts live in CLAUDE.md's
// "The two machines" section, and this script is how a session (or the owner)
// measures the CURRENT machine instead of recalling the other one.
//
// Everything printed is safe to paste into an issue or a session: credential
// VALUES never appear — only which keys exist, plus the dev-account emails,
// because the same DEV_USER_n variable names map to DIFFERENT accounts on the
// two machines and that mapping has already cost a debugging detour.
//
// Read-only by design. It measures; it does not grade or fix.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { hostname, platform, release, arch } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * One tool's first non-empty output line, or null when it is not installed.
 *
 * Two Windows lessons are baked in: `npm` and `supabase` are `.cmd` shims
 * there, which execFileSync cannot spawn without the suffix; and `schtasks`
 * opens its output with a BLANK line, so taking output[0] reports a task that
 * exists as absent.
 */
function probe(command, args) {
  // Two attempts on Windows: a real .exe spawns directly, but npm and
  // supabase are .cmd shims, which Node refuses to spawn without a shell
  // (the 2024 EINVAL hardening). shell:true is safe here — every argument
  // is a fixed literal in this file.
  const attempts = platform() === 'win32' ? [{ shell: false }, { shell: true }] : [{ shell: false }];
  for (const { shell } of attempts) {
    try {
      const out = execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], shell });
      return out.split('\n').map((line) => line.trim()).find(Boolean) ?? null;
    } catch {
      // try the next spawn mode
    }
  }
  return null;
}

const isWindows = platform() === 'win32';

console.log('=== machine ===');
console.log(`host:     ${hostname()}`);
console.log(`platform: ${platform()} ${release()} (${arch()})`);
console.log(`shell:    ${isWindows ? 'PowerShell 5.1 primary + Git Bash (see CLAUDE.md quirks)' : process.env.SHELL ?? 'unknown'}`);

console.log('\n=== toolchain ===');
console.log(`node:     ${process.version}`);
console.log(`npm:      ${probe('npm', ['--version']) ?? 'NOT FOUND'}`);
console.log(`git:      ${probe('git', ['--version']) ?? 'NOT FOUND'}`);
console.log(`gh:       ${probe('gh', ['--version']) ?? 'NOT FOUND'}`);
console.log(`supabase: ${probe('supabase', ['--version']) ?? 'NOT FOUND'}`);

// gpg is sourced differently per machine: Git for Windows ships one off PATH
// here; Homebrew puts one on PATH on the Mac. db:backup's gpgTool() knows the
// Windows fallback — this just reports what a bare `gpg` resolves to.
const gpg = probe('gpg', ['--version']);
const gitForWindowsGpg = isWindows && existsSync('C:\\Program Files\\Git\\usr\\bin\\gpg.exe');
console.log(`gpg:      ${gpg ?? (gitForWindowsGpg ? 'not on PATH (Git for Windows copy exists; gpgTool() finds it)' : 'NOT FOUND')}`);

console.log('\n=== .env.audit (key NAMES only; emails shown because the mapping differs per machine) ===');
const envPath = join(ROOT, '.env.audit');
if (!existsSync(envPath)) {
  console.log('ABSENT — probes and db scripts will refuse; see CLAUDE.md auditing section');
} else {
  const raw = readFileSync(envPath, 'utf8');
  const crlf = raw.split('\r\n').length - 1;
  // The LF rule is load-bearing: check-live-schema.mjs cannot see a CRLF line.
  console.log(`line endings: ${crlf === 0 ? 'LF (correct)' : `${crlf} CRLF LINES — check-live-schema.mjs will misread this file`}`);
  for (const line of raw.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z_0-9]+)\s*=\s*(.*?)\s*$/);
    if (!match) continue;
    const [, key, value] = match;
    console.log(key.endsWith('_EMAIL') ? `  ${key} = ${value}` : `  ${key}`);
  }
}

console.log('\n=== machine-bound duties ===');
if (isWindows) {
  const tasks = probe('schtasks', ['/query', '/tn', 'trippy nightly backup']);
  console.log(`backup task: ${tasks ? 'registered ("trippy nightly backup")' : 'NOT REGISTERED — the nightly backup runs on the Windows machine'}`);
} else {
  console.log('backup task: n/a — the nightly backup is a Windows Scheduled Task on the desktop');
  console.log('PG_BIN:      Mac psql/pg_dump live at /usr/local/opt/postgresql@17/bin (Homebrew, off PATH)');
  console.log('App Store:   Xcode work happens here (docs/app-store-roadmap.md AS-02)');
}

console.log('\nCross-machine rules live in CLAUDE.md > "The two machines".');
