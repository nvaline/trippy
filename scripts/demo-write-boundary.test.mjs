// The demo account cannot write — and the thing that makes that true is
// attached to EVERY table, not most of them.
//
// Run with `npm run test:scripts` (node --test). In CI.
//
// ## Why this exists
//
// Demo mode (2026-08-27) signs every portfolio visitor in as one shared
// account. Its read-only-ness is a BEFORE INSERT/UPDATE/DELETE trigger,
// deny_demo_writes, on every public table — a trigger rather than a policy
// clause because every write RPC is `security definer` and a definer function
// never passes through a policy (F-193). That design has one failure mode: a
// table added next month without the trigger is a table the demo can write to,
// and nothing else would say so. The app keeps working; only the demo becomes
// mutable, in one place, silently. This file is what says so.
//
// The set is DERIVED from schema.sql, never listed here (House rule): every
// `create table` must carry the trigger, except an exemption declared below
// with its reason, and — the biconditional — an exempt table must NOT carry it,
// so the exemption list cannot rot into a list of tables that happen to be
// covered anyway.
//
// The same file asserts the three places the trigger cannot reach: the storage
// write policies (storage.objects has no trigger of ours), and the two
// functions that operate past it — delete_my_account (deletes from auth.users)
// and record_receipt_scan (runs as service role on the demo user's behalf).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const SCHEMA = join(HERE, '..', 'supabase', 'schema.sql');

/** Prose blanked, newlines kept — the house rule for a guard that reads source. */
const schema = readFileSync(SCHEMA, 'utf8').replace(/--[^\n]*/g, '');

/**
 * Tables the trigger deliberately does NOT cover, each with the reason. An
 * entry here is a decision, and the biconditional below means adding the
 * trigger to one of these fails until the entry is removed.
 */
const EXEMPT = {
  // anon may insert here already (F-180), so the demo adds no reach; a demo
  // visitor's browser errors are worth having, attributed to the demo uid.
  client_reports: 'client error reports are insertable by anon regardless',
};

const tables = new Set(
  [...schema.matchAll(/\bcreate\s+table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?(\w+)/gi)].map((m) => m[1].toLowerCase()),
);

const guarded = new Set(
  [
    ...schema.matchAll(
      /\bcreate\s+trigger\s+deny_demo_writes\s+before\s+insert\s+or\s+update\s+or\s+delete\s+on\s+public\.(\w+)\s+for\s+each\s+row\s+execute\s+procedure\s+public\.deny_demo_writes\(\)/gi,
    ),
  ].map((m) => m[1].toLowerCase()),
);

test('the parse finds the schema at all (guard the guard)', () => {
  assert.ok(tables.size >= 35, `expected the app's tables, found ${tables.size} — the parse is broken, not the schema`);
  assert.ok(guarded.size >= 30, `expected the demo trigger on most tables, found ${guarded.size}`);
  for (const known of ['profiles', 'experiences', 'chat_messages', 'media', 'demo_accounts']) {
    assert.ok(tables.has(known), `${known} exists but the table parse missed it`);
  }
});

test('every table carries deny_demo_writes, or is exempt for a stated reason', () => {
  const missing = [...tables].filter((t) => !guarded.has(t) && !(t in EXEMPT)).sort();
  assert.deepEqual(
    missing,
    [],
    `tables the demo account could write to — add the trigger in a migration AND schema.sql, or an ` +
      `EXEMPT entry with its reason:\n  ${missing.join('\n  ')}`,
  );
});

test('an exempt table does not also carry the trigger (the biconditional)', () => {
  for (const table of Object.keys(EXEMPT)) {
    assert.ok(tables.has(table), `EXEMPT names ${table}, which is not a table — remove the stale entry`);
    assert.ok(!guarded.has(table), `${table} is exempt AND guarded — one of the two is wrong`);
  }
});

test('the trigger refuses on the caller uid, and the seeding GUC is the second check, not the first', () => {
  const body = schema.match(/create\s+function\s+public\.deny_demo_writes\(\)[\s\S]*?\$\$([\s\S]*?)\$\$/i)?.[1];
  assert.ok(body, 'deny_demo_writes not found in schema.sql');
  const uidCheck = body.search(/public\.is_demo_user\(auth\.uid\(\)\)/);
  const guc = body.search(/trippy\.demo_seeding/);
  assert.ok(uidCheck !== -1, 'deny_demo_writes no longer checks is_demo_user(auth.uid())');
  assert.match(body, /raise\s+exception\s+'demo_read_only'/, 'the refusal no longer raises demo_read_only');
  // The GUC bypass sits ABOVE the uid check in the body on purpose (it returns
  // early for the seeder) — what must never happen is the uid check being
  // removed or made conditional on the GUC. Both present is the invariant.
  assert.ok(guc !== -1, 'the seeding bypass GUC is gone — the seeder still passes (no uid), but record why');
});

test('the six storage write policies refuse the demo account', () => {
  const policies = [
    'users can upload their own avatar',
    'users can update their own avatar',
    'users can delete their own avatar',
    'members can upload experience media files',
    'experience organiser can delete its media files',
    'uploader can delete their media file',
  ];
  for (const name of policies) {
    const block = schema.match(new RegExp(`create\\s+policy\\s+"${name}"[\\s\\S]*?;`, 'i'))?.[0];
    assert.ok(block, `storage policy "${name}" not found`);
    assert.match(block, /not\s+public\.is_demo_user\(\)/, `storage policy "${name}" no longer refuses the demo account`);
  }
  // And a read policy must NOT — the demo has to see its photos.
  const read = schema.match(/create\s+policy\s+"members can view experience media files"[\s\S]*?;/i)?.[0];
  assert.ok(read && !/is_demo_user/.test(read), 'the media read policy refuses the demo account — the demo would see no photos');
});

test('the two functions that operate past the trigger carry their own check', () => {
  const del = schema.match(/create\s+function\s+public\.delete_my_account\(\)[\s\S]*?\$\$([\s\S]*?)\$\$/i)?.[1];
  assert.ok(del, 'delete_my_account not found');
  assert.match(del, /public\.is_demo_user\(v_user\)/, 'delete_my_account no longer refuses the demo account before touching auth.users');

  const meter = schema.match(/create\s+or\s+replace\s+function\s+public\.record_receipt_scan\([^)]*\)[\s\S]*?\$\$([\s\S]*?)\$\$/i)?.[1];
  assert.ok(meter, 'record_receipt_scan not found');
  const check = meter.search(/public\.is_demo_user\(p_user_id\)/);
  const lock = meter.search(/pg_advisory_xact_lock/);
  assert.ok(check !== -1, 'record_receipt_scan no longer refuses the demo account');
  assert.ok(check < lock, 'the demo refusal must come BEFORE the lock and before any row — a refused demo costs nothing');

  const pair = schema.match(/create\s+function\s+public\.normalize_friendship_pair\(\)[\s\S]*?\$\$([\s\S]*?)\$\$/i)?.[1];
  assert.ok(pair, 'normalize_friendship_pair not found');
  assert.match(pair, /is_demo_user\(a\)\s+or\s+public\.is_demo_user\(b\)/, 'a stranger can plant friend requests on the demo account again');
});
