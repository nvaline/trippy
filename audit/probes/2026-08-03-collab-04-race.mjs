// Collab lane, run 4: the race harness for client B (node).
//
// Both clients schedule their action against the same wall clock (same machine,
// zero skew): COLLAB_AT is an epoch-ms instant, and this suite busy-waits until
// it before firing. Client A schedules the mirror call in the browser via
// window.__A.at(ts, ...). COLLAB_N fires N copies concurrently from B alone,
// which models one user double-clicking or having two tabs open.

const KYOTO = '397d5676-36c9-407d-9ac4-b4ad472155eb';
const A = '6f232ea7-99c4-4377-acba-4706505b3f59';
const act = process.env.COLLAB_ACT ?? 'noop';
const tag = process.env.COLLAB_TAG ?? 'x';
const n = Number(process.env.COLLAB_N ?? '1');
const at = process.env.COLLAB_AT ? Number(process.env.COLLAB_AT) : null;

async function waitUntil(ts) {
  if (!ts) return;
  while (Date.now() < ts - 25) await new Promise((r) => setTimeout(r, 5));
  while (Date.now() < ts) {} // spin the last 25ms for precision
}

export default [
  {
    name: `B-race-${act}`,
    expect: 'allow',
    async run({ authed, userId }) {
      const action = {
        markPaid: () => authed.rpc('mark_split_paid', { p_split_id: process.env.COLLAB_SPLIT }),
        deleteExpense: () => authed.from('expenses').delete().eq('id', process.env.COLLAB_EXPENSE).select('id'),
        createExpense: () =>
          authed.rpc('create_expense', {
            p_experience_id: KYOTO,
            p_description: `[collab] B race ${tag}`,
            p_amount: 10.0,
            p_expense_date: '2026-08-03',
            p_split_method: 'even',
            p_shares: [
              { user_id: A, share_amount: 5.0 },
              { user_id: userId, share_amount: 5.0 },
            ],
          }),
        chat: () =>
          authed.from('chat_messages').insert({ experience_id: KYOTO, author_id: userId, body: `[collab] B race ${tag}` + (globalThis.__i ?? '') }).select('id, created_at, body').single(),
        join: () =>
          authed
            .from('itinerary_item_attendees')
            .insert({ itinerary_item_id: process.env.COLLAB_ITEM, user_id: userId, status: 'accepted', invited_by: userId })
            .select('id')
            .single(),
        leave: () => authed.from('itinerary_item_attendees').delete().eq('id', process.env.COLLAB_ATTENDEE).select('id'),
        vote: () => authed.from('idea_votes').insert({ idea_id: process.env.COLLAB_IDEA, user_id: userId }).select('idea_id'),
        joinToken: () => authed.rpc('join_experience_by_token', { p_token: process.env.COLLAB_TOKEN }),
        createItem: () =>
          authed
            .from('itinerary_items')
            .insert({
              experience_id: KYOTO,
              created_by: userId,
              title: `[collab] B overlap ${tag}`,
              item_date: '2026-08-05',
              start_time: '10:00:00',
              end_time: '12:00:00',
              is_private: false,
            })
            .select('id, title')
            .single(),
        comment: () =>
          authed
            .from('comments')
            .insert({ experience_id: KYOTO, media_id: process.env.COLLAB_MEDIA, author_id: userId, body: `[collab] B comment ${tag}` })
            .select('id')
            .single(),
      }[act];

      if (!action) {
        console.log(`  unknown act ${act}`);
        return 'skip';
      }

      await waitUntil(at);
      const fired = Date.now();
      const results = await Promise.all(
        Array.from({ length: n }, async (_, i) => {
          const t0 = Date.now();
          globalThis.__i = "-" + i;
          const r = await action();
          return { i, offsetMs: t0 - fired, ms: Date.now() - t0, error: r.error?.message ?? null, code: r.error?.code ?? null, data: r.data };
        }),
      );
      console.log(`\n  B fired ${n}x ${act} at ${new Date(fired).toISOString()} (target ${at ? new Date(at).toISOString() : 'now'})`);
      for (const r of results) console.log(`    [${r.i}] +${r.offsetMs}ms took ${r.ms}ms err=${r.error ?? 'none'} data=${JSON.stringify(r.data)}`);
      return 'allow';
    },
  },
];
