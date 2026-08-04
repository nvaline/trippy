// Feature-lane probes, round 10 (2026-08-03). One-shot evidence — archive, not suite.
//
// What these prove by execution rather than reading:
//  1. The `media` storage bucket refuses video mime types, so MVP item 2's
//     "Photo/video upload" cannot be completed for video at the storage layer
//     (the client also filters to image/* and the timeline queries photos only —
//     those halves are proven by reading, this one by attempting the write).
//  2. A `media` row of media_type 'video' is perfectly insertable — the database
//     was designed for video; only the bucket and the client refuse it.
//  3. `reactions` accepts an INSERT from a member (the designed-unbuilt MVP
//     feature is writable today from a devtools console) but has NO delete
//     policy, so a reaction, once made, is irrevocable — the designed feature is
//     broken before it is built. Delete "succeeds" with zero rows (the PostgREST
//     trap), so the probe re-reads to distinguish denial from deletion.
//  4. `expenses.category` has no write path: the table has no INSERT policy and
//     create_expense takes no category parameter.
//  5. `notifications` rows, if any exist for this user, cannot be deleted —
//     there is no DELETE policy, so nothing could ever dismiss one.
//
// Cleanup: the probe media row is deleted at the end (its reaction cascades
// with it); the storage upload is expected to be refused, and is removed if it
// unexpectedly succeeds. Nothing here should persist.

export default [
  {
    name: 'video-mime-refused-by-media-bucket',
    expect: 'deny',
    async run({ authed, experienceId, state }) {
      if (!experienceId) return 'skip';
      const path = `${experienceId}/feature-probe-${crypto.randomUUID()}.mp4`;
      const bytes = new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70]); // mp4 ftyp header
      const { error } = await authed.storage
        .from('media')
        .upload(path, bytes, { contentType: 'video/mp4' });
      if (error) {
        return { verdict: 'deny', detail: error.message };
      }
      // Unexpected: clean up so nothing persists, then report honestly.
      await authed.storage.from('media').remove([path]);
      return { verdict: 'allow', detail: 'bucket accepted video/mp4 (removed again)' };
    },
  },
  {
    name: 'media-row-of-type-video-is-insertable',
    expect: 'allow',
    async run({ authed, userId, experienceId, state }) {
      if (!experienceId) return 'skip';
      const { data, error } = await authed
        .from('media')
        .insert({
          experience_id: experienceId,
          uploaded_by: userId,
          storage_path: `${experienceId}/feature-probe-${crypto.randomUUID()}.mp4`,
          media_type: 'video',
        })
        .select('id')
        .single();
      if (error) return { verdict: 'deny', detail: error.message };
      state.probeMediaId = data.id;
      return { verdict: 'allow', detail: `media row ${data.id} (cleaned up below)` };
    },
  },
  {
    name: 'reaction-insert-allowed-for-member',
    expect: 'allow',
    async run({ authed, userId, state }) {
      if (!state.probeMediaId) return 'skip';
      const { data, error } = await authed
        .from('reactions')
        .insert({ media_id: state.probeMediaId, user_id: userId, emoji: '🎉' })
        .select('id')
        .single();
      if (error) return { verdict: 'deny', detail: error.message };
      state.probeReactionId = data.id;
      return { verdict: 'allow', detail: `reaction ${data.id}` };
    },
  },
  {
    name: 'reaction-delete-has-no-policy-so-unreacting-is-impossible',
    expect: 'deny',
    async run({ authed, state }) {
      if (!state.probeReactionId) return 'skip';
      // PostgREST reports success on a zero-row delete, so re-read to tell
      // "denied by RLS" apart from "actually deleted".
      const del = await authed.from('reactions').delete().eq('id', state.probeReactionId).select('id');
      const { data: after } = await authed
        .from('reactions')
        .select('id')
        .eq('id', state.probeReactionId);
      if (after && after.length > 0) {
        return {
          verdict: 'deny',
          detail: `delete returned ${del.error ? del.error.message : 'success'} with ${del.data?.length ?? 0} rows; row still present`,
        };
      }
      return { verdict: 'allow', detail: 'row is gone — a delete policy exists after all' };
    },
  },
  {
    name: 'cleanup-media-row-cascades-reaction',
    expect: 'allow',
    async run({ authed, state }) {
      if (!state.probeMediaId) return 'skip';
      const { data, error } = await authed
        .from('media')
        .delete()
        .eq('id', state.probeMediaId)
        .select('id');
      if (error || !data || data.length === 0) {
        return { verdict: 'deny', detail: `CLEANUP FAILED for media ${state.probeMediaId}: ${error?.message ?? 'zero rows'}` };
      }
      const { data: orphan } = await authed
        .from('reactions')
        .select('id')
        .eq('id', state.probeReactionId ?? '00000000-0000-0000-0000-000000000000');
      return {
        verdict: 'allow',
        detail: `media row deleted; reaction ${orphan && orphan.length === 0 ? 'cascaded away' : 'STILL PRESENT'}`,
      };
    },
  },
  {
    name: 'expense-category-has-no-write-path',
    expect: 'deny',
    async run({ authed, userId, experienceId }) {
      if (!experienceId) return 'skip';
      return authed.from('expenses').insert({
        experience_id: experienceId,
        paid_by: userId,
        description: '[feature-probe] category write attempt',
        amount: 1,
        category: 'food',
      });
    },
  },
  {
    name: 'notification-rows-cannot-be-dismissed',
    expect: 'deny',
    async run({ authed, userId }) {
      const { data: rows } = await authed
        .from('notifications')
        .select('id')
        .eq('recipient_id', userId)
        .limit(1);
      if (!rows || rows.length === 0) {
        return { verdict: 'skip', detail: 'no notification rows exist for this user' };
      }
      const id = rows[0].id;
      await authed.from('notifications').delete().eq('id', id);
      const { data: after } = await authed.from('notifications').select('id').eq('id', id);
      if (after && after.length > 0) {
        return { verdict: 'deny', detail: 'delete reported success; row still present (no DELETE policy)' };
      }
      return { verdict: 'allow', detail: 'row deleted — a delete policy exists after all' };
    },
  },
];
