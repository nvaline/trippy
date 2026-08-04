// Collab lane: read-only money/state dump, used to compare against what each
// client's UI is showing at the same instant.

const KYOTO = '397d5676-36c9-407d-9ac4-b4ad472155eb';
const A = '6f232ea7-99c4-4377-acba-4706505b3f59';

export default [
  {
    name: 'state-dump',
    expect: 'allow',
    async run({ authed }) {
      const e = await authed
        .from('expenses')
        .select('id, description, amount, paid_by, expense_splits ( id, user_id, share_amount, is_paid, paid_at )')
        .eq('experience_id', KYOTO);
      console.log(`\n  expenses (${e.data?.length ?? 0}) err=${e.error?.message ?? 'none'}`);
      const net = new Map();
      for (const x of e.data ?? []) {
        console.log(`    ${x.id} "${x.description}" $${x.amount} paid_by=${x.paid_by === A ? 'A' : 'B'}`);
        for (const s of x.expense_splits) {
          console.log(`       split ${s.id} user=${s.user_id === A ? 'A' : 'B'} $${s.share_amount} paid=${s.is_paid} at=${s.paid_at}`);
          if (!s.is_paid && s.user_id !== x.paid_by) {
            net.set(x.paid_by, (net.get(x.paid_by) ?? 0) + Number(s.share_amount));
            net.set(s.user_id, (net.get(s.user_id) ?? 0) - Number(s.share_amount));
          }
        }
      }
      for (const [uid, cents] of net) console.log(`  NET ${uid === A ? 'A' : 'B'}: ${cents > 0 ? '+' : ''}${cents.toFixed(2)}`);

      for (const [t, sel, f] of [
        ['itinerary_items', 'id, title, item_date, start_time, end_time, created_by, itinerary_item_attendees ( id, user_id, status )', 'experience_id'],
        ['ideas', 'id, body, suggested_by, idea_votes ( user_id )', 'experience_id'],
        ['media', 'id, storage_path, caption', 'experience_id'],
        ['comments', 'id, body, media_id, author_id, deleted_at, edited_at', 'experience_id'],
        ['experience_members', 'user_id, role', 'experience_id'],
        ['experience_invites', 'id, token, expires_at', 'experience_id'],
      ]) {
        const r = await authed.from(t).select(sel).eq(f, KYOTO);
        console.log(`  ${t}: ${r.error ? 'ERR ' + r.error.message : r.data.length + ' rows'}`);
        for (const row of r.data ?? []) console.log(`      ${JSON.stringify(row)}`);
      }
      const chat = await authed.from('chat_messages').select('id, body, author_id, created_at').eq('experience_id', KYOTO).like('body', '%[collab]%');
      console.log(`  [collab] chat messages: ${chat.data?.length}`);
      for (const row of chat.data ?? []) console.log(`      ${row.created_at} ${row.author_id === A ? 'A' : 'B'} ${row.body}`);
      return 'allow';
    },
  },
];
