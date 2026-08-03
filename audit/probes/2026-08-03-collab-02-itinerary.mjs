// Collab lane, run 2: B creates a public itinerary item in Kyoto.
// Drives the chat-announces-what-the-itinerary-tab-doesn't-have test.
// COLLAB_ACT=create|delete|invite ; COLLAB_ITEM=<uuid> for delete/invite.

const KYOTO = '397d5676-36c9-407d-9ac4-b4ad472155eb';
const A = '6f232ea7-99c4-4377-acba-4706505b3f59';
const act = process.env.COLLAB_ACT ?? 'create';
const tag = process.env.COLLAB_TAG ?? 'x';

export default [
  {
    name: `B-itinerary-${act}`,
    expect: 'allow',
    async run({ authed, userId }) {
      if (act === 'create') {
        const t0 = Date.now();
        const r = await authed
          .from('itinerary_items')
          .insert({
            experience_id: KYOTO,
            created_by: userId,
            title: `[collab] B item ${tag}`,
            item_date: process.env.COLLAB_DATE ?? '2026-08-03',
            start_time: process.env.COLLAB_START ?? '09:30:00',
            end_time: process.env.COLLAB_END ?? '10:30:00',
            is_private: false,
          })
          .select('id, title, item_date, start_time, end_time')
          .single();
        console.log(`\n  created at ${new Date(t0).toISOString()} (+${Date.now() - t0}ms): ${JSON.stringify(r.data)} err=${r.error?.message}`);
        const chat = await authed
          .from('chat_messages')
          .select('id, body, author_id, itinerary_item_id, created_at')
          .eq('itinerary_item_id', r.data?.id ?? '00000000-0000-0000-0000-000000000000');
        console.log(`  system chat row(s): ${JSON.stringify(chat.data)}`);
        return r;
      }

      if (act === 'delete') {
        const id = process.env.COLLAB_ITEM;
        const t0 = Date.now();
        const r = await authed.from('itinerary_items').delete().eq('id', id).select('id');
        console.log(`\n  deleted ${id} at ${new Date(t0).toISOString()} (+${Date.now() - t0}ms): ${JSON.stringify(r.data)} err=${r.error?.message}`);
        const chat = await authed
          .from('chat_messages')
          .select('id, itinerary_item_id, itinerary_item_deleted_by, itinerary_item_deleted_at')
          .eq('itinerary_item_id', id);
        console.log(`  tombstoned chat row(s): ${JSON.stringify(chat.data)}`);
        return r;
      }

      if (act === 'invite') {
        const id = process.env.COLLAB_ITEM;
        const t0 = Date.now();
        const r = await authed
          .from('itinerary_item_attendees')
          .insert({ itinerary_item_id: id, user_id: A, status: 'pending', invited_by: userId })
          .select('id, user_id, status')
          .single();
        console.log(`\n  invited A to ${id} at ${new Date(t0).toISOString()}: ${JSON.stringify(r.data)} err=${r.error?.message}`);
        return r;
      }

      return 'skip';
    },
  },
];
