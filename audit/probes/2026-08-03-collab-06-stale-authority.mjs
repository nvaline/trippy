// Collab lane, Pass 3: does the server still let a *removed* member act?
//
// F-064 on the ledger says the comment/media UPDATE policies and delete_comment
// drop the membership check their INSERT counterparts carry, and calls it
// unreachable because member removal doesn't exist. Removal has no UI, but the
// policy "admins can remove non-owners" exists, so the owner can do it from a
// devtools console — which makes F-064 reachable. This suite is client B's half:
// client A removes/restores the membership row between phases.
//
// COLLAB_PHASE=setup   -> B creates a comment it owns (run while B is a member)
// COLLAB_PHASE=probe   -> B attempts every write, expecting all to be denied
// COLLAB_PHASE=cleanup -> B removes what it can

const KYOTO = '397d5676-36c9-407d-9ac4-b4ad472155eb';
const MEDIA = process.env.COLLAB_MEDIA ?? 'db2030f8-5e8d-4cf4-90d6-f245e59d7d01';
const phase = process.env.COLLAB_PHASE ?? 'probe';

export default [
  {
    name: `B-stale-authority-${phase}`,
    expect: 'allow',
    async run({ authed, userId }) {
      if (phase === 'setup') {
        const c = await authed
          .from('comments')
          .insert({ experience_id: KYOTO, media_id: MEDIA, author_id: userId, body: '[collab] B comment before removal' })
          .select('id')
          .single();
        console.log(`\n  comment id = ${c.data?.id} err=${c.error?.message}`);
        return 'allow';
      }

      const commentId = process.env.COLLAB_COMMENT;
      const attempts = {
        'select experience (read path)': () => authed.from('experiences').select('id, name').eq('id', KYOTO),
        'select chat (read path)': () => authed.from('chat_messages').select('id').eq('experience_id', KYOTO).limit(1),
        'insert comment (INSERT policy checks membership)': () =>
          authed.from('comments').insert({ experience_id: KYOTO, media_id: MEDIA, author_id: userId, body: '[collab] post-removal insert' }).select('id'),
        'UPDATE own comment body (F-064: policy has no membership check)': () =>
          authed.from('comments').update({ body: '[collab] EDITED AFTER REMOVAL' }).eq('id', commentId).select('id, body'),
        'UPDATE own media caption (F-064)': () =>
          authed.from('media').update({ caption: '[collab] CAPTION EDITED AFTER REMOVAL' }).eq('id', MEDIA).select('id, caption'),
        'delete_comment RPC (F-064)': () => authed.rpc('delete_comment', { p_comment_id: commentId }),
        'post chat (INSERT policy checks membership)': () =>
          authed.from('chat_messages').insert({ experience_id: KYOTO, author_id: userId, body: '[collab] post-removal chat' }).select('id'),
        'create_expense RPC (checks membership)': () =>
          authed.rpc('create_expense', {
            p_experience_id: KYOTO,
            p_description: '[collab] post-removal expense',
            p_amount: 1,
            p_expense_date: '2026-08-03',
            p_split_method: 'even',
            p_shares: [{ user_id: userId, share_amount: 1 }],
          }),
      };

      console.log('');
      for (const [label, fn] of Object.entries(attempts)) {
        const r = await fn();
        const rows = Array.isArray(r.data) ? r.data.length : r.data == null ? 0 : 1;
        console.log(`  ${r.error ? 'DENIED ' : rows > 0 ? 'ALLOWED' : 'ZEROROW'}  ${label}`);
        console.log(`            err=${r.error?.message ?? 'none'} data=${JSON.stringify(r.data)}`);
      }

      // Re-read the comment and the media row through B's own (now non-member)
      // session AND report what actually persisted.
      const back = await authed.from('comments').select('id, body, deleted_at').eq('id', commentId);
      console.log(`  re-read comment: ${JSON.stringify(back.data)} err=${back.error?.message ?? 'none'}`);
      const m = await authed.from('media').select('id, caption').eq('id', MEDIA);
      console.log(`  re-read media:   ${JSON.stringify(m.data)} err=${m.error?.message ?? 'none'}`);
      return 'allow';
    },
  },
];
