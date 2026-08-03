// Collab lane: B edits and tombstones its own comments while A has the photo
// detail page open. Establishes the extent of F-066 by execution.
// COLLAB_ACT=edit|tombstone|deletePhoto|comment

const KYOTO = '397d5676-36c9-407d-9ac4-b4ad472155eb';
const MEDIA = process.env.COLLAB_MEDIA ?? 'db2030f8-5e8d-4cf4-90d6-f245e59d7d01';
const act = process.env.COLLAB_ACT ?? 'edit';
const at = process.env.COLLAB_AT ? Number(process.env.COLLAB_AT) : null;

async function waitUntil(ts) {
  if (!ts) return;
  while (Date.now() < ts - 25) await new Promise((r) => setTimeout(r, 5));
  while (Date.now() < ts) {}
}

export default [
  {
    name: `B-comments-${act}`,
    expect: 'allow',
    async run({ authed, userId }) {
      await waitUntil(at);
      const t0 = Date.now();
      let r;
      if (act === 'edit') {
        r = await authed.from('comments').update({ body: '[collab] B comment x1 EDITED' }).eq('id', process.env.COLLAB_COMMENT).select('id, body, edited_at');
      } else if (act === 'tombstone') {
        r = await authed.rpc('delete_comment', { p_comment_id: process.env.COLLAB_COMMENT });
      } else if (act === 'deletePhoto') {
        const s = await authed.storage.from('media').remove([process.env.COLLAB_PATH]);
        console.log(`  storage remove: ${JSON.stringify(s.data)} err=${s.error?.message}`);
        r = await authed.from('media').delete().eq('id', MEDIA).select('id');
      } else if (act === 'comment') {
        r = await authed.from('comments').insert({ experience_id: KYOTO, media_id: MEDIA, author_id: userId, body: `[collab] B comment ${process.env.COLLAB_TAG ?? ''}` }).select('id');
      } else {
        return 'skip';
      }
      console.log(`\n  ${act} fired ${new Date(t0).toISOString()} (+${Date.now() - t0}ms) err=${r.error?.message ?? 'none'} data=${JSON.stringify(r.data)}`);
      return 'allow';
    },
  },
];
