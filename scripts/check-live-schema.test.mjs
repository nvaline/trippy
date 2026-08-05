// Unit tests for the pure parts of check-live-schema.mjs.
//
// Run with `npm run test:scripts` (node --test — no new dependency, and the
// Karma suite can't reach scripts/ since it bundles src/ only).
//
// The SQL itself is verified differently and more convincingly: by recreating
// F-176, F-177 and an undeclared policy against dev and confirming the check
// catches and then stops reporting each. These cover the parsing, which is
// where the first run produced ~100 false positives.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { declaredColumns, diffColumns, diffNames, normalizeDefault, normalizeType } from './check-live-schema.mjs';

test('normalizeType maps the aliases a person writes to what Postgres reports', () => {
  assert.equal(normalizeType('timestamptz'), 'timestamp with time zone');
  assert.equal(normalizeType('time'), 'time without time zone');
  assert.equal(normalizeType('int'), 'integer');
  assert.equal(normalizeType('bool'), 'boolean');
  assert.equal(normalizeType('text'), 'text');
});

test('normalizeType drops precision, so numeric(10,2) and numeric agree', () => {
  assert.equal(normalizeType('numeric(10,2)'), 'numeric');
  assert.equal(normalizeType('numeric'), 'numeric');
});

test('normalizeDefault strips the casts Postgres echoes back', () => {
  assert.equal(normalizeDefault("'accepted'::text"), normalizeDefault("'accepted'"));
  assert.equal(normalizeDefault('now()'), 'now()');
});

test('normalizeDefault elides only the schemas Postgres resolves away', () => {
  // schema.sql writes extensions.gen_random_bytes; the database reports it bare.
  assert.equal(
    normalizeDefault('encode(extensions.gen_random_bytes(16), \'hex\')'),
    normalizeDefault("encode(gen_random_bytes(16), 'hex')"),
  );
  // auth.uid() must stay qualified — it is a real value, and F-177 was exactly
  // "no default" vs "auth.uid()".
  assert.match(normalizeDefault('auth.uid()'), /auth\.uid/);
});

test('normalizeDefault reconciles interval literals', () => {
  assert.equal(normalizeDefault("(now() + interval '7 days')"), normalizeDefault("(now() + '7 days'::interval)"));
});

test('normalizeDefault treats absent and empty as no default', () => {
  assert.equal(normalizeDefault(null), null);
  assert.equal(normalizeDefault(undefined), null);
  assert.equal(normalizeDefault('   '), null);
});

test('declaredColumns reads a create table block without swallowing modifiers into the type', () => {
  // The first version matched `[\w ]+` for the type and read
  // "timestamptz not null default now" as a type name, which made every
  // column in the schema report a false mismatch.
  const columns = declaredColumns(`
    create table media (
      id uuid primary key default gen_random_uuid(),
      caption text,
      created_at timestamptz not null default now(),
      constraint media_caption_length check (char_length(caption) <= 500)
    );
  `);

  assert.deepEqual(columns.get('media.id'), { type: 'uuid', notNull: true, default: 'gen_random_uuid()' });
  assert.deepEqual(columns.get('media.caption'), { type: 'text', notNull: false, default: null });
  assert.deepEqual(columns.get('media.created_at'), {
    type: 'timestamp with time zone',
    notNull: true,
    default: 'now()',
  });
});

test('declaredColumns ignores table-level constraints, which are not columns', () => {
  const columns = declaredColumns(`
    create table idea_votes (
      id uuid primary key,
      idea_id uuid not null references ideas (id) on delete cascade,
      unique (idea_id, user_id)
    );
  `);

  assert.deepEqual([...columns.keys()].sort(), ['idea_votes.id', 'idea_votes.idea_id']);
  assert.equal(columns.get('idea_votes.idea_id').type, 'uuid');
});

test('declaredColumns reads alter table add column, which schema.sql uses as a declaration form', () => {
  // chat_messages' three itinerary_item_* columns are declared this way.
  // Reading only create-table blocks reported all three as undeclared drift.
  const columns = declaredColumns(`
    create table chat_messages (
      id uuid primary key default gen_random_uuid(),
      body text not null
    );

    alter table chat_messages
      add column itinerary_item_id uuid,
      add column itinerary_item_deleted_by uuid references profiles (id),
      add column itinerary_item_deleted_at timestamptz;
  `);

  assert.equal(columns.size, 5);
  assert.deepEqual(columns.get('chat_messages.itinerary_item_id'), { type: 'uuid', notNull: false, default: null });
  assert.equal(columns.get('chat_messages.itinerary_item_deleted_by').type, 'uuid');
  assert.equal(columns.get('chat_messages.itinerary_item_deleted_at').type, 'timestamp with time zone');
});

test('declaredColumns stops a default at an inline named constraint', () => {
  // profiles.theme_preference is `default 'system' constraint ... check (...)`,
  // which was read as "systemconstraintprofiles_theme_preference_check".
  const columns = declaredColumns(`
    create table profiles (
      theme_preference text not null default 'system'
        constraint profiles_theme_preference_check
        check (theme_preference in ('light', 'dark', 'system', 'trippy'))
    );
  `);

  assert.deepEqual(columns.get('profiles.theme_preference'), { type: 'text', notNull: true, default: 'system' });
});

test('declaredColumns is not confused by commas inside types or checks', () => {
  const columns = declaredColumns(`
    create table expenses (
      amount numeric(10,2) not null check (amount > 0),
      split_method text not null check (split_method in ('even','amount','percent'))
    );
  `);

  assert.equal(columns.size, 2);
  assert.equal(columns.get('expenses.amount').type, 'numeric');
  assert.equal(columns.get('expenses.split_method').type, 'text');
});

test('diffColumns reports a column the database has and schema.sql does not — F-176', () => {
  const declared = new Map();
  const live = new Map([['media.scratch', { type: 'text', notNull: false, default: null }]]);

  const problems = diffColumns(declared, live);

  assert.equal(problems.length, 1);
  assert.match(problems[0], /NOT DECLARED.*media\.scratch/);
});

test('diffColumns reports a default the database has and schema.sql does not — F-177', () => {
  const declared = new Map([['a.invited_by', { type: 'uuid', notNull: true, default: null }]]);
  const live = new Map([['a.invited_by', { type: 'uuid', notNull: true, default: 'auth.uid()' }]]);

  const problems = diffColumns(declared, live);

  assert.equal(problems.length, 1);
  assert.match(problems[0], /default differs.*no default.*auth\.uid/);
});

test('diffColumns reports a declared column missing from the database', () => {
  const declared = new Map([['a.b', { type: 'text', notNull: false, default: null }]]);

  const problems = diffColumns(declared, new Map());

  assert.match(problems[0], /MISSING from the database.*a\.b/);
});

test('diffColumns reports type and nullability differences separately', () => {
  const declared = new Map([['a.b', { type: 'text', notNull: true, default: null }]]);
  const live = new Map([['a.b', { type: 'integer', notNull: false, default: null }]]);

  const problems = diffColumns(declared, live);

  assert.equal(problems.length, 2);
  assert.match(problems.join('\n'), /type differs/);
  assert.match(problems.join('\n'), /nullability differs/);
});

test('diffColumns is silent when both sides agree', () => {
  const same = () => new Map([['a.b', { type: 'text', notNull: true, default: 'now()' }]]);

  assert.deepEqual(diffColumns(same(), same()), []);
});

test('diffNames reports in both directions', () => {
  const problems = diffNames('policy', new Set(['declared only']), new Set(['live only']));

  assert.equal(problems.length, 2);
  assert.match(problems.join('\n'), /MISSING from the database.*declared only/);
  assert.match(problems.join('\n'), /NOT DECLARED.*live only/);
});
