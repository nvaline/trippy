import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Authorship must stop conferring writes the moment membership ends (F-193,
 * F-324).
 *
 * A DELETE or UPDATE policy on experience-scoped content that keys on
 * authorship alone — `created_by = auth.uid()` and nothing else — still admits
 * someone who has left the trip or been removed from it. F-193 fixed five such
 * policies on 2026-08-12 and left behind a `db:check-live` check that NAMES
 * those five.
 *
 * That is why this file exists. **A guard that enumerates known instances
 * cannot see one that did not exist when it was written**, so every table added
 * afterwards reintroduced the identical hazard in silence — `shopping_lists`
 * and `shopping_items` (2026-08-10), `travel_plans` (2026-08-21), and
 * `itinerary_items`' UPDATE, which F-193 never reached because it fixed that
 * table's DELETE. Four policies, none of them visible to the check written to
 * prevent exactly this.
 *
 * So the required set is DERIVED here, never listed.
 *
 * Worth knowing before relaxing anything below: the security lane proved on
 * 2026-08-24 that none of it was reachable through the client, and proved the
 * reason was NOT the policy. Two incidental layers did the work — a filtered
 * `.delete().eq(id)` references a column, which trips the SELECT policy the
 * departed member now fails, and a filterless delete is refused by PostgREST
 * with "DELETE requires a WHERE clause". Under `set role authenticated` the
 * policies let the write through, and a filterless `delete from shopping_lists`
 * cascaded away an OWNER-authored item. A PostgREST default and a sibling
 * policy are not an authorization boundary; they are a coincidence that
 * currently holds.
 */

const HERE = fileURLToPath(new URL('.', import.meta.url));
const SCHEMA = join(HERE, '..', 'supabase', 'schema.sql');

/** Comments stripped first — house rule; prose explaining a policy is not a policy. */
const schema = readFileSync(SCHEMA, 'utf8').replace(/--[^\n]*/g, '');

const MEMBERSHIP =
  /\b(is_experience_member|is_experience_admin|is_list_experience_member|is_idea_experience_member|is_itinerary_item_experience_member)\s*\(/;

/**
 * Policies that key on authorship but are NOT experience-scoped content, with
 * the reason. Each is checked below to still exist and to still lack a
 * membership predicate, so an entry cannot outlive its reason.
 */
const EXEMPT = new Map([
  [
    'experiences:delete',
    'The trip itself, not content within one. `created_by = auth.uid()` IS the ' +
      'ownership test; there is no outer experience to be a member of.',
  ],
  [
    'notifications:update',
    'Per-recipient, not per-trip. Dismissing a notification about a trip you ' +
      'have left is exactly what someone who left needs to be able to do.',
  ],
  [
    'notifications:delete',
    'Same as the update: the recipient owns the row regardless of membership.',
  ],
]);

/** Every table declaring an `experience_id` column. */
const withExperienceId = new Set(
  [...schema.matchAll(/create table (?:if not exists )?(?:public\.)?(\w+)\s*\(([\s\S]*?)\n\);/g)]
    .filter((m) => /\bexperience_id\b/.test(m[2]))
    .map((m) => m[1]),
);

/** Every policy statement, whole. */
const policies = [...schema.matchAll(/create policy\s+"([^"]+)"\s+on\s+(?:public\.)?(\w+)\s+for\s+(\w+)([\s\S]*?);\s*\n/gi)].map(
  ([, name, table, command, body]) => ({ name, table, command: command.toLowerCase(), body }),
);

/**
 * A table is experience-scoped if it carries `experience_id`, or if ANY policy
 * on it already reaches an experience through a membership helper — which is
 * how list-scoped and item-scoped tables (`shopping_items`, `idea_votes`,
 * `itinerary_item_attendees`) qualify without holding the column themselves.
 */
const reachesExperience = new Set(policies.filter((p) => MEMBERSHIP.test(p.body)).map((p) => p.table));
const experienceScoped = new Set([...withExperienceId, ...reachesExperience]);

const writes = policies.filter(
  (p) => (p.command === 'delete' || p.command === 'update') && experienceScoped.has(p.table),
);

/** USING is everything before `with check`; WITH CHECK is what follows it. */
function clauses(body) {
  const at = body.toLowerCase().indexOf('with check');
  return at === -1
    ? { using: body, check: null }
    : { using: body.slice(0, at), check: body.slice(at) };
}

test('the parse found the policies that obviously exist', () => {
  // Guards the guard. Broken toward finding nothing, this demands nothing and
  // passes forever — the direction that let F-193's check sleep through four
  // reintroductions.
  assert.ok(policies.length > 50, `only ${policies.length} policies parsed — the pattern is wrong`);
  assert.ok(writes.length >= 15, `only ${writes.length} experience-scoped write policies — derivation is wrong`);
  for (const table of ['media', 'ideas', 'itinerary_items', 'shopping_lists', 'travel_plans']) {
    assert.ok(experienceScoped.has(table), `${table} is experience-scoped but the derivation missed it`);
  }
  for (const table of ['profiles', 'friendships', 'user_blocks', 'device_push_tokens']) {
    assert.ok(!experienceScoped.has(table), `${table} is NOT experience-scoped but the derivation caught it`);
  }
});

test('every experience-scoped write policy requires membership', () => {
  for (const p of writes) {
    const key = `${p.table}:${p.command}`;
    if (EXEMPT.has(key)) continue;
    const { using, check } = clauses(p.body);
    // DELETE has only a USING clause, so membership must be there. UPDATE is
    // satisfied by EITHER clause: WITH CHECK governs the resulting row, so a
    // non-member is refused by it just as surely. Requiring BOTH would flag
    // "invitee can accept their own pending invite", which is correct as
    // written — it pins membership through an EXISTS on the parent item in its
    // WITH CHECK. A guard that cries wolf on correct state is how the real
    // recurrence gets waved through (F-280), so this was relaxed on inspection
    // of that policy rather than on principle.
    const enforced = p.command === 'delete' ? MEMBERSHIP.test(using) : MEMBERSHIP.test(using) || (check !== null && MEMBERSHIP.test(check));
    assert.ok(
      enforced,
      `policy "${p.name}" (${key}) keys on authorship alone — no clause of it names a ` +
        `membership helper.\n    Authorship must stop conferring writes when membership ends ` +
        `(F-193, F-324): someone removed from the trip still satisfies \`created_by = auth.uid()\`.\n` +
        `    Add \`and is_experience_member(experience_id)\`, or the helper this table's own SELECT ` +
        `policy uses if it is list- or item-scoped.\n` +
        `    If the table genuinely is not experience-scoped content, add it to EXEMPT with a reason.`,
    );
    if (p.command === 'update' && check !== null && MEMBERSHIP.test(using)) {
      assert.ok(
        MEMBERSHIP.test(check),
        `policy "${p.name}" (${key}) checks membership in USING but not in WITH CHECK, so the ` +
          `row can be written INTO a state the writer could not have read.`,
      );
    }
  }
});

test('every exemption is still needed', () => {
  // An exemption that no longer applies is a rule nobody removed.
  for (const [key, reason] of EXEMPT) {
    const [table, command] = key.split(':');
    const found = writes.filter((p) => p.table === table && p.command === command);
    assert.ok(found.length > 0, `${key} is exempt but no such policy exists any more — delete the entry`);
    assert.ok(
      found.some((p) => !MEMBERSHIP.test(clauses(p.body).using)),
      `${key} now names a membership helper, so it no longer needs its exemption — delete it.\n` +
        `    (Its reason was: ${reason})`,
    );
  }
});
