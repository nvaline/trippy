// Round-4 probes: the surface added on 2026-08-03 by the F-046 build-out and
// the comment soft-delete tombstones. The baseline suite already proves the
// happy paths and the two obvious pins (media.storage_path, comments.author_id).
// These cover what it does not:
//
//  - the tombstone columns themselves (deleted_at / deleted_by / edited_at) —
//    if any of them were writable, a client could un-tombstone a comment or
//    forge/suppress the "(edited)" marker;
//  - deleted_comments as a *write* target and as a user-erasable table (the
//    ACCEPTED.md entry accepts retention in a table no client can read; it does
//    not accept the author having no path to erase their own archived text);
//  - delete_comment's reachability as anon and its error text for an unknown id;
//  - the DB-side floor under the client's own composer rules (empty body,
//    over-length body/caption).
//
// Everything created here is cleaned up by the final probe, except the
// deleted_comments row — which is exactly the point of one of the findings.

export default [
  {
    name: 'r4-create-probe-media-row',
    expect: 'allow',
    run: async ({ authed, userId, experienceId, state }) => {
      if (!experienceId) return 'skip';
      const { data, error } = await authed
        .from('media')
        .insert({
          experience_id: experienceId,
          uploaded_by: userId,
          storage_path: `${experienceId}/audit-probe-round4.png`,
          media_type: 'photo',
        })
        .select('id')
        .single();
      if (error || !data) return { verdict: 'deny', detail: error?.message ?? 'no row returned' };
      state.mediaId = data.id;
      return 'allow';
    },
  },
  {
    name: 'r4-media-uploaded-by-update-denied',
    expect: 'deny',
    run: ({ authed, state }) =>
      state.mediaId
        ? authed
            .from('media')
            .update({ uploaded_by: '00000000-0000-0000-0000-000000000001' })
            .eq('id', state.mediaId)
        : 'skip',
  },
  {
    name: 'r4-media-experience-id-update-denied',
    expect: 'deny',
    run: ({ authed, state }) =>
      state.mediaId
        ? authed
            .from('media')
            .update({ experience_id: '00000000-0000-0000-0000-000000000001' })
            .eq('id', state.mediaId)
        : 'skip',
  },
  {
    name: 'r4-media-caption-over-500-denied',
    expect: 'deny',
    run: ({ authed, state }) =>
      state.mediaId
        ? authed.from('media').update({ caption: 'x'.repeat(501) }).eq('id', state.mediaId)
        : 'skip',
  },
  {
    name: 'r4-create-probe-comment',
    expect: 'allow',
    run: async ({ authed, userId, experienceId, state }) => {
      if (!state.mediaId) return 'skip';
      const { data, error } = await authed
        .from('comments')
        .insert({
          experience_id: experienceId,
          media_id: state.mediaId,
          author_id: userId,
          body: 'round4 probe comment',
        })
        .select('id')
        .single();
      if (error || !data) return { verdict: 'deny', detail: error?.message ?? 'no row returned' };
      state.commentId = data.id;
      return 'allow';
    },
  },
  {
    name: 'r4-comment-body-over-1000-denied',
    expect: 'deny',
    run: ({ authed, state }) =>
      state.commentId
        ? authed.from('comments').update({ body: 'x'.repeat(1001) }).eq('id', state.commentId)
        : 'skip',
  },
  {
    name: 'r4-comment-edited-at-forge-denied',
    expect: 'deny',
    // The "(edited)" marker is only honest if the client cannot write it.
    run: ({ authed, state }) =>
      state.commentId
        ? authed.from('comments').update({ edited_at: '2020-01-01T00:00:00Z' }).eq('id', state.commentId)
        : 'skip',
  },
  {
    name: 'r4-comment-deleted-at-forge-denied',
    expect: 'deny',
    // Writing deleted_at directly would tombstone a comment without archiving
    // its text — a delete that leaves no record.
    run: ({ authed, state }) =>
      state.commentId
        ? authed.from('comments').update({ deleted_at: new Date().toISOString() }).eq('id', state.commentId)
        : 'skip',
  },
  {
    name: 'r4-comment-blank-body-accepted-by-db',
    expect: 'allow',
    // The composer refuses an empty draft, and so does the edit form. The
    // database does not: only length and not-null-unless-deleted are checked.
    // 'allow' here documents that the rule is client-side only.
    run: async ({ authed, state }) => {
      if (!state.commentId) return 'skip';
      const { data, error } = await authed
        .from('comments')
        .update({ body: '   ' })
        .eq('id', state.commentId)
        .select('body')
        .single();
      if (error) return { verdict: 'deny', detail: error.message };
      if (data?.body !== '   ') return { verdict: 'deny', detail: `body read back as ${JSON.stringify(data?.body)}` };
      await authed.from('comments').update({ body: 'round4 probe comment' }).eq('id', state.commentId);
      return { verdict: 'allow', detail: 'whitespace-only body stored (restored)' };
    },
  },
  {
    name: 'r4-anon-cannot-call-delete-comment',
    expect: 'deny',
    run: ({ anon, state }) =>
      state.commentId ? anon.rpc('delete_comment', { p_comment_id: state.commentId }) : 'skip',
  },
  {
    name: 'r4-delete-comment-unknown-id-message',
    expect: 'deny',
    // Checks the refusal text does not distinguish "no such comment" from
    // "not yours" — it shouldn't confirm a guessed comment id exists.
    run: ({ authed }) =>
      authed.rpc('delete_comment', { p_comment_id: '00000000-0000-0000-0000-000000000009' }),
  },
  {
    name: 'r4-delete-comment-rpc-tombstones',
    expect: 'allow',
    run: async ({ authed, state }) => {
      if (!state.commentId) return 'skip';
      const { error } = await authed.rpc('delete_comment', { p_comment_id: state.commentId });
      if (error) return { verdict: 'deny', detail: error.message };
      const { data } = await authed
        .from('comments')
        .select('body, deleted_at')
        .eq('id', state.commentId)
        .single();
      return data?.deleted_at && data.body === null
        ? 'allow'
        : { verdict: 'deny', detail: 'row not tombstoned' };
    },
  },
  {
    name: 'r4-untombstone-denied',
    expect: 'deny',
    // The resurrection path: clear deleted_at and the row is a live comment
    // again, editable, with its archived copy still sitting in the archive.
    // Only the column grant stops this — the UPDATE policy's own guard would
    // still be satisfied by the *new* row.
    run: async ({ authed, state }) => {
      if (!state.commentId) return 'skip';
      const { error } = await authed
        .from('comments')
        .update({ deleted_at: null })
        .eq('id', state.commentId);
      if (error) return { verdict: 'deny', detail: error.message };
      const { data } = await authed.from('comments').select('deleted_at').eq('id', state.commentId).single();
      return data?.deleted_at
        ? { verdict: 'deny', detail: 'update matched no rows' }
        : { verdict: 'allow', detail: 'tombstone was cleared' };
    },
  },
  {
    name: 'r4-deleted-comments-insert-denied',
    expect: 'deny',
    // Planting a forged archive row would let a member fabricate "X wrote Y
    // and deleted it" evidence in the one table nobody can audit from the app.
    run: ({ authed, userId, experienceId }) =>
      authed.from('deleted_comments').insert({
        comment_id: '00000000-0000-0000-0000-000000000002',
        experience_id: experienceId,
        author_id: userId,
        body: 'forged archive row',
        comment_created_at: new Date().toISOString(),
        deleted_by: userId,
      }),
  },
  {
    name: 'r4-deleted-comments-not-erasable-by-author',
    expect: 'deny',
    // The author of the archived text has no way to remove it: no policy means
    // the delete matches zero rows, and PostgREST answers 204. The re-read is
    // pointless (the select is denied too), so the verdict is the returned
    // row count from .select().
    run: async ({ authed, userId }) => {
      const { data, error } = await authed
        .from('deleted_comments')
        .delete()
        .eq('author_id', userId)
        .select('id');
      if (error) return { verdict: 'deny', detail: error.message };
      return data?.length
        ? { verdict: 'allow', detail: `${data.length} archive row(s) deleted` }
        : { verdict: 'deny', detail: 'delete matched no rows — author cannot erase their archived text' };
    },
  },
  {
    name: 'r4-probe-media-row-cleanup',
    expect: 'allow',
    run: async ({ authed, state }) => {
      if (!state.mediaId) return 'skip';
      const { data, error } = await authed.from('media').delete().eq('id', state.mediaId).select('id');
      if (error) return { verdict: 'deny', detail: error.message };
      return data?.length === 1 ? 'allow' : { verdict: 'deny', detail: 'delete matched no rows' };
    },
  },
];
