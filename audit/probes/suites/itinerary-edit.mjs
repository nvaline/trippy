// F-145: editing an itinerary item.
//
// The claims worth attacking here are not "can the creator edit" — that is one
// UPDATE — but the two the design rests on:
//
//   1. The column grant, not the policy, is what pins is_private,
//      experience_id, created_by and source_idea_id. RLS WITH CHECK sees only
//      the new row and cannot tell which columns moved, so if the grant is
//      wrong the policy will not catch it. Each pinned column is attacked
//      individually.
//   2. The edit rewrites the item's existing system chat message in place
//      instead of posting a second one — the collateral F-145 was filed about.
//
// Single-user suite: "another member cannot edit my item" needs a second
// account and belongs with the three-account suites. What is provable here is
// that the columns are unwritable and the chat stays truthful.

const FOREIGN_UUID = '00000000-0000-0000-0000-0000000000ff';

async function readItem(authed, id, columns) {
  const { data } = await authed.from('itinerary_items').select(columns).eq('id', id).maybeSingle();
  return data;
}

/** The author-less system announcement for an item, if one exists. */
async function readSystemMessages(authed, itemId) {
  const { data } = await authed
    .from('chat_messages')
    .select('id, body, author_id')
    .eq('itinerary_item_id', itemId)
    .is('author_id', null);
  return data ?? [];
}

export default [
  {
    // Its own experience, not the seeded one. The item's system chat message
    // has author_id = null, which the chat delete policy correctly refuses to
    // let any member remove — so running this against the shared fixture would
    // leave a tombstoned message in its transcript on every run. Deleting an
    // experience cascades its items, attendees and messages, which is the only
    // cleanup available that actually cleans up.
    name: 'itinerary-edit-setup-create-experience',
    expect: 'allow',
    run: async ({ authed, userId, state }) => {
      const result = await authed
        .from('experiences')
        .insert({
          name: '[probe] itinerary edit',
          start_date: '2026-08-11',
          end_date: '2026-08-13',
          created_by: userId,
        })
        .select('id')
        .single();
      state.experienceId = result.data?.id ?? null;
      return result;
    },
  },
  {
    name: 'itinerary-edit-setup-create-item',
    expect: 'allow',
    run: async ({ authed, userId, state }) => {
      if (!state.experienceId) return 'skip';
      const result = await authed
        .from('itinerary_items')
        .insert({
          experience_id: state.experienceId,
          created_by: userId,
          title: '[probe] editable event',
          item_date: '2026-08-11',
          start_time: '09:00:00',
          end_time: '10:00:00',
          is_private: false,
        })
        .select('id')
        .single();
      state.itemId = result.data?.id ?? null;
      return result;
    },
  },
  {
    name: 'itinerary-edit-setup-announcement-exists',
    expect: 'allow',
    run: async ({ authed, state }) => {
      if (!state.itemId) return 'skip';
      const messages = await readSystemMessages(authed, state.itemId);
      state.messageId = messages[0]?.id ?? null;
      return messages.length === 1
        ? { verdict: 'allow', detail: `one system message: "${messages[0].body}"` }
        : { verdict: 'deny', detail: `expected exactly one, found ${messages.length}` };
    },
  },

  // ---- the allow path ----------------------------------------------------
  {
    name: 'itinerary-edit-creator-can-change-the-four-editable-columns',
    expect: 'allow',
    run: ({ authed, state }) => {
      if (!state.itemId) return 'skip';
      return authed
        .from('itinerary_items')
        .update({ title: '[probe] renamed event', item_date: '2026-08-12', start_time: '14:00:00', end_time: '15:30:00' })
        .eq('id', state.itemId)
        .select('id');
    },
  },
  {
    name: 'itinerary-edit-the-change-actually-landed',
    expect: 'allow',
    run: async ({ authed, state }) => {
      if (!state.itemId) return 'skip';
      const row = await readItem(authed, state.itemId, 'title, item_date, start_time, end_time');
      const landed =
        row?.title === '[probe] renamed event' &&
        row?.item_date === '2026-08-12' &&
        row?.start_time === '14:00:00' &&
        row?.end_time === '15:30:00';
      return landed ? 'allow' : { verdict: 'deny', detail: `unexpected row: ${JSON.stringify(row)}` };
    },
  },
  {
    name: 'itinerary-edit-rewrites-the-chat-message-in-place',
    expect: 'allow',
    run: async ({ authed, state }) => {
      if (!state.itemId) return 'skip';
      const messages = await readSystemMessages(authed, state.itemId);
      if (messages.length !== 1) {
        // A second message is the exact regression F-145 exists to prevent.
        return { verdict: 'deny', detail: `expected one system message, found ${messages.length}` };
      }
      const sameRow = messages[0].id === state.messageId;
      const retitled = messages[0].body.includes('[probe] renamed event');
      const retimed = messages[0].body.includes('2:00 PM') && messages[0].body.includes('3:30 PM');
      return sameRow && retitled && retimed
        ? { verdict: 'allow', detail: messages[0].body }
        : { verdict: 'deny', detail: `sameRow=${sameRow} body="${messages[0].body}"` };
    },
  },

  // ---- the pinned columns, one attack each -------------------------------
  {
    name: 'itinerary-edit-cannot-flip-is-private',
    expect: 'deny',
    run: ({ authed, state }) => {
      if (!state.itemId) return 'skip';
      // Would strand the item's attendees and pending invites behind a select
      // policy that only shows it to its creator.
      return authed.from('itinerary_items').update({ is_private: true }).eq('id', state.itemId).select('id');
    },
  },
  {
    name: 'itinerary-edit-cannot-move-the-item-to-another-experience',
    expect: 'deny',
    run: ({ authed, state }) => {
      if (!state.itemId) return 'skip';
      // The membership check that authorised the item is keyed on
      // experience_id; a writable one would escape it.
      return authed
        .from('itinerary_items')
        .update({ experience_id: FOREIGN_UUID })
        .eq('id', state.itemId)
        .select('id');
    },
  },
  {
    name: 'itinerary-edit-cannot-reassign-created-by',
    expect: 'deny',
    run: ({ authed, state }) => {
      if (!state.itemId) return 'skip';
      // created_by is what both the update and delete policies key on.
      return authed.from('itinerary_items').update({ created_by: FOREIGN_UUID }).eq('id', state.itemId).select('id');
    },
  },
  {
    name: 'itinerary-edit-cannot-rewrite-source-idea-id',
    expect: 'deny',
    run: ({ authed, state }) => {
      if (!state.itemId) return 'skip';
      return authed
        .from('itinerary_items')
        .update({ source_idea_id: FOREIGN_UUID })
        .eq('id', state.itemId)
        .select('id');
    },
  },
  {
    name: 'itinerary-edit-cannot-invert-the-times',
    expect: 'deny',
    run: ({ authed, state }) => {
      if (!state.itemId) return 'skip';
      // The table's check constraint, proving it still applies on UPDATE and
      // not only on INSERT.
      return authed
        .from('itinerary_items')
        .update({ start_time: '16:00:00', end_time: '15:00:00' })
        .eq('id', state.itemId)
        .select('id');
    },
  },
  {
    name: 'itinerary-edit-none-of-the-refused-writes-changed-the-row',
    expect: 'allow',
    run: async ({ authed, userId, state }) => {
      if (!state.itemId) return 'skip';
      // PostgREST answers an RLS-filtered update with 204, so only a read-back
      // separates "refused" from "silently applied".
      const row = await readItem(authed, state.itemId, 'is_private, experience_id, created_by, source_idea_id, start_time, end_time');
      const intact =
        row?.is_private === false &&
        row?.experience_id === state.experienceId &&
        row?.created_by === userId &&
        row?.source_idea_id === null &&
        row?.start_time === '14:00:00' &&
        row?.end_time === '15:30:00';
      return intact ? 'allow' : { verdict: 'deny', detail: `row moved: ${JSON.stringify(row)}` };
    },
  },

  // ---- cleanup -----------------------------------------------------------
  {
    name: 'itinerary-edit-cleanup-experience',
    expect: 'allow',
    run: ({ authed, state }) => {
      if (!state.experienceId) return 'skip';
      // Cascades the item, its attendee rows and its system chat message. No
      // storage objects were created, so the app's media sweep is not needed.
      return authed.from('experiences').delete().eq('id', state.experienceId).select('id');
    },
  },
  {
    name: 'itinerary-edit-cleanup-left-nothing-behind',
    expect: 'empty',
    run: ({ authed, state }) => {
      if (!state.itemId) return 'skip';
      return authed.from('chat_messages').select('id').eq('itinerary_item_id', state.itemId);
    },
  },
];
