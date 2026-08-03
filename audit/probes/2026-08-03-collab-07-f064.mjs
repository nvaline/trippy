// Collab lane, Pass 3, isolated: F-064's two UPDATE policies only.
// Run with COLLAB_PHASE=setup while B is a member, then remove B, then
// COLLAB_PHASE=probe. Client A verifies persistence, because a removed B
// can no longer SELECT the row and cannot tell denial from silent success.

const KYOTO = '397d5676-36c9-407d-9ac4-b4ad472155eb';
const MEDIA = 'db2030f8-5e8d-4cf4-90d6-f245e59d7d01';
const phase = process.env.COLLAB_PHASE ?? 'probe';

export default [
  {
    name: `f064-${phase}`,
    expect: 'allow',
    async run({ authed, userId }) {
      if (phase === 'setup') {
        const c = await authed
          .from('comments')
          .insert({ experience_id: KYOTO, media_id: MEDIA, author_id: userId, body: '[collab] F064 original body' })
          .select('id, body')
          .single();
        console.log(`\n  comment = ${JSON.stringify(c.data)} err=${c.error?.message}`);
        return 'allow';
      }

      const id = process.env.COLLAB_COMMENT;
      // No .select(): a RETURNING clause is filtered by the SELECT policy, which
      // a removed member fails, so asking for it cannot distinguish "the UPDATE
      // was refused" from "the UPDATE applied and I can't read it back".
      const u1 = await authed.from('comments').update({ body: '[collab] F064 EDITED AFTER REMOVAL' }).eq('id', id);
      console.log(`\n  comment UPDATE (no returning): status=${u1.status} err=${u1.error?.message ?? 'none'}`);
      const u2 = await authed.from('media').update({ caption: '[collab] F064 CAPTION AFTER REMOVAL' }).eq('id', MEDIA);
      console.log(`  media  UPDATE (no returning): status=${u2.status} err=${u2.error?.message ?? 'none'}`);
      return 'allow';
    },
  },
];
