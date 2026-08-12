// Asserts that the LINKED Supabase project's actual schema matches what
// supabase/schema.sql declares.
//
// This is the check that did not exist on 2026-08-04, when both projects were
// carrying an object no migration declared — dev a `media.thumb_path` column
// (F-176), production a `default auth.uid()` on
// `itinerary_item_attendees.invited_by` (F-177) — with db:check-sync, tsc,
// db:status and CI all green throughout. The dev one surfaced only because a
// new migration adding the same column failed with 42701; the production one
// only because that prompted a manual gen-types diff. F-178 is the gap.
//
// Why it compares against schema.sql rather than the migrations: db:check-sync
// already proves schema.sql and the migrations agree, and it runs in CI. So
// live == schema.sql gives live == migrations transitively, and this script can
// reuse a readable declaration instead of replaying SQL to compute a schema,
// which would mean reimplementing Postgres.
//
// Scope is deliberately narrow (F-178 stages 1-2): columns, policies, indexes.
// Constraints, functions, grants and extensions are stage 3 — each normalises
// badly (Postgres rewrites check expressions, reformats function bodies, and
// grants have implicit defaults), and a noisy check gets ignored, which is
// worse than no check.
//
// Unlike db:check-sync this CANNOT run in CI: it needs a linked project and
// credentials. It reduces the gap to one command; it does not close it.
// Closing it means a connection string in repo secrets — a separate decision.

import { readFileSync, existsSync } from 'node:fs';
import pg from 'pg';

const REFERENCE = 'supabase/schema.sql';
const REF_FILE = 'supabase/.temp/project-ref';
const URL_FILE = 'supabase/.temp/pooler-url';
const SECRETS_FILE = '.env.audit';

const DEV_REF = 'iyajwrexifaeqqnkepvy';
const PROD_REF = 'mbbgexgpxcljjukjkgav';

/**
 * The pooler URL `supabase link` writes carries the user and host but **no
 * password** — the CLI keeps that in the OS credential store, which nothing
 * here should be reaching into. So the password comes from `.env.audit`, the
 * gitignored file this repo already uses for local tooling secrets, keyed per
 * project so switching the link needs no re-entry.
 *
 * Read from the file rather than only the environment so it works the same way
 * the probe harness does, and so no secret has to be typed at a prompt.
 */
function databasePassword(ref) {
  const key = ref === PROD_REF ? 'SUPABASE_DB_PASSWORD_PROD' : 'SUPABASE_DB_PASSWORD_DEV';

  if (process.env[key]) return { key, password: process.env[key] };

  if (existsSync(SECRETS_FILE)) {
    for (const line of readFileSync(SECRETS_FILE, 'utf8').split('\n')) {
      const match = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)$/);
      if (match && match[1] === key) {
        const value = match[2].trim().replace(/^["']|["']$/g, '');
        if (value) return { key, password: value };
      }
    }
  }
  return { key, password: null };
}

/**
 * storage.objects policies this repo declares. Everything else on that table
 * belongs to Supabase, so the comparison is scoped to these names rather than
 * to the whole table — otherwise the check reports Supabase's own policies as
 * undeclared drift on every run.
 */
const DECLARED_STORAGE_POLICY_PREFIXES = ['avatar', 'users can', 'members can view experience', 'members can upload experience', 'experience organiser can delete', 'uploader can delete their media file'];

// ---------------------------------------------------------------- parsing

/** Strips line comments so commented-out SQL never counts as a declaration. */
const stripComments = (sql) =>
  sql
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n');

/**
 * Postgres reports types by their canonical name; schema.sql uses the aliases
 * a person would write. Comparing raw strings would fail on every timestamptz.
 */
const TYPE_ALIASES = new Map([
  ['timestamptz', 'timestamp with time zone'],
  ['timestamp', 'timestamp without time zone'],
  ['timetz', 'time with time zone'],
  ['time', 'time without time zone'],
  ['int', 'integer'],
  ['int4', 'integer'],
  ['int8', 'bigint'],
  ['int2', 'smallint'],
  ['serial', 'integer'],
  ['bigserial', 'bigint'],
  ['bool', 'boolean'],
  ['float8', 'double precision'],
  ['float4', 'real'],
  ['varchar', 'character varying'],
  ['char', 'character'],
]);

/** `numeric(10,2)` and `numeric` are the same base type for this comparison. */
export function normalizeType(raw) {
  const base = raw
    .trim()
    .toLowerCase()
    .replace(/\s*\([^)]*\)/, '')
    .replace(/\[\]$/, '')
    .trim();
  return TYPE_ALIASES.get(base) ?? base;
}

/**
 * Defaults are compared loosely: Postgres echoes back a normalised, cast-laden
 * form (`'accepted'::text` for `'accepted'`, `now()` for `now()`), so an exact
 * match would fail on almost every column that has one. Casts, quotes and
 * whitespace are stripped; what remains still distinguishes `auth.uid()` from
 * nothing, which is the drift that actually happened (F-177).
 */
export function normalizeDefault(raw) {
  if (raw === null || raw === undefined) {
    return null;
  }
  const cleaned = String(raw)
    .replace(/::[a-z_ ]+(\[\])?/gi, '')
    // Postgres resolves these away via search_path and echoes the bare name:
    // schema.sql writes `extensions.gen_random_bytes(...)`, the database
    // reports `gen_random_bytes(...)`. Only the schemas Postgres actually
    // elides are stripped — `auth.uid()` stays qualified on both sides, so a
    // real difference there is still visible.
    .replace(/\b(extensions|public)\./gi, '')
    // `interval '7 days'` comes back as `'7 days'::interval`; the cast is
    // already gone by here, so the leading keyword is what remains to drop.
    .replace(/\binterval\b/gi, '')
    .replace(/['"\s]/g, '')
    .toLowerCase();
  return cleaned === '' ? null : cleaned;
}

/**
 * Splits a `create table` body on top-level commas, ignoring commas inside
 * parentheses — `numeric(10,2)` and `check (x in ('a','b'))` both contain some.
 */
function splitTopLevel(body) {
  const parts = [];
  let depth = 0;
  let current = '';
  for (const ch of body) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) {
      parts.push(current);
      current = '';
      continue;
    }
    current += ch;
  }
  if (current.trim()) parts.push(current);
  return parts;
}

/** Table-level items, not columns — they have their own checks or none. */
const TABLE_LEVEL = /^(constraint|primary\s+key|unique|foreign\s+key|check|exclude)\b/i;

/**
 * Where a column's type stops and its modifiers begin. Without this the type
 * pattern swallowed the rest of the line — `timestamptz not null default now()`
 * was read as a type — and every column in the schema reported a false type
 * mismatch on the first run.
 */
const COLUMN_MODIFIER =
  /\b(not\s+null|null|default|references|check|unique|primary\s+key|generated|collate|constraint)\b/i;

/** Parses one column definition body (everything after the column name). */
function parseColumnDefinition(rest) {
  const modifierAt = rest.search(COLUMN_MODIFIER);
  const typeText = (modifierAt === -1 ? rest : rest.slice(0, modifierAt)).trim();

  // The default runs until the next modifier keyword. `constraint` belongs in
  // that list: profiles.theme_preference is `default 'system' constraint
  // profiles_theme_preference_check check (...)`, and without it the default
  // was read as "systemconstraintprofiles_theme_preference_check".
  const defaultMatch = rest.match(
    /\bdefault\s+(.+?)(?=\s+(?:not\s+null|null|references|check|unique|primary\s+key|generated|collate|constraint)\b|$)/is,
  );

  return {
    type: normalizeType(typeText),
    notNull: /\bnot\s+null\b/i.test(rest) || /\bprimary\s+key\b/i.test(rest),
    default: normalizeDefault(defaultMatch ? defaultMatch[1] : null),
  };
}

/**
 * Columns declared by `create table` blocks in schema.sql, as
 * `table.column -> { type, notNull, hasDefault, default }`.
 *
 * schema.sql carries the current shape of every table, so there is no need to
 * replay `alter table ... add column` from the migrations: db:check-sync
 * already guarantees the two agree.
 */
export function declaredColumns(sql) {
  const clean = stripComments(sql);
  const columns = new Map();

  const tableStart = /\bcreate\s+table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?(\w+)\s*\(/gi;
  let match;
  while ((match = tableStart.exec(clean))) {
    const table = match[1].toLowerCase();

    // Walk to the matching close paren rather than regexing the body: table
    // bodies contain nested parens in types, checks and defaults.
    let depth = 1;
    let i = tableStart.lastIndex;
    for (; i < clean.length && depth > 0; i++) {
      if (clean[i] === '(') depth++;
      else if (clean[i] === ')') depth--;
    }
    const body = clean.slice(tableStart.lastIndex, i - 1);

    for (const item of splitTopLevel(body)) {
      const trimmed = item.trim().replace(/\s+/g, ' ');
      if (!trimmed || TABLE_LEVEL.test(trimmed)) continue;

      const nameMatch = trimmed.match(/^(\w+)\s+(.*)$/s);
      if (!nameMatch) continue;
      const [, name, rest] = nameMatch;

      columns.set(`${table}.${name.toLowerCase()}`, parseColumnDefinition(rest));
    }
  }

  // `alter table ... add column` is a first-class declaration form here, not an
  // afterthought: schema.sql adds chat_messages' three itinerary_item_* columns
  // that way, mirroring the migration. Reading only create-table blocks reported
  // all three as undeclared drift.
  const alterStatement = /\balter\s+table\s+(?:only\s+)?(?:public\.)?(\w+)([\s\S]*?);/gi;
  let alter;
  while ((alter = alterStatement.exec(clean))) {
    const table = alter[1].toLowerCase();
    for (const item of splitTopLevel(alter[2])) {
      const added = item.trim().replace(/\s+/g, ' ').match(/^add\s+column\s+(?:if\s+not\s+exists\s+)?(\w+)\s+(.*)$/is);
      if (!added) continue;
      columns.set(`${table}.${added[1].toLowerCase()}`, parseColumnDefinition(added[2]));
    }
  }

  return columns;
}

/** Policy names declared anywhere in schema.sql, replaying create/drop in order. */
export function declaredNames(sql, pattern) {
  const alive = new Set();
  for (const [, verb, name] of stripComments(sql).matchAll(pattern)) {
    if (verb.toLowerCase().startsWith('drop')) alive.delete(name.toLowerCase());
    else alive.add(name.toLowerCase());
  }
  return alive;
}

const POLICY_PATTERN = /\b(create|drop)\s+policy\s+(?:if\s+exists\s+)?"([^"]+)"/gi;
const INDEX_PATTERN =
  /\b(create|drop)\s+(?:unique\s+)?index\s+(?:concurrently\s+)?(?:if\s+(?:not\s+)?exists\s+)?(?:public\.)?(\w+)/gi;

// ---------------------------------------------------------------- diffing

/**
 * Compares declared vs live columns. Pure, so it is unit-testable without a
 * database — the SQL that feeds it is verified by reproducing real drift.
 */
export function diffColumns(declared, live) {
  const problems = [];

  for (const [key, want] of [...declared].sort()) {
    const got = live.get(key);
    if (!got) {
      problems.push(`  declared but MISSING from the database:  column ${key}`);
      continue;
    }
    if (want.type !== got.type) {
      problems.push(`  type differs:  column ${key} — schema.sql says ${want.type}, database has ${got.type}`);
    }
    if (want.notNull !== got.notNull) {
      problems.push(
        `  nullability differs:  column ${key} — schema.sql says ${want.notNull ? 'not null' : 'nullable'}, database is ${got.notNull ? 'not null' : 'nullable'}`,
      );
    }
    if (want.default !== got.default) {
      problems.push(
        `  default differs:  column ${key} — schema.sql says ${want.default ?? 'no default'}, database has ${got.default ?? 'no default'}`,
      );
    }
  }

  for (const key of [...live.keys()].sort()) {
    if (!declared.has(key)) {
      problems.push(`  in the database but NOT DECLARED in ${REFERENCE}:  column ${key}`);
    }
  }

  return problems;
}

/** Compares a declared name set against a live one, for policies and indexes. */
export function diffNames(kind, declared, live) {
  const problems = [];
  for (const name of [...declared].sort()) {
    if (!live.has(name)) problems.push(`  declared but MISSING from the database:  ${kind} "${name}"`);
  }
  for (const name of [...live].sort()) {
    if (!declared.has(name)) problems.push(`  in the database but NOT DECLARED in ${REFERENCE}:  ${kind} "${name}"`);
  }
  return problems;
}

// ---------------------------------------------------------------- queries

const COLUMNS_SQL = `
  select table_name, column_name, data_type, is_nullable, column_default
  from information_schema.columns
  where table_schema = 'public'
  order by table_name, ordinal_position`;

const POLICIES_SQL = `
  select schemaname, tablename, policyname, qual
  from pg_policies
  where schemaname = 'public' or (schemaname = 'storage' and tablename = 'objects')`;

/**
 * A handful of policies whose BODY, not just whose name, is load-bearing —
 * with the substring that must appear in the USING clause.
 *
 * Deliberately a short explicit list rather than a general body diff. Postgres
 * rewrites and reformats policy expressions, so comparing them wholesale is
 * noisy, and a noisy check gets ignored — which is worse than no check. This
 * asks one narrow question per entry instead.
 *
 * All five are F-193: DELETE policies that keyed on authorship alone. A removed
 * member was stopped only because PostgREST's statement carries RETURNING,
 * which makes Postgres consult the SELECT policy — a fact about a dependency's
 * query shape, not a boundary, and one that never transferred between two
 * projects running different PostgREST versions.
 *
 * This is the ONLY check that can see that fix. The probe suite asserts the
 * same rows survive before and after, because no client can choose whether
 * RETURNING is emitted.
 */
const POLICY_BODY_REQUIREMENTS = [
  // Renamed by F-275, which added the organiser branch; the membership clause
  // it pins is unchanged and still the load-bearing half.
  ['creator or organiser can delete an idea', 'is_experience_member'],
  ['payer can delete their expense', 'is_experience_member'],
  ['creator can delete their itinerary item', 'is_experience_member'],
  ['members can remove their own vote', 'is_idea_experience_member'],
  ['members can leave itinerary items', 'is_itinerary_item_experience_member'],
];

function diffPolicyBodies(rows) {
  const byName = new Map(rows.map((row) => [row.policyname.toLowerCase(), row.qual ?? '']));
  const problems = [];
  for (const [name, required] of POLICY_BODY_REQUIREMENTS) {
    const qual = byName.get(name.toLowerCase());
    if (qual === undefined) {
      problems.push(`  policy "${name}" is missing entirely — its body cannot be checked (F-193)`);
    } else if (!qual.includes(required)) {
      problems.push(
        `  policy "${name}" no longer requires ${required}() (F-193) — its USING clause is:
      ${qual}`,
      );
    }
  }
  return problems;
}

// Constraint-backed indexes (primary keys, unique constraints) are created by
// Postgres from the constraint, not declared by name in schema.sql, so they
// would every one of them read as undeclared drift.
const INDEXES_SQL = `
  select i.indexname
  from pg_indexes i
  where i.schemaname = 'public'
    and not exists (
      select 1
      from pg_constraint c
      join pg_class ic on ic.oid = c.conindid
      join pg_namespace n on n.oid = ic.relnamespace
      where n.nspname = i.schemaname and ic.relname = i.indexname
    )`;

// ---------------------------------------------------------------- main

async function main() {
  if (!existsSync(REF_FILE) || !existsSync(URL_FILE)) {
    console.error(
      `db:check-live: no project is linked (${REF_FILE} or ${URL_FILE} is missing).\n` +
        'Run "npm run db:link:dev" or "npm run db:link:prod" first.',
    );
    process.exit(1);
  }

  // Printed first, before anything touches the remote — the link is global
  // state and this checks whatever was linked last, exactly like db:push.
  const ref = readFileSync(REF_FILE, 'utf8').trim();
  console.log(`linked to: ${ref}`);

  const { key, password } = databasePassword(ref);
  if (!password) {
    console.error(
      `db:check-live: no database password for ${ref}.\n\n` +
        `Add it to ${SECRETS_FILE} (gitignored) as:\n` +
        `  ${key}=<the project's database password>\n\n` +
        "It's under Project Settings → Database → Database password in the dashboard.\n" +
        'The pooler URL the CLI writes carries only the user and host; the CLI keeps the\n' +
        'password in the OS credential store, which this script deliberately does not read.',
    );
    process.exit(1);
  }

  // Discrete fields rather than { connectionString, password }: pg lets the
  // parsed connection string win, and this one carries no password, so the
  // explicit one was silently dropped and libpq failed with "client password
  // must be a string" — which reads like a missing password rather than an
  // overridden one.
  //
  // Neither the parsed parts nor the password is ever logged, including in
  // error paths: together they are full database credentials.
  const pooler = new URL(readFileSync(URL_FILE, 'utf8').trim());

  const client = new pg.Client({
    host: pooler.hostname,
    port: Number(pooler.port || 5432),
    user: decodeURIComponent(pooler.username),
    database: pooler.pathname.replace(/^\//, '') || 'postgres',
    password,
    ssl: { rejectUnauthorized: false },
  });

  try {
    await client.connect();
  } catch (error) {
    console.error(`db:check-live: could not connect to ${ref}: ${error.code ?? error.message}`);
    process.exit(1);
  }

  try {
    const reference = readFileSync(REFERENCE, 'utf8');

    // Sequential, not Promise.all: a single pg Client multiplexes nothing, and
    // concurrent queries on one client are deprecated in pg 8 and removed in 9.
    const columnRows = await client.query(COLUMNS_SQL);
    const policyRows = await client.query(POLICIES_SQL);
    const indexRows = await client.query(INDEXES_SQL);

    const liveColumns = new Map(
      columnRows.rows.map((row) => [
        `${row.table_name.toLowerCase()}.${row.column_name.toLowerCase()}`,
        {
          type: normalizeType(row.data_type),
          notNull: row.is_nullable === 'NO',
          default: normalizeDefault(row.column_default),
        },
      ]),
    );

    const livePolicies = new Set(
      policyRows.rows
        .filter(
          (row) =>
            row.schemaname === 'public' ||
            DECLARED_STORAGE_POLICY_PREFIXES.some((p) => row.policyname.toLowerCase().startsWith(p)),
        )
        .map((row) => row.policyname.toLowerCase()),
    );

    const liveIndexes = new Set(indexRows.rows.map((row) => row.indexname.toLowerCase()));

    const problems = [
      ...diffColumns(declaredColumns(reference), liveColumns),
      ...diffNames('policy', declaredNames(reference, POLICY_PATTERN), livePolicies),
      ...diffNames('index', declaredNames(reference, INDEX_PATTERN), liveIndexes),
      ...diffPolicyBodies(policyRows.rows),
    ];

    if (problems.length > 0) {
      console.error(`\n${ref}'s live schema does not match ${REFERENCE}:\n`);
      console.error(problems.join('\n'));
      console.error(
        '\nSomething changed the database outside the migrations, or a migration is unapplied.\n' +
          'Check "npm run db:status" first; if the history is complete, this is hand-applied drift (F-176/F-177).',
      );
      process.exit(1);
    }

    console.log(
      `${ref}'s live schema matches ${REFERENCE} ` +
        `(${liveColumns.size} columns, ${livePolicies.size} policies, ${liveIndexes.size} indexes).`,
    );
  } finally {
    await client.end();
  }
}

// Only run when invoked directly, so the tests can import the pure parts.
if (process.argv[1]?.endsWith('check-live-schema.mjs')) {
  await main();
}
