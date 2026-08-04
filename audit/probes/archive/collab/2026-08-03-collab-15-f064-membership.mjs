// F-064 regression test: a removed member must not be able to mutate an
// experience's content.
//
// **Needs two identities.** There is no self-leave path — `admins can remove
// non-owners` is the only DELETE policy on experience_members, so a plain
// member cannot remove themselves and an owner cannot remove their own row.
// The removal must be performed by the owner, which is the browser client.
//
// Orchestration (COLLAB_ACT):
//   seed    → B writes a comment in the seeded experience, prints its id
//   attack  → B attempts delete_comment(COLLAB_COMMENT_ID); must be REFUSED
//             while B's membership row is deleted by the owner in between
//   verify  → B (membership restored) confirms the comment was not tombstoned,
//             then deletes it properly, proving the feature still works
//
// Before 20260803234212 the `attack` step succeeded: body cleared and archived
// from outside the experience.
const ID = process.env.COLLAB_COMMENT_ID;

// The harness derives experienceId by selecting experiences, which a removed
// member cannot see — so the attack step would skip rather than run. Pass it in.
const EXPERIENCE_ID = process.env.COLLAB_EXPERIENCE_ID;

export default [
  {
    name: `f064-membership (${process.env.COLLAB_ACT ?? 'seed'})`,
    expect: 'allow',
    run: async ({ authed, userId, experienceId: fromHarness }) => {
      const experienceId = EXPERIENCE_ID ?? fromHarness;
      if (!experienceId) return 'skip';
      const act = process.env.COLLAB_ACT ?? 'seed';

      if (act === 'seed') {
        const { data, error } = await authed
          .from('comments')
          .insert({
            experience_id: experienceId,
            media_id: null,
            author_id: userId,
            body: '[collab] F-064 verify — should survive the removed-member attack',
          })
          .select('id')
          .single();
        return error || !data
          ? { verdict: 'deny', detail: error?.message ?? 'no comment' }
          : { verdict: 'allow', detail: `COLLAB_COMMENT_ID=${data.id}` };
      }

      if (act === 'attack') {
        if (!ID) return { verdict: 'deny', detail: 'set COLLAB_COMMENT_ID' };
        const { data: rows } = await authed
          .from('experience_members')
          .select('user_id')
          .eq('experience_id', experienceId)
          .eq('user_id', userId);
        const stillMember = (rows?.length ?? 0) > 0;

        const { error } = await authed.rpc('delete_comment', { p_comment_id: ID });
        return {
          verdict: error && !stillMember ? 'allow' : 'deny',
          detail: `stillMember=${stillMember} · rpc=${error ? `REFUSED (${error.message})` : 'ACCEPTED — F-064 regressed'}`,
        };
      }

      // verify
      if (!ID) return { verdict: 'deny', detail: 'set COLLAB_COMMENT_ID' };
      const { data: row } = await authed.from('comments').select('deleted_at').eq('id', ID).maybeSingle();
      const untouched = row !== null && row.deleted_at === null;

      const { error: cleanupError } = await authed.rpc('delete_comment', { p_comment_id: ID });
      return {
        verdict: untouched && !cleanupError ? 'allow' : 'deny',
        detail: `survivedTheAttack=${untouched} · memberCanStillDelete=${!cleanupError}${cleanupError ? ` (${cleanupError.message})` : ''}`,
      };
    },
  },
];
