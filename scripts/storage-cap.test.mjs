import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The storage ceiling exists in two places, and they must agree (F-173).
 *
 * `enforce_experience_storage_cap()` is the boundary: it refuses the insert
 * whatever the client believes. `MAX_EXPERIENCE_STORAGE_BYTES` in the timeline
 * store is a copy, and it earns its keep — the trigger fires *after* every
 * object is already in storage, because `uploadPhotos` writes storage first and
 * inserts rows in one batch at the end (F-167). Without the client copy, a
 * member over their limit uploads a whole batch, loses all of it, and leaves
 * orphans for the sweeper.
 *
 * Two copies of a number is a drift risk taken deliberately: the alternative is
 * a round trip to learn a constant. This is the thing that makes it safe, and
 * the drift it prevents is silent in the worst direction — a client limit set
 * *above* the server's would restore exactly the wasted-upload behaviour the
 * copy exists to avoid, with no error anywhere and no test failing.
 */

const HERE = fileURLToPath(new URL('.', import.meta.url));
const REPO = join(HERE, '..');

const schema = readFileSync(join(REPO, 'supabase', 'schema.sql'), 'utf8');
const store = readFileSync(join(REPO, 'src', 'app', 'experiences', 'timeline', 'timeline-photo.store.ts'), 'utf8');

/** Comments stripped first — the house rule, and this file quotes the number in prose. */
const schemaCode = schema.replace(/--[^\n]*/g, '');
const storeCode = store.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

test('the trigger declares a byte ceiling', () => {
  const match = schemaCode.match(/max_bytes constant bigint := (\d+);/);
  assert.ok(match, 'no `max_bytes constant bigint` in enforce_experience_storage_cap — the cap is gone');
  assert.ok(Number(match[1]) > 0, 'the cap is zero, which would refuse every upload');
});

test('the client declares the same one', () => {
  const match = storeCode.match(/MAX_EXPERIENCE_STORAGE_BYTES = ([\d_]+)/);
  assert.ok(match, 'no MAX_EXPERIENCE_STORAGE_BYTES in timeline-photo.store.ts');
  assert.ok(Number(match[1].replace(/_/g, '')) > 0, 'the client cap is zero');
});

test('and the two numbers are identical', () => {
  const server = Number(schemaCode.match(/max_bytes constant bigint := (\d+);/)[1]);
  const client = Number(storeCode.match(/MAX_EXPERIENCE_STORAGE_BYTES = ([\d_]+)/)[1].replace(/_/g, ''));

  assert.equal(
    client,
    server,
    `the client cap (${client.toLocaleString()}) and the trigger's (${server.toLocaleString()}) disagree.\n` +
      '    A client limit ABOVE the server\'s is the silent one: the pre-flight passes, the whole\n' +
      '    batch uploads, the trigger refuses it, and the user loses everything while orphans\n' +
      '    accumulate for the sweeper. Nothing else would notice.',
  );
});

test('the trigger is actually attached to media', () => {
  // A function nothing calls is not a boundary. This is the assertion that
  // survives someone dropping the trigger while tidying.
  assert.match(
    schemaCode,
    /create trigger media_enforce_storage_cap\s+before insert on media/,
    'enforce_experience_storage_cap exists but no BEFORE INSERT trigger on media invokes it',
  );
});

test('the metering functions keep the grants they were given', () => {
  // experience_storage_bytes answers for one trip and checks membership itself;
  // the other two list across every experience in the project and must never
  // reach a client. Losing either grant is invisible until someone tries it.
  assert.match(
    schemaCode,
    /grant execute on function public\.experience_storage_bytes\(uuid\) to authenticated;/,
    'experience_storage_bytes is no longer callable by members',
  );
  for (const fn of ['project_storage_bytes\\(\\)', 'experience_storage_report\\(\\)']) {
    assert.match(
      schemaCode,
      new RegExp(`revoke execute on function public\\.${fn} from public, anon, authenticated;`),
      `${fn} does not revoke execute from authenticated — it lists every experience in the project`,
    );
    assert.doesNotMatch(
      schemaCode,
      new RegExp(`grant execute on function public\\.${fn} to authenticated`),
      `${fn} is granted to authenticated, which would expose every trip's size to any signed-in user`,
    );
  }
});
