import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The storage sweeper's safety properties (F-266).
 *
 * This is the only thing in the repo that deletes user files on a schedule, and
 * every property below is one whose loss is **invisible until it costs data** —
 * no test fails, no user complains, and the damage is discovered later by
 * someone looking for a photo. The function itself runs on Supabase's
 * infrastructure where no spec can reach it, so these read the source.
 */

const HERE = fileURLToPath(new URL('.', import.meta.url));
const fn = readFileSync(join(HERE, '..', 'supabase', 'functions', 'storage-sweep', 'index.ts'), 'utf8');

/**
 * The function with comments stripped.
 *
 * The direct-deletion assertion below failed on its first run against a correct
 * function, because the function *explains* that deleting storage rows is
 * blocked — and a scan of raw text cannot tell an explanation from an
 * instruction. Same lesson as `migration-parity.test.mjs`, learned the same day:
 * a guard that punishes documentation is worse than no guard.
 */
const fnCode = fn
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .split('\n')
  .filter((line) => !line.trim().startsWith('//'))
  .join('\n');
const schema = readFileSync(join(HERE, '..', 'supabase', 'schema.sql'), 'utf8');

test('the grace period is at least a day', () => {
  // NOT padding. uploadPhotos writes every object first and inserts the media
  // rows in ONE batch at the end, so mid-upload an object legitimately has no
  // row for minutes. Shortening this makes the sweeper delete photos out from
  // under a live upload — the exact harm it exists to prevent.
  const match = fn.match(/const GRACE_HOURS = (\d+)/);
  assert.ok(match, 'GRACE_HOURS is gone');
  assert.ok(
    Number(match[1]) >= 24,
    `the sweep grace period is ${match[1]}h. Under 24h it can race an in-flight upload (F-266).`,
  );
});

test('a single run cannot delete more than a handful', () => {
  // The blast-radius guard. An inverted NOT EXISTS or a renamed column would
  // otherwise hand the sweeper the whole bucket; the cap turns that into an
  // alarm instead of a catastrophe.
  const match = fn.match(/const MAX_DELETES_PER_RUN = (\d+)/);
  assert.ok(match, 'MAX_DELETES_PER_RUN is gone');
  assert.ok(
    Number(match[1]) > 0 && Number(match[1]) <= 100,
    `the per-run delete cap is ${match[1]}, which is not a cap worth having`,
  );
  // And it must REFUSE past the cap rather than truncate: deleting the first 50
  // of 5,000 wrong candidates is still deleting 50 things it should not.
  assert.match(fn, /refused:/, 'the cap no longer records why it declined to act');
});

test('the caller is checked, not merely authenticated', () => {
  // The platform's JWT verification only proves a token is VALID — every
  // signed-in user holds one. Measured on dev: without this check an ordinary
  // member's token reached the function body.
  // The test is membership in the project's SECRET keys, which are admin
  // credentials by definition. That excludes publishable keys and user tokens
  // by construction rather than by enumeration.
  //
  // This assertion used to pin `claims.role === 'service_role'`, which was
  // correct until 2026-08-10 and then silently wasn't: the projects moved to
  // revocable `sb_secret_` keys, which are opaque and carry no claims, so the
  // check refused the one caller it exists to admit. Both nightly sweeps 403'd
  // on their own credentials.
  assert.match(
    fnCode,
    /SUPABASE_SECRET_KEYS/,
    'the caller check no longer tests membership in the project\'s secret keys',
  );
  assert.match(fnCode, /status: 403/, 'the caller check no longer refuses');

  // Authorizing against the PUBLISHABLE keys would admit every visitor, and the
  // two variable names differ by one word.
  assert.doesNotMatch(
    fnCode,
    /SUPABASE_PUBLISHABLE_KEYS/,
    'the caller check reads the publishable keys — those are held by everyone',
  );
});

test('the caller check fails closed', () => {
  // "Cannot tell who this is" must never mean "let them sweep". A missing or
  // malformed SUPABASE_SECRET_KEYS is exactly the state a platform change or a
  // botched rotation would produce, and it is the state in which this function
  // deletes user files.
  const check = fnCode.match(/function isServiceRole[\s\S]*?\n}/);
  assert.ok(check, 'isServiceRole is gone — find where authorization moved before deleting this');

  const body = check[0];
  assert.match(body, /catch\s*{\s*\n?\s*return false;/, 'a malformed secrets variable no longer refuses');
  assert.doesNotMatch(body, /return true;\s*\n\s*}/, 'the caller check has an unconditional true branch');
});

test('authorization does not compare against the injected service-role key', () => {
  // Wrong turn #1, and it is worth a guard because it is the *obvious* thing to
  // reach for. SUPABASE_SERVICE_ROLE_KEY is injected by the platform and is
  // never the string the caller holds — it refused the dashboard's own key in
  // 2026-08-10's first attempt, and after the rotation it is still a different
  // secret key from the one in .env.audit. A project has several.
  const check = fnCode.match(/function isServiceRole[\s\S]*?\n}/);
  assert.doesNotMatch(
    check[0],
    /SUPABASE_SERVICE_ROLE_KEY/,
    'the caller check compares against the injected key, which is never the caller\'s',
  );
});

test('it never deletes storage rows directly', () => {
  // The platform blocks it anyway (storage.protect_delete), but a future author
  // reaching for SQL here would find the error confusing rather than
  // instructive, and a partial workaround would orphan the S3 object while
  // hiding the evidence.
  assert.doesNotMatch(fnCode, /delete\s+from\s+storage\.objects/i, 'the sweeper deletes storage rows directly');
  assert.match(fnCode, /storage\.from\(BUCKET\)\.remove/, 'the sweeper no longer goes through the storage API');
});

test('detection matches both the image and its thumbnail', () => {
  // A photo is TWO objects. Keying on storage_path alone would classify every
  // thumbnail in the bucket as an orphan and hand the sweeper the library.
  const rpc = schema.match(/create function public\.orphaned_media_objects[\s\S]*?\n\$\$;/);
  assert.ok(rpc, 'orphaned_media_objects is not declared in schema.sql');
  assert.match(rpc[0], /m\.storage_path = o\.name/, 'detection no longer matches storage_path');
  assert.match(rpc[0], /m\.thumb_path = o\.name/, 'detection no longer matches thumb_path — every thumbnail becomes an orphan');
});

test('detection is reachable only by the service role', () => {
  // It reads across every experience's storage, which is a listing no member is
  // entitled to.
  assert.match(
    schema,
    /revoke execute on function public\.orphaned_media_objects\(int\) from public, anon, authenticated;/,
    'orphaned_media_objects is no longer revoked from client roles',
  );
  assert.match(
    schema,
    /grant execute on function public\.orphaned_media_objects\(int\) to service_role;/,
    'orphaned_media_objects is no longer granted to service_role',
  );
});

test('the schedule takes its target from vault, not from a literal', () => {
  // A migration runs on EVERY project. The first draft of this one hard-coded
  // dev's project ref, which would have scheduled production to call dev's
  // function.
  const migration = readFileSync(
    join(HERE, '..', 'supabase', 'migrations', '20260810183847_storage_sweep.sql'),
    'utf8',
  );
  assert.match(migration, /name = 'storage_sweep_url'/, 'the schedule no longer reads its URL from vault');
  assert.doesNotMatch(
    migration.split('-- 4. The schedule.')[1] ?? '',
    /https:\/\/[a-z]+\.supabase\.co/,
    'the schedule contains a hard-coded project URL — production would call the wrong project',
  );
});
