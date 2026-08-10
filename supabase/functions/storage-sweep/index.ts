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
 * Constant-time compare, so a caller cannot learn the key one byte at a time
 * from response timing. Overkill against a 150s-timeout HTTP endpoint, and
 * cheap enough that arguing about it costs more than doing it.
 */
function secretsMatch(a: string, b: string): boolean {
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

  // THE CALLER CHECK, and it is not redundant with the platform's JWT
  // verification. That only proves the token is *valid* — every signed-in user
  // of the app holds a valid token, so without this any member could trigger a
  // sweep. The scheduler presents the service-role key from vault; nothing else
  // gets in.
  const presented = (request.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!presented || !secretsMatch(presented, serviceKey)) {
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
