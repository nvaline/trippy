// A failed WRITE never tells the user to "Try again" without looking at the error.
//
// Run with `npm run test:scripts`, which is a CI step.
//
// F-287: twenty write-path handlers across the experience stores set a bare
// "… Try again." and returned, while seven of their neighbours in the same
// directory routed through describeWriteError/describeRpcWriteError. A user who
// pressed Join on an event somebody had already invited them to was told to
// retry something that failed identically every time.
//
// The finding's own framing was "class, not instance", and this is the class
// written down. Its check is literally the grep the finding used, inverted:
//
//   grep -n "Try again" src/app/experiences/**/*.store.ts | grep -v describe
//
// A static check rather than a spec per handler, for the same reason
// modal-dismiss.test.mjs is: twenty handlers across five stores would be twenty
// harnesses each proving one thing, and none of them would cover the
// twenty-first written next month by copying whichever neighbour is nearest.
//
// What it cannot see: whether the handler re-reads. That is behaviour, and
// write-failure-reconcile.spec.ts covers it — this half is only the message.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const STORES = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'app', 'experiences');

/**
 * Source with comments blanked, keeping line numbers intact.
 *
 * The house rule, and this guard needs it more than most: the handlers that
 * were FIXED explain what they were fixed from, so several comments in these
 * very files contain the words this scans for. modal-dismiss.test.mjs failed at
 * a line number inside an English paragraph before it learned the same lesson —
 * a guard that reads source must strip prose first.
 *
 * Replaced with blank lines rather than removed, so a reported line number
 * still points at the offending line in the real file.
 */
function code(path) {
  return readFileSync(path, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, ''))
    .split('\n')
    .map((line) => (/^\s*\/\//.test(line) ? '' : line))
    .join('\n');
}

/**
 * Every `*.store.ts` under `experiences/`, at any depth.
 *
 * RECURSIVE, and that is not incidental. This scan was flat, which was correct
 * for exactly as long as the stores sat directly in `experiences/`. The moment
 * they moved into per-feature subdirectories the filter would have matched
 * nothing — no directory name ends in `.store.ts` — and the main assertion
 * below would have passed against ZERO files while reading as green. That is
 * the "broken toward finding nothing demands nothing" failure, on the guard
 * that enforces F-287. Hence the floor in the first test.
 */
function storeFiles() {
  const found = [];
  for (const entry of readdirSync(STORES, { withFileTypes: true, recursive: true })) {
    if (entry.isFile() && entry.name.endsWith('.store.ts')) {
      found.push(join(entry.parentPath ?? entry.path, entry.name));
    }
  }
  return found;
}

/**
 * The loaders, which are allowed to say "Try again" — and should.
 *
 * A read that failed is usually transient, retrying is exactly the right
 * advice, and the shopping tab puts a real Retry button behind this state. The
 * rule is about WRITES: a write that lost a race does not become allowed by
 * being repeated.
 *
 * Matched on the enclosing function name rather than a list of line numbers,
 * so it survives the file moving around.
 */
const READ_PATHS = /^\s*(private |protected |public )?async (load|loadItinerary|loadIdeas|loadPhotos|loadMore|loadChatMessages|loadHandles|loadPendingFriendInvites)\b/;

/** The name of the function a given line sits inside, by scanning backwards. */
function enclosingFunction(lines, index) {
  for (let i = index; i >= 0; i--) {
    const match = lines[i].match(/^\s{2}(?:private |protected |public )?(?:async |readonly )?([A-Za-z_][\w]*)\s*[(=]/);
    if (match) return { name: match[1], line: lines[i] };
  }
  return null;
}

test('the scan finds the stores at all (guard the guard)', () => {
  // The floor this file lacked. Everything below reasons about the CONTENTS of
  // these files, so a scan returning [] makes every one of those assertions
  // vacuous — green, and enforcing nothing. Stated as its own named test so
  // the failure says "the scan found 0 stores" rather than surfacing three
  // files later as a confusing complaint about a stale exemption.
  const files = storeFiles();
  assert.ok(
    files.length >= 8,
    `found ${files.length} *.store.ts under experiences/ — the scan is broken, not the app`,
  );
  for (const name of ['itinerary.store.ts', 'expenses.store.ts', 'timeline-photo.store.ts']) {
    assert.ok(
      files.some((file) => file.endsWith(name)),
      `${name} exists but the scan missed it`,
    );
  }
});

test('every write-path failure message goes through the error policy', () => {
  const offenders = [];

  for (const file of storeFiles()) {
    const lines = code(file).split('\n');

    lines.forEach((line, index) => {
      if (!line.includes('Try again')) return;
      // The fallback argument of describeWriteError/describeRpcWriteError is
      // the intended use, and it may wrap onto the line above.
      const context = `${lines[index - 1] ?? ''}\n${line}`;
      if (context.includes('describeWriteError') || context.includes('describeRpcWriteError')) return;

      const enclosing = enclosingFunction(lines, index);
      if (enclosing && READ_PATHS.test(enclosing.line)) return;

      offenders.push(`${file.split(/[\\/]/).pop()}:${index + 1} in ${enclosing?.name ?? '<unknown>'}`);
    });
  }

  assert.deepEqual(
    offenders,
    [],
    `These write failures say "Try again" without reading the error (F-287).\n` +
      `Route them through describeWriteError (or describeRpcWriteError for an RPC), and\n` +
      `re-read when isStaleStateError(error) — a correct message beside state that\n` +
      `contradicts it is still wrong:\n  ${offenders.join('\n  ')}`,
  );
});

test('the guard can actually see a violation', () => {
  // Guard the guard. A parse that silently matches nothing demands nothing and
  // passes for ever — which is how the original twenty accumulated under a
  // policy everyone believed was applied. policyless-tables.test.mjs carries
  // the same pairing for the same reason.
  const lines = [
    '  async removeThing(id) {',
    '    const { error } = await this.client.from("x").delete().eq("id", id);',
    '    if (error) {',
    '      this.error.set("Couldn\'t remove that. Try again.");',
    '      return;',
    '    }',
    '  }',
  ];

  const hit = lines.findIndex((line) => line.includes('Try again'));
  const enclosing = enclosingFunction(lines, hit);

  assert.equal(enclosing?.name, 'removeThing', 'the enclosing-function scan must find the method');
  assert.ok(!READ_PATHS.test(enclosing.line), 'a write path must not be mistaken for a loader');
});

test('the read paths it exempts are real functions, not a stale list', () => {
  // An exemption list that names something no longer in the code is an
  // exemption nobody notices has stopped applying. Every name here must exist.
  const sources = storeFiles().map((file) => readFileSync(file, 'utf8'));
  const names = READ_PATHS.source.match(/\(load[^)]*\)/)[0].slice(1, -1).split('|');

  for (const name of names) {
    assert.ok(
      sources.some((source) => new RegExp(`\\b${name}\\s*\\(`).test(source)),
      `${name} is exempted as a read path but no store defines it`,
    );
  }
});
