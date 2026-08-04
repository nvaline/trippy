// Inserts one chat message as client B, for verifying F-111's reconnect
// backfill: run this while client A's socket is deliberately disconnected, then
// reconnect A and assert the message appears without a page load.
//
// Leaves the message behind — chat_messages has no delete policy.
export default [
  {
    name: 'gap-insert',
    expect: 'allow',
    run: async ({ authed, userId, experienceId }) => {
      if (!experienceId) return 'skip';
      const body = `[collab] F-111 verify gapmsg ${new Date().toISOString()}`;
      const { error } = await authed
        .from('chat_messages')
        .insert({ experience_id: experienceId, author_id: userId, body });
      return error ? { verdict: 'deny', detail: error.message } : { verdict: 'allow', detail: body };
    },
  },
];
