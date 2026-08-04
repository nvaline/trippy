// Collab lane: what is left readable to member B after the creator deletes the
// experience out from under them? COLLAB_PHASE=before|after.

const EXP = process.env.COLLAB_EXP;
const phase = process.env.COLLAB_PHASE ?? 'before';

export default [
  {
    name: `B-deleted-experience-${phase}`,
    expect: 'allow',
    async run({ authed, userId }) {
      console.log('');
      for (const [t, f] of [
        ['experiences', 'id'],
        ['experience_members', 'experience_id'],
        ['chat_messages', 'experience_id'],
        ['experience_invites', 'experience_id'],
      ]) {
        const r = await authed.from(t).select('*').eq(f, EXP);
        console.log(`  ${t}: ${r.error ? 'ERR ' + r.error.message : r.data.length + ' rows'}`);
      }
      const post = await authed.from('chat_messages').insert({ experience_id: EXP, author_id: userId, body: '[collab] B post after deletion' }).select('id');
      console.log(`  post chat: err=${post.error?.message ?? 'none'} data=${JSON.stringify(post.data)}`);
      const notif = await authed.from('notifications').select('*').order('created_at', { ascending: false }).limit(5);
      console.log(`  notifications for B: ${JSON.stringify(notif.data)} err=${notif.error?.message ?? 'none'}`);
      const list = await authed.from('experiences').select('id, name');
      console.log(`  B's experience list: ${JSON.stringify(list.data)}`);
      return 'allow';
    },
  },
];
