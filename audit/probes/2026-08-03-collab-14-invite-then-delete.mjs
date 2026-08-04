// F-112 verification fixture, as client B.
//
//   COLLAB_ACT=create  → create an item and invite the other member (pending)
//   COLLAB_ACT=delete  → delete that item, simulating the race
//
// Between the two, client A opens the item modal; after the delete, A clicks
// "Accept invite" and must now see an error rather than "Leave event".
const MARKER = '[collab] F-112 verify';

export default [
  {
    name: `invite-then-delete (${process.env.COLLAB_ACT ?? 'create'})`,
    expect: 'allow',
    run: async ({ authed, userId, experienceId }) => {
      if (!experienceId) return 'skip';
      const act = process.env.COLLAB_ACT ?? 'create';

      if (act === 'delete') {
        const { data } = await authed
          .from('itinerary_items')
          .select('id, title')
          .eq('experience_id', experienceId)
          .like('title', `${MARKER}%`);
        for (const row of data ?? []) {
          await authed.from('itinerary_items').delete().eq('id', row.id);
        }
        return { verdict: 'allow', detail: `deleted ${data?.length ?? 0} item(s)` };
      }

      const { data: members } = await authed
        .from('experience_members')
        .select('user_id')
        .eq('experience_id', experienceId);
      const other = members?.map((m) => m.user_id).find((id) => id !== userId);
      if (!other) return { verdict: 'deny', detail: 'no second member' };

      const { data: item, error } = await authed
        .from('itinerary_items')
        .insert({
          experience_id: experienceId,
          created_by: userId,
          title: `${MARKER} item`,
          item_date: '2026-08-06',
          start_time: '14:00',
          end_time: '15:00',
          is_private: false,
        })
        .select('id')
        .single();
      if (error || !item) return { verdict: 'deny', detail: error?.message ?? 'no item' };

      const { error: inviteError } = await authed.from('itinerary_item_attendees').insert({
        itinerary_item_id: item.id,
        user_id: other,
        status: 'pending',
        invited_by: userId,
      });
      if (inviteError) return { verdict: 'deny', detail: inviteError.message };

      return { verdict: 'allow', detail: `item ${item.id}, invited ${other}` };
    },
  },
];
