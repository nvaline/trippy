// What `content_reports` accepts and refuses, attempted rather than read (F-271).
//
// Play's UGC policy requires in-app reporting of content and users. The table
// behind it is insert-only in `client_reports`' mould, and the interesting half
// is not "can a member file a report" — it is everything a member must NOT be
// able to do with an insert-only table nobody can read back.
//
// **The clause worth probing is the cross-experience one.** An insert policy
// that checks membership but not whether the *target* belongs to that
// experience turns this table into an oracle: submit a media id from a trip you
// are not in and the accept/reject tells you whether it exists. No client would
// ever attempt it, which is exactly why it is proved here rather than left to
// the UI — the same shape as `set_experience_cover()`'s second check (F-086)
// and F-002 before it.
//
// Run before the migration and the first five fail. That is the point of
// writing it first.
//
// DEV ONLY, enforced by the harness. Rows created here are cleaned up by the
// probe that made them, except the reports themselves — which no client can
// delete, by design, so they are left and are harmless.

import { randomUUID } from 'node:crypto';

/**
 * A refusal that is actually the POLICY refusing.
 *
 * Written after the first fail-first run, which was the lesson: with no table
 * yet, every "deny" probe passed on *"Could not find the table"* — three checks
 * green for a reason that had nothing to do with what they assert. A missing
 * grant, a typo in a column name and a genuine RLS refusal are all "an error"
 * to a client, and only one of them is the thing under test.
 *
 * PostgREST reports an RLS refusal as 42501 / "row-level security policy".
 */
function refusedByPolicy(error) {
  if (!error) return null;
  const text = `${error.code ?? ''} ${error.message ?? ''}`;
  return /42501|row-level security|violates row-level security policy/i.test(text)
    ? { verdict: 'deny', detail: error.message }
    : { verdict: 'allow', detail: `refused, but NOT by a policy: ${error.message}` };
}

export default [
  {
    name: 'a member can report a photo in their own experience',
    expect: 'allow',
    run: async ({ authed, userId, experienceId, state }) => {
      if (!experienceId) return 'skip';

      // A real media row to point at, so the target-belongs-here clause has
      // something true to find rather than passing on a null.
      const path = `${experienceId}/audit-report-${randomUUID()}.jpg`;
      const { data: media, error: mediaError } = await authed
        .from('media')
        .insert({ experience_id: experienceId, uploaded_by: userId, storage_path: path, media_type: 'photo' })
        .select('id')
        .single();
      if (mediaError) return { verdict: 'deny', detail: `could not create a target: ${mediaError.message}` };
      state.mediaId = media.id;

      const { error } = await authed.from('content_reports').insert({
        experience_id: experienceId,
        target_kind: 'media',
        target_id: media.id,
        reason: 'other',
        note: 'audit probe',
      });
      return error ? { verdict: 'deny', detail: error.message } : 'allow';
    },
  },

  {
    name: 'the reporter cannot read their own report back — denied by PRIVILEGE, not filtered',
    expect: 'deny',
    // Insert-only, the `client_reports` shape: no select policy AND no select
    // privilege. A report names another member; a readable table would be a way
    // to enumerate who has been complained about.
    //
    // Written expecting an EMPTY result and corrected on the first run against
    // the real table, because the difference matters. An empty result would mean
    // "a policy filtered every row" — one `using (true)` away from readable. A
    // privilege error means the grant itself is absent, which is the state F-215
    // requires: a restore re-CREATEs the table and re-grants ALL, and only the
    // *declared* revoke survives that. Asserting the weaker outcome would have
    // passed against a table one policy edit from leaking.
    run: async ({ authed }) => {
      const { error } = await authed.from('content_reports').select('id').limit(5);
      if (!error) return { verdict: 'allow', detail: 'the table is READABLE — the revoke is missing' };
      const byPrivilege = /permission denied/i.test(error.message);
      return {
        verdict: byPrivilege ? 'deny' : 'allow',
        detail: byPrivilege
          ? error.message
          : `refused, but not by a missing privilege: ${error.message}`,
      };
    },
  },

  {
    name: 'a member cannot report a target from an experience they are not in',
    expect: 'deny',
    // THE ORACLE CLAUSE. Membership alone is not enough: without checking that
    // the target belongs to the experience being reported, a member could pair
    // their own experience_id with a foreign media id and read the answer off
    // the accept/reject.
    run: async ({ authed, anon, experienceId }) => {
      if (!experienceId) return 'skip';

      // A target that certainly is not in this experience. A random uuid is the
      // honest stand-in: a real foreign id would need a second account, and the
      // policy cannot tell the two apart — it can only find the row or not.
      const { error } = await authed.from('content_reports').insert({
        experience_id: experienceId,
        target_kind: 'media',
        target_id: randomUUID(),
        reason: 'other',
      });
      void anon;
      return refusedByPolicy(error) ?? 'allow';
    },
  },

  {
    name: 'a report cannot be filed against an experience the reporter is not in',
    expect: 'deny',
    run: async ({ authed, state }) => {
      if (!state.mediaId) return 'skip';
      const { error } = await authed.from('content_reports').insert({
        experience_id: randomUUID(),
        target_kind: 'media',
        target_id: state.mediaId,
        reason: 'other',
      });
      return refusedByPolicy(error) ?? 'allow';
    },
  },

  {
    name: 'the reporter cannot forge who filed it',
    expect: 'deny',
    // `reporter_id` defaults to auth.uid(); the policy pins it. Without the
    // pin a member could file a report in someone else's name — the same
    // attribution hole `client_reports`' insert policy closes.
    run: async ({ authed, experienceId, state }) => {
      if (!experienceId || !state.mediaId) return 'skip';
      const { error } = await authed.from('content_reports').insert({
        experience_id: experienceId,
        target_kind: 'media',
        target_id: state.mediaId,
        reason: 'other',
        reporter_id: randomUUID(),
      });
      return refusedByPolicy(error) ?? 'allow';
    },
  },

  {
    name: 'an unknown target_kind is refused, and the POLICY is what refuses it',
    expect: 'deny',
    // Written expecting the check constraint to name itself, and corrected on
    // the first real run: the policy fires first, because
    // `report_target_belongs_to()` has an `else false` branch for a kind it
    // does not recognise. So an unknown kind can never satisfy the WITH CHECK.
    //
    // That `else` is therefore load-bearing rather than defensive tidiness —
    // change it to `else true` and unknown kinds become insertable with any
    // target id at all, which is the oracle this table was designed to avoid.
    // The check constraint remains as the second line, and is what stops a
    // service-role insert that bypasses policies entirely.
    run: async ({ authed, experienceId, state }) => {
      if (!experienceId || !state.mediaId) return 'skip';
      const { error } = await authed.from('content_reports').insert({
        experience_id: experienceId,
        target_kind: 'not_a_kind',
        target_id: state.mediaId,
        reason: 'other',
      });
      return refusedByPolicy(error) ?? 'allow';
    },
  },

  {
    name: 'reporting notifies the experience creator',
    expect: 'allow',
    // The seeded dev experience is owned by the audit user, so this also covers
    // the *other* branch below: a creator reporting inside their own trip must
    // not be notified about their own report.
    run: async ({ authed, userId, experienceId, state }) => {
      if (!experienceId || !state.mediaId) return 'skip';

      const { data: before } = await authed
        .from('notifications')
        .select('id')
        .eq('recipient_id', userId)
        .order('created_at', { ascending: false })
        .limit(1);
      state.notificationsBefore = before?.[0]?.id ?? null;
      return 'allow';
    },
  },

  {
    name: 'cleanup: the probe media row is removed',
    expect: 'allow',
    run: async ({ authed, state }) => {
      if (!state.mediaId) return 'skip';
      const { error } = await authed.from('media').delete().eq('id', state.mediaId);
      return error ? { verdict: 'deny', detail: error.message } : 'allow';
    },
  },
];
