// whereami.mjs runs everywhere and never leaks a secret.
//
// Run with `npm run test:scripts`, which is a CI step — which is itself the
// point: CI is a third "machine" (Linux, no .env.audit), and the script must
// report any machine honestly rather than crash on the ones it wasn't written
// on. The secrecy assertion is the load-bearing one: the script prints key
// NAMES and dev-account emails by design, and must never print a value line
// for anything else.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'whereami.mjs');

test('whereami runs cleanly and prints every section on this platform', () => {
  const out = execFileSync(process.execPath, [SCRIPT], { encoding: 'utf8' });

  for (const section of ['=== machine ===', '=== toolchain ===', '=== .env.audit', '=== machine-bound duties ===']) {
    assert.ok(out.includes(section), `missing section: ${section}`);
  }
  assert.ok(out.includes('The two machines'), 'must point at the CLAUDE.md section');
});

test('whereami never prints a credential value', () => {
  const out = execFileSync(process.execPath, [SCRIPT], { encoding: 'utf8' });

  // Only *_EMAIL keys may carry a value. Any other `KEY = value` line under
  // the env section is a leak — passwords, service-role keys, the backup
  // passphrase all live in that file.
  const valueLines = out
    .split('\n')
    .filter((line) => /^\s{2}[A-Z_0-9]+ = /.test(line))
    .filter((line) => !/^\s{2}[A-Z_0-9]*_EMAIL = /.test(line));

  assert.deepEqual(valueLines, [], `non-email values printed: ${valueLines.join(' | ')}`);
});
