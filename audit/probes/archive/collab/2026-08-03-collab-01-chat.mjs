// Collab lane, run 1: chat realtime propagation from B -> A.
// B (audit@trippy.local, node) posts. Client A (browser) is observed separately.

const KYOTO = '397d5676-36c9-407d-9ac4-b4ad472155eb';
const tag = process.env.COLLAB_TAG ?? String(Date.now()).slice(-6);

export default [
  {
    name: 'B-posts-chat-message',
    expect: 'allow',
    async run({ authed, userId }) {
      const body = `[collab] B insert ${tag}`;
      const t0 = Date.now();
      const r = await authed
        .from('chat_messages')
        .insert({ experience_id: KYOTO, author_id: userId, body })
        .select('id, created_at')
        .single();
      console.log(`\n  posted "${body}" at ${new Date(t0).toISOString()} (+${Date.now() - t0}ms)`);
      console.log(`  row: ${JSON.stringify(r.data)} err=${r.error?.message ?? 'none'}`);
      return r;
    },
  },
];
