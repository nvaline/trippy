// Removes storage objects that no database row owns (F-266).
//
// WHY THIS RUNS ON A SERVER AT ALL, measured on dev before it was written:
//
//   1. `delete from storage.objects` is blocked by the platform —
//      storage.protect_delete() raises "Direct deletion from storage tables is
//      not allowed. Use the Storage API instead." A SQL-only sweeper is not the
//      wrong design, it is an impossible one.
//
//   2. An orphan is undeletable by any *client*. The "uploader can delete their
//      media file" policy authorizes on a public.media row matching the path,
//      and an orphan has none — so `remove()` answers success and deletes
//      nothing, the same false-success shape PostgREST's 204 has. Only the
//      service role can remove one, and the service role must never be in the
//      browser.
//
// Which is why the credential lives here: Supabase injects
// SUPABASE_SERVICE_ROLE_KEY into the function's environment, so it is never in
// git, never in CI, and never in a bundle. That mattered more than convenience
// — F-191 records that CI hands a repo-write token to every dependency install
// script, and F-175 that `main` cannot be protected on the current plan.

import { createClient } from 'jsr:@supabase/supabase-js@2';

/**
 * How old an object must be before it is even a candidate.
 *
 * NOT padding. `uploadPhotos` writes every object FIRST and inserts the media
 * rows in ONE BATCH at the end, so during a 50-photo upload the earliest object
 * legitimately has no row for minutes. A short grace period would delete
 * photos out from under a live upload — the exact failure this is meant to
 * prevent, caused by the thing meant to prevent it.
 *
 * A day is far past any plausible batch, and sweeping late costs only storage.
 */
const GRACE_HOURS = 24;

/**
 * The most objects one run will delete.
 *
 * A detection bug — an inverted NOT EXISTS, a renamed column, a bucket typo —
 * would otherwise try to empty the bucket. Past this the run deletes NOTHING
 * and records why, turning a catastrophe into an alarm. Deliberately small: a
 * healthy system produces orphans in ones and twos, so a run that finds fifty
 * is already telling you something other than "time to tidy up".
 */
const MAX_DELETES_PER_RUN = 50;

/** Only `media`. Avatars are a different shape and get their own pass later. */
const BUCKET = 'media';

/**
 * Is the caller the service role?
 *
 * Layered on purpose, and the layers do different jobs:
 *
 *   The PLATFORM verifies the credential (verify_jwt is on, which is the
 *   default and is deliberately not disabled). Anything unsigned, malformed or
 *   revoked never reaches this code — measured: a random hex string gets
 *   UNAUTHORIZED_INVALID_JWT_FORMAT, and another project's publishable key gets
 *   401 "Invalid API key". Revocation is handled entirely there, which is what
 *   lets the check below be a plain membership test.
 *
 *   THIS checks *which* identity it is. The gateway admits three different
 *   credentials — user JWTs, publishable keys and secret keys — and every
 *   signed-in member of the app holds the first two. Measured before this
 *   existed: an ordinary user's token reached the function body. So the
 *   platform's check is authentication, and authorization has to live here.
 *
 * The test is "is this bearer one of the project's SECRET keys". Secret keys
 * are admin credentials by definition, so that is exactly the question, and it
 * excludes publishable keys and user tokens by construction rather than by
 * enumeration.
 *
 * `SUPABASE_SECRET_KEYS` is injected by the platform as a JSON object mapping
 * key NAME to key value — measured 2026-08-10, not documented here from memory:
 * on dev it held { default, service_role_dev }, and the publishable equivalent
 * held only { default } and did not contain the caller's key.
 *
 * ---
 *
 * Four wrong turns are recorded here rather than in a commit message, because
 * every one of them looked correct while being written:
 *
 *   1. Comparing to `SUPABASE_SERVICE_ROLE_KEY` refused the dashboard's own
 *      service_role JWT — the injected key is never the string you are holding.
 *      Still true after the rotation: the injected value is now itself an
 *      `sb_secret_` key, and it is a *different* secret key from the one in
 *      .env.audit. A project can have several.
 *   2. A dedicated random secret in the Authorization header was refused by the
 *      platform before our code ran, because with verify_jwt on that header
 *      must be a credential the gateway recognises.
 *   3. Reading the `role` claim worked, and then stopped working on
 *      2026-08-10 when the legacy JWT keys were retired for revocable secret
 *      keys. An `sb_secret_` key is opaque — no payload, no claims — so the
 *      check returned false for the one caller it was meant to admit, and both
 *      projects' nightly sweeps 403'd on their own credentials.
 *   4. The claim-reading version was written *because* a shared-secret compare
 *      had failed, which made "no secret needed at all" read as the durable
 *      answer. It was durable against attackers and not against the platform.
 *
 * The legacy `role === 'service_role'` path is deliberately NOT kept as a
 * fallback. Both projects' legacy keys are revoked, so it could only ever admit
 * a credential the gateway now rejects anyway — dead code that reads like a
 * live second door.
 */
function isServiceRole(authorization: string | null): boolean {
  const token = (authorization ?? '').replace(/^Bearer\s+/i, '');
  if (!token) {
    return false;
  }

  let secrets: unknown;
  try {
    secrets = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}');
  } catch {
    // Fail closed. A malformed or absent var means we cannot tell who this is,
    // and "cannot tell" must never mean "let them sweep".
    return false;
  }
  if (typeof secrets !== 'object' || secrets === null) {
    return false;
  }

  return Object.values(secrets as Record<string, unknown>).some(
    (value) => typeof value === 'string' && constantTimeEquals(value, token),
  );
}

/**
 * Constant-time string compare.
 *
 * Belt and braces: the gateway only forwards credentials it already recognises,
 * so an attacker cannot get a guess in front of this to time it. Cheap enough
 * that the argument is not worth having.
 */
function constantTimeEquals(a: string, b: string): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

Deno.serve(async (request) => {
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

  if (!isServiceRole(request.headers.get('Authorization'))) {
    return new Response(JSON.stringify({ error: 'forbidden' }), {
      status: 403,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    serviceKey,
    { auth: { persistSession: false } },
  );

  const record = async (candidates: number, deleted: number, refusedReason: string | null) => {
    await supabase.from('storage_sweep_runs').insert({
      bucket: BUCKET,
      candidates,
      deleted,
      refused_reason: refusedReason,
    });
    return new Response(JSON.stringify({ bucket: BUCKET, candidates, deleted, refusedReason }), {
      headers: { 'Content-Type': 'application/json' },
      status: 200,
    });
  };

  // Detection in SQL: precise, and cheap enough that the whole bucket is one
  // query. Matching BOTH storage_path and thumb_path matters — a photo is two
  // objects, and keying on storage_path alone would call every thumbnail an
  // orphan and delete the lot.
  const { data: candidates, error } = await supabase.rpc('orphaned_media_objects', {
    p_grace_hours: GRACE_HOURS,
  });

  if (error) {
    return await record(0, 0, `detection failed: ${error.message}`);
  }

  const paths: string[] = (candidates ?? []).map((row: { name: string }) => row.name);

  if (paths.length === 0) {
    return await record(0, 0, null);
  }

  if (paths.length > MAX_DELETES_PER_RUN) {
    return await record(
      paths.length,
      0,
      `refused: ${paths.length} candidates exceeds the ${MAX_DELETES_PER_RUN} cap — investigate before sweeping`,
    );
  }

  const { error: removeError } = await supabase.storage.from(BUCKET).remove(paths);
  if (removeError) {
    return await record(paths.length, 0, `remove failed: ${removeError.message}`);
  }

  // Verified by re-reading, not by trusting the call. `remove()` reports
  // success for objects it did not touch — that is exactly how the orphan this
  // sweeper exists for went unnoticed in the first place.
  const { data: survivors } = await supabase.rpc('orphaned_media_objects', {
    p_grace_hours: GRACE_HOURS,
  });
  const remaining: string[] = (survivors ?? []).map((row: { name: string }) => row.name);
  const deleted = paths.length - remaining.filter((path) => paths.includes(path)).length;

  return await record(
    paths.length,
    deleted,
    deleted === paths.length ? null : `only ${deleted} of ${paths.length} were actually removed`,
  );
});
