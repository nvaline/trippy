// Every realtime binding's table is in the supabase_realtime publication.
//
// Run with `npm run test:scripts`, which is a CI step.
//
// F-286, measured as a four-arm trial (audit/probes/archive/collab/
// 2026-08-14-channel-binding-trap.mjs): ONE postgres_changes binding on a
// table outside the publication silences the ENTIRE channel — chat alone
// delivered 1 event; chat plus one unpublished table delivered 0 — while
// subscribe() reports SUBSCRIBED, no CHANNEL_ERROR, no error object. So the
// obvious way to add live itinerary (hang a binding on the channel that
// already exists) breaks chat, invisibly, with every status light green. It
// cost the collab audit a wrong conclusion on its first run.
//
// ACCEPTED.md's publication entry recorded only the reverse trigger ("revisit
// when another table joins the publication"). This guard enforces the
// direction that actually breaks: a binding added WITHOUT its table in the
// publication.
//
// Sides deliberately asymmetric: a published table with no binding is fine
// (dropping a binding breaks nothing), so this is a subset check, not a
// biconditional.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'src', 'app');
const SCHEMA = join(ROOT, 'supabase', 'schema.sql');

/** Every .ts under src/app, specs excluded — a spec's stubbed binding is not a subscription. */
function sourceFiles(dir) {
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return entry.endsWith('.ts') && !entry.endsWith('.spec.ts') ? [full] : [];
  });
}

/**
 * Source with comments blanked, newlines kept.
 *
 * The house rule, and here it is load-bearing rather than hygiene: the second
 * chat binding has a comment BETWEEN `.on(` and the 'postgres_changes'
 * literal, so a naive regex misses a binding that exists today — a parse that
 * undercounts is a guard that demands nothing.
 */
function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, ''))
    .split('\n')
    .map((line) => (/^\s*\/\//.test(line) ? '' : line))
    .join('\n');
}

/** `table: '<name>'` within reach of a postgres_changes literal. */
function bindingsIn(source) {
  return [...stripComments(source).matchAll(/'postgres_changes'[\s\S]{0,400}?table:\s*'(\w+)'/g)].map(
    (match) => match[1],
  );
}

const bindings = new Map(); // table -> files that bind it
for (const file of sourceFiles(SRC)) {
  for (const table of bindingsIn(readFileSync(file, 'utf8'))) {
    const short = file.slice(ROOT.length + 1).replaceAll('\\', '/');
    bindings.set(table, [...(bindings.get(table) ?? []), short]);
  }
}

// schema.sql only. NOT scripts/: db-restore-rehearse.mjs re-adds publication
// members with an interpolated template literal that would parse here as a
// table named "${schemaname}". And schema.sql rather than the live database
// for the same reason policyless-tables.test.mjs reads it: db:check-sync
// already proves schema.sql and the migrations agree, and the publication is
// outside db:check-live's scope.
const schema = readFileSync(SCHEMA, 'utf8').replace(/--[^\n]*/g, '');
const published = new Set(
  [...schema.matchAll(/alter publication supabase_realtime add table (?:public\.)?(\w+)/g)].map((m) => m[1]),
);

test('the parse found the bindings and the publication that obviously exist', () => {
  // Guard the guard. Chat has two bindings (INSERT and UPDATE) and the
  // publication has held chat_messages since the baseline migration — a parse
  // finding fewer has broken, and a broken parse passes forever by demanding
  // nothing (policyless-tables.test.mjs's founding lesson).
  assert.ok(
    (bindings.get('chat_messages') ?? []).length >= 1,
    'no chat_messages binding found — the postgres_changes parse has broken',
  );
  assert.ok(published.has('chat_messages'), 'chat_messages missing from the parsed publication');
  assert.ok(published.size >= 1, 'no publication members parsed at all');
});

test('the binding pattern survives a comment between .on( and the literal', () => {
  // The exact shape experience-chat.store.ts ships today.
  const sample = `
    .on(
      // Fires when the tombstone trigger marks a message deleted.
      'postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'itinerary_items' },
      () => {},
    )`;
  assert.deepEqual(bindingsIn(sample), ['itinerary_items']);
});

test('every realtime binding names a table in the supabase_realtime publication', () => {
  const unpublished = [...bindings.entries()]
    .filter(([table]) => !published.has(table))
    .map(([table, files]) => `${table} (bound in ${files.join(', ')})`);

  assert.deepEqual(
    unpublished,
    [],
    `These postgres_changes bindings name tables outside the supabase_realtime publication (F-286).\n` +
      `One such binding silences the WHOLE channel — every event on every published table it\n` +
      `shares a channel with stops arriving — while subscribe() still reports SUBSCRIBED\n` +
      `(measured: audit/probes/archive/collab/2026-08-14-channel-binding-trap.mjs). Either add\n` +
      `the table to the publication in a migration (and re-read ACCEPTED.md's chat_messages\n` +
      `entry — each addition needs its own "does RLS scope this?" check), or drop the binding:\n` +
      `  ${unpublished.join('\n  ')}`,
  );
});
