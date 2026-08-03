// Collab lane, run 0: recon. Establishes client B's identity and dumps the
// current state of [seed] Kyoto Autumn 2026 so the race scripts that follow
// have known ground truth. Read-only.

const KYOTO = '397d5676-36c9-407d-9ac4-b4ad472155eb';

export default [
  {
    name: 'recon-identity-and-state',
    expect: 'allow',
    async run({ authed, userId }) {
      console.log(`\n  B userId = ${userId}`);

      const members = await authed
        .from('experience_members')
        .select('user_id, role, profiles ( display_name )')
        .eq('experience_id', KYOTO);
      console.log(`  members (${members.data?.length}):`);
      for (const m of members.data ?? []) {
        console.log(`    ${m.user_id}  ${m.role}  ${m.profiles?.display_name}`);
      }

      for (const [table, sel] of [
        ['expenses', 'id, description, amount, paid_by, expense_date'],
        ['itinerary_items', 'id, title, item_date, start_time, end_time, created_by, is_private'],
        ['ideas', 'id, body, suggested_by'],
        ['media', 'id, storage_path, uploaded_by'],
        ['chat_messages', 'id, body, author_id'],
        ['experience_invites', 'id, token, expires_at, created_by'],
      ]) {
        const r = await authed.from(table).select(sel).eq('experience_id', KYOTO);
        console.log(`  ${table}: ${r.error ? 'ERR ' + r.error.message : r.data.length + ' rows'}`);
        for (const row of (r.data ?? []).slice(0, 12)) {
          console.log(`    ${JSON.stringify(row)}`);
        }
      }

      const comments = await authed.from('comments').select('id, body, media_id, author_id, deleted_at').eq('experience_id', KYOTO);
      console.log(`  comments: ${comments.error ? 'ERR ' + comments.error.message : comments.data.length + ' rows'}`);
      for (const row of comments.data ?? []) console.log(`    ${JSON.stringify(row)}`);

      return 'allow';
    },
  },
];
