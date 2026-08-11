import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * What CI is allowed to do (F-191).
 *
 * The token was already read-only when this was written — but only because the
 * repository setting `default_workflow_permissions` says so, and that setting
 * lives in **no file here**. It is one click from write, and every local check
 * would stay green through the change.
 *
 * This project has paid for that shape three times: F-118, where a Site URL in
 * a dashboard *was* the entire vulnerability; F-134, where Supabase changed
 * behaviour server-side between two audits; and F-176/F-177, two schema objects
 * no migration declared. The lesson each time was the same — a guarantee that
 * exists only in someone's settings page is not a guarantee.
 *
 * So the workflows declare their own grant, and this asserts they keep doing
 * it. A fix that relies on nobody deleting two lines has not learned the
 * lesson it was written for.
 *
 * Deliberately dependency-free parsing: no YAML library is installed, and
 * adding one to close a supply-chain finding would be an odd way to spend the
 * budget.
 */

const HERE = fileURLToPath(new URL('.', import.meta.url));
const DIR = join(HERE, '..', '.github', 'workflows');

const workflows = readdirSync(DIR)
  .filter((name) => name.endsWith('.yml') || name.endsWith('.yaml'))
  .map((name) => ({ name, raw: readFileSync(join(DIR, name), 'utf8') }));

/**
 * Lines with comments removed.
 *
 * House rule by now, five scripts deep: a guard that reads source must strip
 * prose first. These files *explain* the token rules at length, and a raw scan
 * reads the explanation as the configuration — the same defect that made
 * check:deploy demand a CSP entry for an origin that had just been deleted.
 */
const codeLines = (raw) =>
  raw
    .split('\n')
    .map((line) => (/^\s*#/.test(line) ? '' : line.replace(/\s+#.*$/, '')))
    .filter((line) => line.trim() !== '');

test('every workflow declares its own permissions', () => {
  assert.ok(workflows.length >= 3, `only ${workflows.length} workflow(s) found — is the path right?`);

  for (const { name, raw } of workflows) {
    const declares = codeLines(raw).some((line) => /^permissions:\s*$/.test(line));
    assert.ok(
      declares,
      `${name} has no top-level permissions: block, so its token is whatever the repository ` +
        `setting default_workflow_permissions happens to say — a value that appears in no file ` +
        `and can be changed without any check here noticing (F-191).`,
    );
  }
});

test('no workflow grants itself a write scope', () => {
  for (const { name, raw } of workflows) {
    const lines = codeLines(raw);
    const start = lines.findIndex((line) => /^permissions:\s*$/.test(line));
    if (start === -1) continue;

    // The block runs until the next line at column 0.
    const block = [];
    for (let i = start + 1; i < lines.length && /^\s/.test(lines[i]); i++) {
      block.push(lines[i]);
    }

    const writes = block.filter((line) => /:\s*write\b/.test(line));
    assert.deepEqual(
      writes,
      [],
      `${name} grants a write scope:\n  ${writes.join('\n  ')}\n\n` +
        `Nothing in these workflows writes anything — they lint, build, test, curl and compare. ` +
        `A write scope here is a credential handed to every dependency install script in the job.`,
    );
  }
});

test('no checkout leaves the token in .git/config', () => {
  for (const { name, raw } of workflows) {
    const lines = codeLines(raw);

    lines.forEach((line, index) => {
      if (!/-\s*uses:\s*actions\/checkout@/.test(line)) return;

      // Scan the step's own body: everything indented further than the `- uses:`
      // line, stopping at the next item at the same level.
      const indent = line.match(/^(\s*)/)[1].length;
      const body = [];
      for (let i = index + 1; i < lines.length; i++) {
        const next = lines[i].match(/^(\s*)/)[1].length;
        if (next <= indent) break;
        body.push(lines[i]);
      }

      assert.ok(
        body.some((l) => /persist-credentials:\s*false/.test(l)),
        `${name}: a checkout does not set persist-credentials: false.\n\n` +
          `actions/checkout writes the token into .git/config by default, where it outlives the ` +
          `step and is readable by everything the job runs afterwards — including the four ` +
          `dependency install scripts (@parcel/watcher, esbuild, lmdb, msgpackr-extract). ` +
          `Read-only makes it a smaller prize, not a non-prize: this repository is private.`,
      );
    });
  }
});

test('every action is pinned to a SHA', () => {
  // `@v4` is a movable tag and the repo's allowed_actions is "all" with
  // sha_pinning_required false (measured 2026-08-10). Whoever controls the tag
  // controls code that runs in the job.
  for (const { name, raw } of workflows) {
    for (const line of codeLines(raw)) {
      const match = line.match(/-?\s*uses:\s*(\S+)/);
      if (!match) continue;

      const ref = match[1];
      assert.match(
        ref,
        /@[0-9a-f]{40}$/,
        `${name} uses ${ref}, which is a movable reference. Pin it to the commit SHA the runner ` +
          `already resolves — the run log prints it for every action — and keep the version in a ` +
          `trailing comment so it stays readable.`,
      );
    }
  }
});

test('dependency install scripts do not run in CI', () => {
  // The root of F-191's title. A token scoped to read is still a credential in
  // a job running arbitrary code from four transitive dev dependencies; not
  // running that code is a smaller surface than guarding it.
  //
  // Verified before this was pinned: with --ignore-scripts the whole CI
  // sequence passes and the bundle is identical, so nothing here needs them.
  for (const { name, raw } of workflows) {
    for (const line of codeLines(raw)) {
      if (!/npm ci/.test(line)) continue;
      assert.match(
        line,
        /--ignore-scripts/,
        `${name} runs npm ci without --ignore-scripts, which executes install scripts from ` +
          `@parcel/watcher, esbuild, lmdb and msgpackr-extract inside a job holding a token ` +
          `for a private repository (F-191).`,
      );
    }
  }
});
