import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Every `returns trigger` function must revoke EXECUTE from the client roles
 * (F-277).
 *
 * Supabase grants EXECUTE on new `public` functions to `anon` and
 * `authenticated` by default. Thirteen of the fifteen trigger functions here
 * carried that grant; the two that did not — `enforce_client_report_ceiling`
 * and `purge_old_client_reports` — are what showed the pattern was meant to
 * apply everywhere.
 *
 * **This closes an inconsistency, not an exposure, and that was measured**:
 * PostgREST does not expose functions returning `trigger` at all, so calling
 * them as `authenticated` or as `anon` returns PGRST202, and invoking one
 * outside a trigger context raises regardless. Graded INFO for exactly that
 * reason. What it does close is a defence-in-depth line this schema draws on
 * every other definer function — F-276's shape, one object class over.
 *
 * **Revoking EXECUTE does not stop a trigger firing.** Postgres checks that
 * privilege when the trigger is CREATED, not each time it fires. That was
 * verified rather than read: after the revoke, every affected trigger was fired
 * against dev — signup (`handle_new_user`, the one whose failure would mean
 * nobody can create an account), experience creation, the notification
 * triggers, shopping assignment, the storage cap, and the chat sync/tombstone
 * pair. 41/41 baseline, 18/18 shopping, 14/14 itinerary-edit, 10/10
 * client-reports, 15/15 notifications, 13/13 storage-metering, 16/16 chat
 * deletion, 12/12 account deletion.
 *
 * The reason this is a guard and not just a migration: **the fifteenth trigger
 * function will be written by someone who has never read F-277**, and nothing
 * else here would notice it arriving with the default grant intact. Same
 * argument as `policyless-tables.test.mjs`, whose shape this follows.
 *
 * Note F-215 does NOT make the declared revoke self-healing. A restore
 * re-CREATEs the function, the default privileges re-grant EXECUTE, and
 * pg_dump's ACLs are additive — so even these come back undone unless the
 * restore procedure re-applies `schema.sql`'s grant/revoke atoms.
 */

const HERE = fileURLToPath(new URL('.', import.meta.url));
const SCHEMA = join(HERE, '..', 'supabase', 'schema.sql');

/**
 * Comments stripped first — the house rule, and this file is a live example of
 * why: the prose above names `handle_new_user` and quotes a `revoke` line, so a
 * raw-text scan would find both with the SQL deleted.
 */
const schema = readFileSync(SCHEMA, 'utf8').replace(/--[^\n]*/g, '');

/**
 * Functions whose body is declared `returns trigger`.
 *
 * Matched across the newline because that is how they are written here — the
 * name is on the `create function` line and `returns trigger` on the next. A
 * single-line pattern finds nothing at all, which is the failure direction that
 * passes forever, so `parses the schema at all` below exists to catch it.
 */
function triggerFunctions(sql) {
  const found = new Set();
  const pattern = /create\s+(?:or\s+replace\s+)?function\s+(?:public\.)?([a-z_][a-z0-9_]*)\s*\(\s*\)\s*\r?\n\s*returns\s+trigger\b/gi;
  for (const match of sql.matchAll(pattern)) {
    found.add(match[1]);
  }
  return found;
}

/** Functions with a declared `revoke execute … from …` naming a role. */
function revokedFrom(sql, role) {
  const found = new Set();
  const pattern = /revoke\s+execute\s+on\s+function\s+(?:public\.)?([a-z_][a-z0-9_]*)\s*\([^)]*\)\s+from\s+([^;]+);/gi;
  for (const match of sql.matchAll(pattern)) {
    const roles = match[2].toLowerCase();
    if (roles.split(',').some((r) => r.trim() === role)) {
      found.add(match[1]);
    }
  }
  return found;
}

const functions = triggerFunctions(schema);

test('parses the schema at all', () => {
  // GUARD THE GUARD. F-276's first draft used a pattern that matched almost
  // nothing and would have demanded nothing forever while reporting success.
  // A parse that finds no trigger functions in a schema that plainly has them
  // is the failure this catches.
  assert.ok(functions.size >= 10, `only found ${functions.size} trigger functions — the parse is broken, not the schema`);

  // The two that carried the revoke before F-277. If the parse stops finding
  // these specifically, it is finding the wrong thing.
  for (const known of ['handle_new_user', 'enforce_client_report_ceiling', 'purge_old_client_reports']) {
    assert.ok(functions.has(known), `${known} is a trigger function but the parse missed it`);
  }
});

for (const role of ['anon', 'authenticated']) {
  test(`every trigger function revokes execute from ${role}`, () => {
    const revoked = revokedFrom(schema, role);
    const missing = [...functions].filter((name) => !revoked.has(name)).sort();

    assert.deepEqual(
      missing,
      [],
      `these trigger functions still carry Supabase's default EXECUTE grant to ${role} (F-277):\n` +
        missing.map((name) => `  revoke execute on function public.${name}() from public, anon, authenticated;`).join('\n'),
    );
  });
}

test('the revoke parse is not matching everything it sees', () => {
  // The mirror of the guard above: a `revokedFrom` that returned every function
  // name would make the two assertions above unfalsifiable. `display_name_from`
  // is a plain helper with no revoke of its own, so it must NOT appear.
  const revoked = revokedFrom(schema, 'anon');
  assert.ok(revoked.size > 0, 'no revokes parsed at all');
  assert.ok(!revoked.has('display_name_from'), 'the revoke parse is matching functions that carry no revoke');
});
