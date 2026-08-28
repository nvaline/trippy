// The demo interceptor's read-RPC allow-list can only name functions that read.
//
// Run with `npm run test:scripts` (node --test). In CI.
//
// `src/app/core/demo-requests.ts` lets the demo account POST to a named set of
// PostgREST RPCs, because every RPC is a POST and the app renders with several
// read-only ones. The risk is the list quietly gaining a write RPC — the demo
// would then spend a request on a server refusal, or, if the server side ever
// regressed, land a write. This asserts, against schema.sql, that every name
// on the list is (a) a function that exists, (b) granted to `authenticated`,
// and (c) a body with no insert, update or delete in it, comments stripped.
//
// It does NOT assert the reverse (every read RPC is on the list): a missing
// one costs the demo a refused read, which the spec for the interceptor
// catches by naming the reads the app makes.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const schema = readFileSync(join(HERE, '..', 'supabase', 'schema.sql'), 'utf8').replace(/--[^\n]*/g, '');
const source = readFileSync(join(HERE, '..', 'src', 'app', 'core', 'demo-requests.ts'), 'utf8').replace(/\/\/[^\n]*/g, '');

const listMatch = source.match(/DEMO_READ_RPCS[^=]*=\s*new Set\(\[([\s\S]*?)\]\)/);
const allowed = listMatch ? [...listMatch[1].matchAll(/'([a-z_][a-z0-9_]*)'/g)].map((m) => m[1]) : [];

/** A function's body: from its `create function` line to the closing `$$;`. */
function bodyOf(name) {
  // schema.sql declares some functions as `public.name` and some bare.
  const start = schema.search(new RegExp(`create\\s+(?:or\\s+replace\\s+)?function\\s+(?:public\\.)?${name}\\s*\\(`, 'i'));
  if (start === -1) return null;
  const end = schema.indexOf('$$;', start);
  return end === -1 ? null : schema.slice(start, end + 3);
}

test('the allow-list is found (guard the guard)', () => {
  assert.ok(allowed.length >= 5, `expected the read RPCs, parsed ${allowed.length} — the parse is broken, not the list`);
  assert.ok(allowed.includes('is_demo_user'), 'is_demo_user is not on the list — the demo could not even learn it is the demo');
});

test('every allowed RPC exists and is granted to authenticated', () => {
  for (const name of allowed) {
    assert.ok(bodyOf(name), `${name} is on the demo allow-list but is not a function in schema.sql`);
    assert.match(
      schema,
      new RegExp(`grant\\s+execute\\s+on\\s+function\\s+(?:public\\.)?${name}\\s*\\([^)]*\\)\\s+to\\s+[^;]*authenticated`, 'i'),
      `${name} is on the demo allow-list but is not granted to authenticated — the call would 403 anyway`,
    );
  }
});

test('no allowed RPC writes', () => {
  for (const name of allowed) {
    const body = bodyOf(name);
    assert.ok(body, name);
    assert.doesNotMatch(
      body,
      /\b(insert\s+into|update\s+\w+\s+set|delete\s+from)\b/i,
      `${name} writes, and is on the demo allow-list — remove it; the trigger would refuse it, but the list must not say otherwise`,
    );
  }
});

test('a known write RPC would be caught (the negative control)', () => {
  const body = bodyOf('create_expense');
  assert.ok(body, 'create_expense not found');
  assert.match(body, /\binsert\s+into\b/i, 'the write pattern no longer matches a real write — the check above proves nothing');
  assert.ok(!allowed.includes('create_expense'));
});
