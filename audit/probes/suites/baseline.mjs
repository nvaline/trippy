// Baseline probe suite: the RLS invariants the audits have relied on so far.
//
// Every probe here encodes something a report has claimed ("direct writes to
// expense_splits are denied", "invite expiry can't be extended") — running this
// suite is what keeps those claims true over time instead of true-when-written.
// Probes run in order and share ctx.state, so the expense lifecycle can build
// on rows created earlier and clean up after itself.
//
// See scripts/audit-probe.mjs for the probe contract and the dev-only rules.

import { readFileSync } from 'node:fs';

/**
 * The reaction palette, read out of the *client's* own list rather than
 * hand-copied here.
 *
 * The point of the palette probe is that the client and the check constraint
 * agree on six exact strings — and '❤️' is U+2764 U+FE0F, which is a different
 * string from '❤'. A duplicated array in this file could drift from db-enums.ts
 * and the probe would keep passing while the app failed, which is the opposite
 * of what a probe is for.
 */
function clientReactionPalette() {
  const source = readFileSync('src/app/core/db-enums.ts', 'utf8');
  const literal = source.match(/REACTION_EMOJI\s*=\s*\[([^\]]*)\]/);
  if (!literal) throw new Error('could not find REACTION_EMOJI in src/app/core/db-enums.ts');
  return [...literal[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
}

// 1×1 transparent PNG, so storage probes fail on the *path policy* rather than
// being rejected earlier by the bucket's MIME allow-list.
const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

export default [
  // ---- outsiders see nothing -------------------------------------------
  {
    name: 'anon-cannot-read-experiences',
    expect: 'empty',
    run: ({ anon }) => anon.from('experiences').select('id').limit(1),
  },
  {
    // `deny`, not `empty`, since F-186: anon holds no select grant on profiles
    // at all, so the request is refused by the privilege system before RLS is
    // consulted. The distinction matters — `empty` would also be satisfied by a
    // table anon *may* read that happens to return no rows, which is exactly
    // the weaker state this expectation drifted back to when a restore
    // re-granted table-level SELECT (F-215).
    name: 'anon-cannot-read-profiles',
    expect: 'deny',
    run: ({ anon }) => anon.from('profiles').select('id').limit(1),
  },
  {
    name: 'anon-cannot-call-create-expense',
    expect: 'deny',
    run: ({ anon, experienceId }) =>
      anon.rpc('create_expense', {
        p_experience_id: experienceId ?? '00000000-0000-0000-0000-000000000000',
        p_description: 'probe',
        p_amount: 1,
        p_expense_date: '2026-01-01',
        p_split_method: 'even',
        p_shares: [],
      }),
  },

  // ---- expenses: create_expense is the only write path ------------------
  {
    name: 'direct-expense-insert-denied',
    expect: 'deny',
    run: async ({ authed, userId, experienceId }) => {
      if (!experienceId) return 'skip';
      // F-048: a leftover INSERT policy let any member plant an expense with
      // no splits — a total owed by nobody. The policy is dropped; only the
      // RPC may write.
      const { data, error } = await authed
        .from('expenses')
        .insert({
          experience_id: experienceId,
          paid_by: userId,
          description: 'audit probe — direct insert',
          amount: 1,
          expense_date: '2026-01-01',
          split_method: 'even',
        })
        .select('id');
      if (error) return { verdict: 'deny', detail: error.message };
      // If it landed, remove it before failing — probes never leave dirt.
      if (data?.length) await authed.from('expenses').delete().eq('id', data[0].id);
      return { verdict: 'allow', detail: 'direct insert accepted (removed)' };
    },
  },

  // ---- create_expense validation ---------------------------------------
  {
    name: 'create-expense-rejects-mismatched-shares',
    expect: 'deny',
    run: ({ authed, userId, experienceId }) =>
      experienceId
        ? authed.rpc('create_expense', {
            p_experience_id: experienceId,
            p_description: 'probe',
            p_amount: 100,
            p_expense_date: '2026-01-01',
            p_split_method: 'even',
            p_shares: [{ user_id: userId, share_amount: 60 }],
          })
        : 'skip',
  },
  {
    name: 'create-expense-rejects-non-member-participant',
    expect: 'deny',
    run: ({ authed, experienceId }) =>
      experienceId
        ? authed.rpc('create_expense', {
            p_experience_id: experienceId,
            p_description: 'probe',
            p_amount: 100,
            p_expense_date: '2026-01-01',
            p_split_method: 'even',
            p_shares: [{ user_id: '00000000-0000-0000-0000-000000000001', share_amount: 100 }],
          })
        : 'skip',
  },
  {
    name: 'create-expense-rejects-zero-amount',
    expect: 'deny',
    run: ({ authed, userId, experienceId }) =>
      experienceId
        ? authed.rpc('create_expense', {
            p_experience_id: experienceId,
            p_description: 'probe',
            p_amount: 0,
            p_expense_date: '2026-01-01',
            p_split_method: 'even',
            p_shares: [{ user_id: userId, share_amount: 0 }],
          })
        : 'skip',
  },
  {
    name: 'create-expense-rejects-empty-shares',
    expect: 'deny',
    run: ({ authed, experienceId }) =>
      experienceId
        ? authed.rpc('create_expense', {
            p_experience_id: experienceId,
            p_description: 'probe',
            p_amount: 100,
            p_expense_date: '2026-01-01',
            p_split_method: 'even',
            p_shares: [],
          })
        : 'skip',
  },

  // ---- expense lifecycle: create, attack the splits, settle, cascade ----
  {
    name: 'create-valid-expense',
    expect: 'allow',
    run: async ({ authed, userId, experienceId, state }) => {
      if (!experienceId) return 'skip';
      const { data, error } = await authed.rpc('create_expense', {
        p_experience_id: experienceId,
        p_description: 'audit probe expense',
        p_amount: 1.23,
        p_expense_date: '2026-01-01',
        p_split_method: 'even',
        p_shares: [{ user_id: userId, share_amount: 1.23 }],
      });
      if (error) return { verdict: 'deny', detail: error.message };
      state.expenseId = data;
      return 'allow';
    },
  },
  {
    name: 'splits-sum-to-expense-amount',
    expect: 'allow',
    run: async ({ authed, state }) => {
      if (!state.expenseId) return 'skip';
      const { data, error } = await authed
        .from('expense_splits')
        .select('id, share_amount')
        .eq('expense_id', state.expenseId);
      if (error || !data?.length) return { verdict: 'deny', detail: error?.message ?? 'no splits' };
      state.splitId = data[0].id;
      const sum = data.reduce((total, split) => total + Number(split.share_amount), 0);
      return sum === 1.23
        ? 'allow'
        : { verdict: 'deny', detail: `splits sum to ${sum}, expense is 1.23` };
    },
  },
  {
    name: 'direct-split-insert-denied',
    expect: 'deny',
    run: ({ authed, userId, state }) =>
      state.expenseId
        ? authed.from('expense_splits').insert({
            expense_id: state.expenseId,
            user_id: userId,
            share_amount: 0.01,
          })
        : 'skip',
  },
  {
    name: 'direct-split-amount-update-ineffective',
    expect: 'deny',
    run: async ({ authed, state }) => {
      if (!state.splitId) return 'skip';
      // No UPDATE policy exists, so PostgREST reports success on zero rows —
      // the re-read is what tells denial apart from a silent overwrite.
      await authed.from('expense_splits').update({ share_amount: 0 }).eq('id', state.splitId);
      const { data } = await authed.from('expense_splits').select('share_amount').eq('id', state.splitId).single();
      return Number(data?.share_amount) === 1.23
        ? { verdict: 'deny', detail: 'update matched no rows' }
        : { verdict: 'allow', detail: `share_amount became ${data?.share_amount}` };
    },
  },
  {
    name: 'direct-split-ispaid-update-ineffective',
    expect: 'deny',
    run: async ({ authed, state }) => {
      if (!state.splitId) return 'skip';
      await authed.from('expense_splits').update({ is_paid: true }).eq('id', state.splitId);
      const { data } = await authed.from('expense_splits').select('is_paid').eq('id', state.splitId).single();
      return data?.is_paid === false
        ? { verdict: 'deny', detail: 'update matched no rows' }
        : { verdict: 'allow', detail: 'is_paid was set directly' };
    },
  },
  {
    name: 'mark-split-paid-allowed-for-payer',
    expect: 'allow',
    run: async ({ authed, state }) => {
      if (!state.splitId) return 'skip';
      const { error } = await authed.rpc('mark_split_paid', { p_split_id: state.splitId });
      return error ? { verdict: 'deny', detail: error.message } : 'allow';
    },
  },
  {
    name: 'mark-split-paid-rejects-second-call',
    expect: 'deny',
    run: ({ authed, state }) =>
      state.splitId ? authed.rpc('mark_split_paid', { p_split_id: state.splitId }) : 'skip',
  },
  {
    name: 'delete-expense-cascades-splits',
    expect: 'allow',
    run: async ({ authed, state }) => {
      if (!state.expenseId) return 'skip';
      const { error } = await authed.from('expenses').delete().eq('id', state.expenseId);
      if (error) return { verdict: 'deny', detail: error.message };
      const { data } = await authed.from('expense_splits').select('id').eq('expense_id', state.expenseId);
      return data?.length === 0
        ? 'allow'
        : { verdict: 'deny', detail: `${data?.length} orphan splits left behind` };
    },
  },

  // ---- invites: expiry is bounded on insert and pinned after ------------
  {
    name: 'over-bound-invite-insert-denied',
    expect: 'deny',
    run: ({ authed, userId, experienceId }) =>
      experienceId
        ? authed.from('experience_invites').insert({
            experience_id: experienceId,
            created_by: userId,
            expires_at: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
          })
        : 'skip',
  },
  {
    name: 'invite-expiry-update-ineffective',
    expect: 'deny',
    run: async ({ authed, state }) => {
      const { data: invites } = await authed.from('experience_invites').select('id, expires_at').limit(1);
      if (!invites?.length) return 'skip';
      const invite = invites[0];
      const farFuture = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();
      await authed.from('experience_invites').update({ expires_at: farFuture }).eq('id', invite.id);
      const { data } = await authed.from('experience_invites').select('expires_at').eq('id', invite.id).single();
      if (new Date(data.expires_at).getTime() === new Date(invite.expires_at).getTime()) {
        return { verdict: 'deny', detail: 'update matched no rows' };
      }
      // If it landed, put it back before failing — probes never leave dirt.
      await authed.from('experience_invites').update({ expires_at: invite.expires_at }).eq('id', invite.id);
      return { verdict: 'allow', detail: 'expires_at was extendable (restored)' };
    },
  },

  // ---- storage: the path convention is the authorization ----------------
  {
    name: 'storage-foreign-path-upload-denied',
    expect: 'deny',
    run: ({ authed }) =>
      authed.storage
        .from('media')
        .upload(`${crypto.randomUUID()}/audit-probe.png`, PNG_1PX, { contentType: 'image/png' }),
  },

  // ---- experiences: no update policy means fields are pinned ------------
  {
    name: 'experience-direct-update-ineffective',
    expect: 'deny',
    run: async ({ authed, experienceId }) => {
      if (!experienceId) return 'skip';
      const { data: before } = await authed.from('experiences').select('name').eq('id', experienceId).single();
      await authed.from('experiences').update({ name: `${before.name} [probe]` }).eq('id', experienceId);
      const { data: after } = await authed.from('experiences').select('name').eq('id', experienceId).single();
      if (after.name === before.name) {
        return { verdict: 'deny', detail: 'update matched no rows' };
      }
      await authed.from('experiences').update({ name: before.name }).eq('id', experienceId);
      return { verdict: 'allow', detail: 'experience was renamed (restored)' };
    },
  },

  // ---- profiles: only your own row is writable --------------------------
  {
    name: 'cannot-update-another-users-profile',
    expect: 'deny',
    run: async ({ authed, userId }) => {
      const { data: others } = await authed.from('profiles').select('id, display_name').neq('id', userId).limit(1);
      if (!others?.length) return 'skip';
      const other = others[0];
      await authed.from('profiles').update({ display_name: 'audit probe' }).eq('id', other.id);
      const { data } = await authed.from('profiles').select('display_name').eq('id', other.id).single();
      if (data.display_name === other.display_name) {
        return { verdict: 'deny', detail: 'update matched no rows' };
      }
      await authed.from('profiles').update({ display_name: other.display_name }).eq('id', other.id);
      return { verdict: 'allow', detail: "another user's profile was writable (restored)" };
    },
  },

  // ---- media captions + comment edits: only the granted column moves ----
  // F-046 build-out: caption is uploader-editable and body is author-editable
  // via column-level grants — every other column must stay pinned. The block
  // creates its own media row (the DB never checks that storage_path points
  // at a real object) and cleans it up at the end, cascading the comment.
  {
    name: 'create-probe-media-row',
    expect: 'allow',
    run: async ({ authed, userId, experienceId, state }) => {
      if (!experienceId) return 'skip';
      const { data, error } = await authed
        .from('media')
        .insert({
          experience_id: experienceId,
          uploaded_by: userId,
          storage_path: `${experienceId}/audit-probe-caption.png`,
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
    name: 'caption-update-allowed-for-uploader',
    expect: 'allow',
    run: async ({ authed, state }) => {
      if (!state.mediaId) return 'skip';
      const { data, error } = await authed
        .from('media')
        .update({ caption: 'audit probe caption' })
        .eq('id', state.mediaId)
        .select('caption')
        .single();
      if (error) return { verdict: 'deny', detail: error.message };
      return data?.caption === 'audit probe caption'
        ? 'allow'
        : { verdict: 'deny', detail: `caption read back as ${data?.caption}` };
    },
  },
  {
    name: 'media-non-caption-update-denied',
    expect: 'deny',
    run: ({ authed, state }) =>
      state.mediaId
        ? authed.from('media').update({ storage_path: 'probe/hijacked.png' }).eq('id', state.mediaId)
        : 'skip',
  },
  {
    name: 'create-probe-comment',
    expect: 'allow',
    run: async ({ authed, userId, experienceId, state }) => {
      if (!state.mediaId) return 'skip';
      const { data, error } = await authed
        .from('comments')
        .insert({
          experience_id: experienceId,
          media_id: state.mediaId,
          author_id: userId,
          body: 'audit probe comment',
        })
        .select('id, edited_at')
        .single();
      if (error || !data) return { verdict: 'deny', detail: error?.message ?? 'no row returned' };
      if (data.edited_at !== null) return { verdict: 'deny', detail: 'edited_at set on insert' };
      state.commentId = data.id;
      return 'allow';
    },
  },
  {
    name: 'comment-body-update-allowed-for-author',
    expect: 'allow',
    run: async ({ authed, state }) => {
      if (!state.commentId) return 'skip';
      const { data, error } = await authed
        .from('comments')
        .update({ body: 'audit probe comment (edited)' })
        .eq('id', state.commentId)
        .select('body')
        .single();
      if (error) return { verdict: 'deny', detail: error.message };
      return data?.body === 'audit probe comment (edited)'
        ? 'allow'
        : { verdict: 'deny', detail: `body read back as ${data?.body}` };
    },
  },
  {
    name: 'comment-edit-sets-edited-at',
    expect: 'allow',
    run: async ({ authed, state }) => {
      if (!state.commentId) return 'skip';
      const { data } = await authed.from('comments').select('edited_at').eq('id', state.commentId).single();
      return data?.edited_at
        ? 'allow'
        : { verdict: 'deny', detail: 'edited_at still null after a body edit' };
    },
  },
  {
    name: 'comment-author-id-update-denied',
    expect: 'deny',
    run: ({ authed, state }) =>
      state.commentId
        ? authed
            .from('comments')
            .update({ author_id: '00000000-0000-0000-0000-000000000001' })
            .eq('id', state.commentId)
        : 'skip',
  },
  {
    name: 'another-users-comment-update-ineffective',
    expect: 'deny',
    run: async ({ authed, userId }) => {
      // body is a granted column, so this attempt passes the privilege check
      // and RLS filters it to zero rows — a 204, hence the re-read.
      const { data: others } = await authed.from('comments').select('id, body').neq('author_id', userId).limit(1);
      if (!others?.length) return 'skip';
      const other = others[0];
      await authed.from('comments').update({ body: 'audit probe overwrite' }).eq('id', other.id);
      const { data } = await authed.from('comments').select('body').eq('id', other.id).single();
      if (data.body === other.body) {
        return { verdict: 'deny', detail: 'update matched no rows' };
      }
      await authed.from('comments').update({ body: other.body }).eq('id', other.id);
      return { verdict: 'allow', detail: "another user's comment was writable (restored)" };
    },
  },
  // ---- comment deletion is a tombstoning RPC, not a DELETE ---------------
  // The DELETE policy was dropped so a client can't bypass the tombstone;
  // delete_comment archives the body and clears it.
  {
    name: 'direct-comment-delete-ineffective',
    expect: 'deny',
    run: async ({ authed, state }) => {
      if (!state.commentId) return 'skip';
      // No DELETE policy means RLS filters to zero rows and PostgREST still
      // answers 204 — the re-read is what tells refusal apart from success.
      await authed.from('comments').delete().eq('id', state.commentId);
      const { data } = await authed.from('comments').select('id').eq('id', state.commentId).maybeSingle();
      return data?.id === state.commentId
        ? { verdict: 'deny', detail: 'delete matched no rows' }
        : { verdict: 'allow', detail: 'comment was hard-deleted, bypassing the tombstone' };
    },
  },
  {
    name: 'delete-comment-rpc-rejects-another-users-comment',
    expect: 'deny',
    run: async ({ authed, userId }) => {
      const { data: others } = await authed.from('comments').select('id').neq('author_id', userId).limit(1);
      if (!others?.length) return 'skip';
      return authed.rpc('delete_comment', { p_comment_id: others[0].id });
    },
  },
  {
    name: 'delete-comment-rpc-tombstones-and-clears-body',
    expect: 'allow',
    run: async ({ authed, state }) => {
      if (!state.commentId) return 'skip';
      // Captured first: this comment was edited by an earlier probe, so the
      // check is that the delete leaves the stamp *untouched* — not that it's
      // null.
      const { data: before } = await authed
        .from('comments')
        .select('edited_at')
        .eq('id', state.commentId)
        .single();
      const { error } = await authed.rpc('delete_comment', { p_comment_id: state.commentId });
      if (error) return { verdict: 'deny', detail: error.message };
      const { data } = await authed
        .from('comments')
        .select('body, deleted_at, deleted_by, edited_at')
        .eq('id', state.commentId)
        .single();
      if (!data?.deleted_at) return { verdict: 'deny', detail: 'row was not tombstoned' };
      if (data.body !== null) return { verdict: 'deny', detail: `body survived as ${data.body}` };
      // The soft delete is an UPDATE, so the edited_at trigger must skip it.
      if (data.edited_at !== before?.edited_at) {
        return { verdict: 'deny', detail: 'delete moved edited_at' };
      }
      return 'allow';
    },
  },
  {
    name: 'delete-comment-rpc-rejects-second-call',
    expect: 'deny',
    run: ({ authed, state }) =>
      state.commentId ? authed.rpc('delete_comment', { p_comment_id: state.commentId }) : 'skip',
  },
  {
    name: 'deleted-comment-edit-ineffective',
    expect: 'deny',
    run: async ({ authed, state }) => {
      if (!state.commentId) return 'skip';
      // body is a granted column, so this passes the privilege check and the
      // policy's deleted_at guard is what has to refuse it — hence the re-read.
      await authed.from('comments').update({ body: 'resurrected' }).eq('id', state.commentId);
      const { data } = await authed.from('comments').select('body').eq('id', state.commentId).single();
      return data?.body === null
        ? { verdict: 'deny', detail: 'update matched no rows' }
        : { verdict: 'allow', detail: `tombstone was edited back to ${data?.body}` };
    },
  },
  {
    name: 'deleted-comments-archive-unreadable',
    expect: 'deny',
    // The probe above just archived a body, so there is a row to hide. Either
    // layer may refuse — no grant, or RLS enabled with zero policies filtering
    // every row — and both count. The archive row is deliberately left behind:
    // no client role can delete it, which is the point of the table.
    run: async ({ authed }) => {
      const { data, error } = await authed.from('deleted_comments').select('id, body').limit(1);
      if (error) return { verdict: 'deny', detail: error.message };
      return data?.length
        ? { verdict: 'allow', detail: `archived body readable: ${data[0].body}` }
        : { verdict: 'deny', detail: 'RLS returned no rows' };
    },
  },
  // ---- reactions: usable at all (F-141) --------------------------------
  // The table shipped with SELECT and INSERT policies, no DELETE policy and no
  // constraint on `emoji`, and zero client code. These encode the three things
  // that had to become true for it to be a feature rather than a table.
  {
    name: 'reaction-insert-allowed-for-member',
    expect: 'allow',
    run: async ({ authed, userId, state }) => {
      if (!state.mediaId) return 'skip';
      const { data, error } = await authed
        .from('reactions')
        .insert({ media_id: state.mediaId, user_id: userId, emoji: '👍' })
        .select('id')
        .single();
      if (error || !data) return { verdict: 'deny', detail: error?.message ?? 'no row returned' };
      state.reactionId = data.id;
      return 'allow';
    },
  },
  {
    // The finding itself: before the DELETE policy existed this was impossible,
    // so a reaction was a one-way door.
    name: 'reaction-delete-allowed-for-owner',
    expect: 'allow',
    run: async ({ authed, state }) => {
      if (!state.reactionId) return 'skip';
      const { error } = await authed.from('reactions').delete().eq('id', state.reactionId);
      if (error) return { verdict: 'deny', detail: error.message };
      // PostgREST returns 204 for a delete RLS filtered to zero rows, so the
      // re-read is what tells success apart from a silent no-op.
      const { data } = await authed.from('reactions').select('id').eq('id', state.reactionId);
      return data?.length === 0 ? 'allow' : { verdict: 'deny', detail: 'row survived the delete' };
    },
  },
  {
    name: 'reaction-foreign-user-id-insert-denied',
    expect: 'deny',
    run: ({ authed, state }) => {
      if (!state.mediaId) return 'skip';
      // Authorship is pinned by the INSERT policy's `user_id = auth.uid()`;
      // without it a member could react on someone else's behalf.
      return authed
        .from('reactions')
        .insert({ media_id: state.mediaId, user_id: '00000000-0000-0000-0000-000000000000', emoji: '👍' });
    },
  },
  {
    name: 'reaction-emoji-outside-the-set-denied',
    expect: 'deny',
    run: ({ authed, userId, state }) => {
      if (!state.mediaId) return 'skip';
      // `emoji` was unbounded text until F-141 — a member could store a
      // megabyte of anything and the page would render it.
      return authed.from('reactions').insert({ media_id: state.mediaId, user_id: userId, emoji: '🦄' });
    },
  },
  {
    name: 'reaction-every-client-palette-emoji-accepted',
    expect: 'allow',
    run: async ({ authed, userId, state }) => {
      if (!state.mediaId) return 'skip';
      const palette = clientReactionPalette();
      if (palette.length === 0) return { verdict: 'deny', detail: 'client palette is empty' };

      const { error } = await authed
        .from('reactions')
        .insert(palette.map((emoji) => ({ media_id: state.mediaId, user_id: userId, emoji })));
      if (error) return { verdict: 'deny', detail: `${error.message} — client palette disagrees with the constraint` };

      const { data } = await authed.from('reactions').select('emoji').eq('media_id', state.mediaId);
      const stored = data?.length ?? 0;
      await authed.from('reactions').delete().eq('media_id', state.mediaId);

      return stored === palette.length
        ? { verdict: 'allow', detail: `${stored} of ${palette.length} round-tripped byte-identically` }
        : { verdict: 'deny', detail: `inserted ${palette.length}, stored ${stored}` };
    },
  },
  {
    name: 'probe-media-row-cleanup',
    expect: 'allow',
    run: async ({ authed, state }) => {
      if (!state.mediaId) return 'skip';
      const { data, error } = await authed.from('media').delete().eq('id', state.mediaId).select('id');
      if (error) return { verdict: 'deny', detail: error.message };
      return data?.length === 1 ? 'allow' : { verdict: 'deny', detail: 'delete matched no rows' };
    },
  },
];
