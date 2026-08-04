// Collab lane, run 3: B makes one write per feature so client A's propagation
// can be observed. COLLAB_ACT selects the write.

const KYOTO = '397d5676-36c9-407d-9ac4-b4ad472155eb';
const A = '6f232ea7-99c4-4377-acba-4706505b3f59';
const SEED_IDEA = '2d86693d-a0ce-48eb-90f2-a4ccfa78019e';
const act = process.env.COLLAB_ACT ?? 'all';
const tag = process.env.COLLAB_TAG ?? 'x';

const log = (...a) => console.log('   ', ...a);

export default [
  {
    name: `B-writes-${act}`,
    expect: 'allow',
    async run({ authed, userId }) {
      const out = {};

      if (act === 'all' || act === 'expense') {
        const t0 = Date.now();
        const r = await authed.rpc('create_expense', {
          p_experience_id: KYOTO,
          p_description: `[collab] B expense ${tag}`,
          p_amount: 40.0,
          p_expense_date: '2026-08-03',
          p_split_method: 'even',
          p_shares: [
            { user_id: A, share_amount: 20.0 },
            { user_id: userId, share_amount: 20.0 },
          ],
        });
        log(`create_expense -> ${r.data} err=${r.error?.message} (+${Date.now() - t0}ms) at ${new Date(t0).toISOString()}`);
        out.expenseId = r.data;
        const splits = await authed.from('expense_splits').select('id, user_id, share_amount, is_paid').eq('expense_id', r.data);
        log(`splits: ${JSON.stringify(splits.data)}`);
      }

      if (act === 'all' || act === 'idea') {
        const t0 = Date.now();
        const r = await authed
          .from('ideas')
          .insert({ experience_id: KYOTO, suggested_by: userId, body: `[collab] B idea ${tag}` })
          .select('id')
          .single();
        log(`idea insert -> ${JSON.stringify(r.data)} err=${r.error?.message} at ${new Date(t0).toISOString()}`);
        out.ideaId = r.data?.id;

        const v = await authed.from('idea_votes').insert({ idea_id: SEED_IDEA, user_id: userId }).select('idea_id, user_id');
        log(`vote on seed idea -> ${JSON.stringify(v.data)} err=${v.error?.message}`);
      }

      if (act === 'all' || act === 'photo') {
        // 1x1 transparent PNG
        const png = Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
          'base64',
        );
        const path = `${KYOTO}/collab-${tag}.png`;
        const up = await authed.storage.from('media').upload(path, png, { contentType: 'image/png', upsert: true });
        log(`storage upload -> ${JSON.stringify(up.data)} err=${up.error?.message}`);
        const m = await authed
          .from('media')
          .insert({ experience_id: KYOTO, uploaded_by: userId, storage_path: path, media_type: 'photo', caption: `[collab] B photo ${tag}` })
          .select('id, storage_path')
          .single();
        log(`media insert -> ${JSON.stringify(m.data)} err=${m.error?.message}`);
        out.mediaId = m.data?.id;
        out.storagePath = path;
      }

      console.log(`\n  OUT ${JSON.stringify(out)}`);
      return 'allow';
    },
  },
];
