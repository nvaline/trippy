// Collab lane: B owns a scratch experience with A as a member, so the browser
// (A) can be parked inside it while its creator (B) deletes it.
// COLLAB_PHASE=create|delete

const A = '6f232ea7-99c4-4377-acba-4706505b3f59';
const phase = process.env.COLLAB_PHASE ?? 'create';

export default [
  {
    name: `B-scratch-${phase}`,
    expect: 'allow',
    async run({ authed, userId }) {
      if (phase === 'create') {
        const e = await authed
          .from('experiences')
          .insert({ name: '[collab] B-owned scratch', created_by: userId, start_date: '2026-08-10', end_date: '2026-08-11' })
          .select('id')
          .single();
        const id = e.data?.id;
        console.log(`\n  experience ${id} err=${e.error?.message ?? 'none'}`);
        const m = await authed.from('experience_members').insert({ experience_id: id, user_id: A, role: 'member' }).select('user_id');
        console.log(`  added A: ${JSON.stringify(m.data)} err=${m.error?.message ?? 'none'}`);
        const c = await authed.from('chat_messages').insert({ experience_id: id, author_id: userId, body: '[collab] scratch chat before deletion' }).select('id');
        console.log(`  chat: ${JSON.stringify(c.data)} err=${c.error?.message ?? 'none'}`);
        const x = await authed.rpc('create_expense', {
          p_experience_id: id,
          p_description: '[collab] scratch expense',
          p_amount: 8,
          p_expense_date: '2026-08-10',
          p_split_method: 'even',
          p_shares: [
            { user_id: A, share_amount: 4 },
            { user_id: userId, share_amount: 4 },
          ],
        });
        console.log(`  expense: ${x.data} err=${x.error?.message ?? 'none'}`);
        return 'allow';
      }

      const id = process.env.COLLAB_EXP;
      const t0 = Date.now();
      const d = await authed.from('experiences').delete().eq('id', id).select('id');
      console.log(`\n  deleted at ${new Date(t0).toISOString()} (+${Date.now() - t0}ms): ${JSON.stringify(d.data)} err=${d.error?.message ?? 'none'}`);
      return 'allow';
    },
  },
];
