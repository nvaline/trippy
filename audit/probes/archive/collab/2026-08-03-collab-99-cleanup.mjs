// Collab lane cleanup: B removes everything B created that has a delete path.
// What cannot be removed is listed at the end for the report.

const KYOTO = '397d5676-36c9-407d-9ac4-b4ad472155eb';

export default [
  {
    name: 'cleanup-B',
    expect: 'allow',
    async run({ authed, userId }) {
      console.log('');
      const exp = await authed.from('expenses').delete().eq('paid_by', userId).eq('experience_id', KYOTO).select('id, description');
      console.log(`  expenses removed: ${JSON.stringify(exp.data)} err=${exp.error?.message ?? 'none'}`);

      const ideas = await authed.from('ideas').delete().eq('suggested_by', userId).eq('experience_id', KYOTO).select('id, body');
      console.log(`  ideas removed: ${JSON.stringify(ideas.data)} err=${ideas.error?.message ?? 'none'}`);

      const votes = await authed.from('idea_votes').delete().eq('user_id', userId).select('idea_id');
      console.log(`  votes removed: ${JSON.stringify(votes.data)} err=${votes.error?.message ?? 'none'}`);

      const items = await authed.from('itinerary_items').delete().eq('created_by', userId).eq('experience_id', KYOTO).select('id, title');
      console.log(`  itinerary items removed: ${JSON.stringify(items.data)} err=${items.error?.message ?? 'none'}`);

      const media = await authed.from('media').delete().eq('uploaded_by', userId).eq('experience_id', KYOTO).select('id, storage_path');
      console.log(`  media removed: ${JSON.stringify(media.data)} err=${media.error?.message ?? 'none'}`);

      const invites = await authed.from('experience_invites').select('id, expires_at').eq('experience_id', KYOTO);
      console.log(`  invites left (seed, untouched): ${JSON.stringify(invites.data)}`);

      console.log('\n  --- residue ---');
      const chat = await authed.from('chat_messages').select('id, body, author_id, created_at').eq('experience_id', KYOTO).like('body', '%[collab]%').order('created_at');
      console.log(`  chat_messages with [collab] (no delete policy — CANNOT be removed): ${chat.data?.length}`);
      for (const r of chat.data ?? []) console.log(`      ${r.created_at}  ${r.body}`);
      const comments = await authed.from('comments').select('id, body, deleted_at').eq('experience_id', KYOTO);
      console.log(`  comments remaining: ${JSON.stringify(comments.data)}`);
      const expenses = await authed.from('expenses').select('id, description, paid_by').eq('experience_id', KYOTO);
      console.log(`  expenses remaining: ${JSON.stringify(expenses.data)}`);
      const its = await authed.from('itinerary_items').select('id, title').eq('experience_id', KYOTO);
      console.log(`  itinerary items remaining: ${its.data?.map((x) => x.title).join(' | ')}`);
      const id2 = await authed.from('ideas').select('id, body').eq('experience_id', KYOTO);
      console.log(`  ideas remaining: ${id2.data?.map((x) => x.body).join(' | ')}`);
      const mem = await authed.from('experience_members').select('user_id, role').eq('experience_id', KYOTO);
      console.log(`  members: ${JSON.stringify(mem.data)}`);
      const mine = await authed.from('experiences').select('id, name');
      console.log(`  experiences visible to B: ${JSON.stringify(mine.data)}`);
      return 'allow';
    },
  },
];
