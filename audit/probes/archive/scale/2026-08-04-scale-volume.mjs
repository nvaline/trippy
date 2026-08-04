// Scale-lane volume measurement — round 12, first run of trippy-scale-auditor.
//
// One-shot evidence for audit/reports/scale/2026-08-04-scale.md. Generates
// realistic volume in DEV scratch experiences owned by the probe user, measures
// the client's exact query shapes against it, and deletes everything it made
// (the scratch experiences cascade their chat/media/expense rows — chat has no
// delete policy, which is why the volume lives in scratch experiences and
// never in the seed one).
//
// Run: node scripts/audit-probe.mjs --file audit/probes/archive/scale/2026-08-04-scale-volume.mjs
//
// Every probe here "passes" by executing; the measurements land in the detail
// column and are quoted in the report. Expectations are 'allow'/'empty' only to
// satisfy the harness — the numbers are the product.

const now = () => performance.now();
const ms = (t) => `${Math.round(t)}ms`;
const kb = (n) => `${(n / 1024).toFixed(1)}KB`;

async function timed(fn) {
  const t0 = now();
  const result = await fn();
  return { ...result, elapsed: now() - t0 };
}

async function median3(fn) {
  const runs = [];
  let last;
  for (let i = 0; i < 3; i++) {
    last = await timed(fn);
    if (last.error) return { ...last, times: [last.elapsed] };
    runs.push(last.elapsed);
  }
  runs.sort((a, b) => a - b);
  return { ...last, times: runs, median: runs[1] };
}

// 1x1 transparent PNG, 68 bytes.
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

const CHAT_TOTAL = 5000;
const CHAT_BATCH = 500;
const MEDIA_ROWS = 500;
const REAL_FILES = 5;
const EXPENSES = 100;
const DASH_EXPERIENCES = 200;

const bodies = (n, offset) =>
  Array.from({ length: n }, (_, i) => {
    const k = offset + i;
    const filler = 'the plan for tomorrow is breakfast at eight then the temple then lunch '.slice(0, 20 + (k % 100));
    return `[scale] msg ${k}: ${filler}`;
  });

export default [
  {
    name: 'rtt-baseline-1-row-select',
    expect: 'allow',
    async run({ authed, state }) {
      const r = await median3(() => authed.from('experiences').select('id').limit(1));
      if (r.error) return { verdict: 'skip', detail: `baseline select failed: ${r.error.message}` };
      state.rttMedian = r.median;
      return { verdict: 'allow', detail: `median RTT ${ms(r.median)} (${r.times.map((t) => Math.round(t)).join('/')})` };
    },
  },

  {
    name: 'create-scratch-experiences',
    expect: 'allow',
    async run({ authed, userId, state }) {
      const { count } = await authed.from('experiences').select('id', { count: 'exact', head: true });
      state.preCount = count;
      const { data, error } = await authed
        .from('experiences')
        .insert([
          { name: '[scale] chat volume', start_date: '2026-09-01', end_date: '2026-09-14', created_by: userId },
          { name: '[scale] media volume', start_date: '2026-09-01', end_date: '2026-09-14', created_by: userId },
        ])
        .select('id, name');
      if (error) return { verdict: 'deny', detail: error.message };
      state.chatExp = data.find((r) => r.name === '[scale] chat volume').id;
      state.mediaExp = data.find((r) => r.name === '[scale] media volume').id;
      return { verdict: 'allow', detail: `pre-existing experiences visible: ${count}` };
    },
  },

  {
    name: 'chat-insert-1000-rows-bulk',
    expect: 'allow',
    async run({ authed, userId, state }) {
      const times = [];
      for (let b = 0; b < 2; b++) {
        const rows = bodies(CHAT_BATCH, b * CHAT_BATCH).map((body) => ({
          experience_id: state.chatExp,
          author_id: userId,
          body,
        }));
        const r = await timed(() => authed.from('chat_messages').insert(rows));
        if (r.error) return { verdict: 'deny', detail: r.error.message };
        times.push(r.elapsed);
      }
      return { verdict: 'allow', detail: `2 batches of ${CHAT_BATCH}: ${times.map((t) => ms(t)).join(', ')}` };
    },
  },

  {
    name: 'chat-backfill-at-1000-rows-client-shape',
    expect: 'allow',
    async run({ authed, state }) {
      // The exact query experience-chat.store.ts:62-66 issues: no limit.
      const r = await median3(() =>
        authed
          .from('chat_messages')
          .select('id, body, author_id, created_at, itinerary_item_id, itinerary_item_deleted_by, itinerary_item_deleted_at')
          .eq('experience_id', state.chatExp)
          .order('created_at', { ascending: true }),
      );
      if (r.error) return { verdict: 'deny', detail: r.error.message };
      const bytes = JSON.stringify(r.data).length;
      state.at1000 = { rows: r.data.length, median: r.median, bytes };
      return { verdict: 'allow', detail: `rows=${r.data.length} median=${ms(r.median)} payload=${kb(bytes)}` };
    },
  },

  {
    name: 'chat-insert-to-5000-rows',
    expect: 'allow',
    async run({ authed, userId, state }) {
      const t0 = now();
      for (let b = 2; b < CHAT_TOTAL / CHAT_BATCH; b++) {
        const rows = bodies(CHAT_BATCH, b * CHAT_BATCH).map((body) => ({
          experience_id: state.chatExp,
          author_id: userId,
          body,
        }));
        const { error } = await authed.from('chat_messages').insert(rows);
        if (error) return { verdict: 'deny', detail: `batch ${b}: ${error.message}` };
      }
      const { count } = await authed
        .from('chat_messages')
        .select('id', { count: 'exact', head: true })
        .eq('experience_id', state.chatExp);
      state.chatCount = count;
      return { verdict: 'allow', detail: `table now holds ${count} rows for this experience (${ms(now() - t0)} total insert time)` };
    },
  },

  {
    name: 'chat-backfill-at-5000-rows-client-shape',
    expect: 'allow',
    async run({ authed, state }) {
      const r = await median3(() =>
        authed
          .from('chat_messages')
          .select('id, body, author_id, created_at, itinerary_item_id, itinerary_item_deleted_by, itinerary_item_deleted_at')
          .eq('experience_id', state.chatExp)
          .order('created_at', { ascending: true }),
      );
      if (r.error) return { verdict: 'deny', detail: r.error.message };
      const bytes = JSON.stringify(r.data).length;
      const first = r.data[0]?.body?.slice(0, 16);
      const last = r.data[r.data.length - 1]?.body?.slice(0, 16);
      state.at5000 = { rows: r.data.length, median: r.median, bytes };
      return {
        verdict: 'allow',
        detail: `rows=${r.data.length} of ${state.chatCount} median=${ms(r.median)} payload=${kb(bytes)} first="${first}" last="${last}"`,
      };
    },
  },

  {
    name: 'chat-paged-50-newest-for-comparison',
    expect: 'allow',
    async run({ authed, state }) {
      const r = await median3(() =>
        authed
          .from('chat_messages')
          .select('id, body, author_id, created_at, itinerary_item_id, itinerary_item_deleted_by, itinerary_item_deleted_at')
          .eq('experience_id', state.chatExp)
          .order('created_at', { ascending: false })
          .limit(50),
      );
      if (r.error) return { verdict: 'deny', detail: r.error.message };
      const bytes = JSON.stringify(r.data).length;
      return { verdict: 'allow', detail: `rows=${r.data.length} median=${ms(r.median)} payload=${kb(bytes)}` };
    },
  },

  {
    name: 'chat-realtime-delivery-latency-at-5000-rows',
    expect: 'allow',
    async run({ authed, userId, state }) {
      const channel = authed.channel(`scale:${state.chatExp}`);
      const received = new Map();
      channel.on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'chat_messages', filter: `experience_id=eq.${state.chatExp}` },
        (payload) => {
          const m = payload.new.body.match(/\[scale-rt\] (\d+)/);
          if (m) received.set(Number(m[1]), now());
        },
      );
      const subscribed = await new Promise((resolveP) => {
        const timer = setTimeout(() => resolveP(false), 10000);
        channel.subscribe((status) => {
          if (status === 'SUBSCRIBED') {
            clearTimeout(timer);
            resolveP(true);
          }
        });
      });
      if (!subscribed) {
        await authed.removeChannel(channel);
        return { verdict: 'skip', detail: 'channel never reached SUBSCRIBED in 10s (node websocket)' };
      }
      const latencies = [];
      for (let i = 0; i < 3; i++) {
        const t0 = now();
        const { error } = await authed
          .from('chat_messages')
          .insert({ experience_id: state.chatExp, author_id: userId, body: `[scale-rt] ${i}` });
        if (error) {
          await authed.removeChannel(channel);
          return { verdict: 'deny', detail: error.message };
        }
        const deadline = now() + 10000;
        while (!received.has(i) && now() < deadline) {
          await new Promise((r) => setTimeout(r, 10));
        }
        latencies.push(received.has(i) ? received.get(i) - t0 : NaN);
      }
      await authed.removeChannel(channel);
      const ok = latencies.filter((l) => !Number.isNaN(l));
      return {
        verdict: ok.length > 0 ? 'allow' : 'skip',
        detail: `insert→delivery: ${latencies.map((l) => (Number.isNaN(l) ? 'lost' : ms(l))).join(', ')} (includes insert RTT)`,
      };
    },
  },

  {
    name: 'media-upload-5-real-files-and-500-rows',
    expect: 'allow',
    async run({ authed, userId, state }) {
      state.mediaPaths = [];
      for (let i = 0; i < REAL_FILES; i++) {
        const path = `${state.mediaExp}/scale-${i}.png`;
        const { error } = await authed.storage.from('media').upload(path, TINY_PNG, { contentType: 'image/png' });
        if (error) return { verdict: 'deny', detail: `upload ${i}: ${error.message}` };
        state.mediaPaths.push(path);
      }
      const rows = Array.from({ length: MEDIA_ROWS }, (_, i) => ({
        experience_id: state.mediaExp,
        uploaded_by: userId,
        storage_path: state.mediaPaths[i % REAL_FILES],
        media_type: 'photo',
        caption: i % 7 === 0 ? `[scale] caption ${i}` : null,
      }));
      const r = await timed(() => authed.from('media').insert(rows));
      if (r.error) return { verdict: 'deny', detail: r.error.message };
      return { verdict: 'allow', detail: `${REAL_FILES} real files + ${MEDIA_ROWS} media rows (bulk insert ${ms(r.elapsed)})` };
    },
  },

  {
    name: 'timeline-select-at-500-photos-client-shape',
    expect: 'allow',
    async run({ authed, state }) {
      // The exact query timeline-photo.store.ts:78-83 issues: no limit.
      const r = await median3(() =>
        authed
          .from('media')
          .select('id, storage_path, caption, uploaded_by')
          .eq('experience_id', state.mediaExp)
          .eq('media_type', 'photo')
          .order('created_at', { ascending: false }),
      );
      if (r.error) return { verdict: 'deny', detail: r.error.message };
      const bytes = JSON.stringify(r.data).length;
      state.timelineRows = r.data.map((row) => row.storage_path);
      return { verdict: 'allow', detail: `rows=${r.data.length} of ${MEDIA_ROWS} median=${ms(r.median)} payload=${kb(bytes)}` };
    },
  },

  {
    name: 'sign-500-urls-client-shape',
    expect: 'allow',
    async run({ authed, state }) {
      const paths = state.timelineRows ?? [];
      if (paths.length === 0) return { verdict: 'skip', detail: 'no timeline rows' };
      const r = await median3(() => authed.storage.from('media').createSignedUrls(paths, 60 * 60 * 12));
      if (r.error) return { verdict: 'deny', detail: r.error.message };
      const signedOk = r.data.filter((u) => u.signedUrl).length;
      const bytes = JSON.stringify(r.data).length;
      return { verdict: 'allow', detail: `signed ${signedOk}/${paths.length} median=${ms(r.median)} response=${kb(bytes)}` };
    },
  },

  {
    name: 'resigning-same-path-yields-different-url',
    expect: 'allow',
    async run({ authed, state }) {
      const path = state.mediaPaths?.[0];
      if (!path) return { verdict: 'skip', detail: 'no uploaded file' };
      const a = await authed.storage.from('media').createSignedUrl(path, 60 * 60 * 12);
      await new Promise((r) => setTimeout(r, 1100));
      const b = await authed.storage.from('media').createSignedUrl(path, 60 * 60 * 12);
      if (a.error || b.error) return { verdict: 'skip', detail: (a.error ?? b.error).message };
      const differs = a.data.signedUrl !== b.data.signedUrl;
      return {
        verdict: differs ? 'allow' : 'deny',
        detail: differs
          ? 'two signings of one object differ — every re-sign changes the <img> src and busts the browser cache'
          : 'URLs identical (cacheable)',
      };
    },
  },

  {
    name: 'create-100-expenses-via-rpc',
    expect: 'allow',
    async run({ authed, userId, state }) {
      const t0 = now();
      for (let i = 0; i < EXPENSES; i++) {
        const amount = (10 + (i % 90)).toFixed(2);
        const { error } = await authed.rpc('create_expense', {
          p_experience_id: state.mediaExp,
          p_description: `[scale] expense ${i}`,
          p_amount: Number(amount),
          p_expense_date: '2026-09-05',
          p_split_method: 'even',
          p_shares: [{ user_id: userId, share_amount: Number(amount) }],
        });
        if (error) return { verdict: 'deny', detail: `expense ${i}: ${error.message}` };
      }
      return { verdict: 'allow', detail: `${EXPENSES} sequential RPC calls in ${ms(now() - t0)}` };
    },
  },

  {
    name: 'expenses-select-at-100-client-shape',
    expect: 'allow',
    async run({ authed, state }) {
      // The exact query expenses.store.ts:138-142 issues (1 split each here;
      // multiply splits by member count for a real group).
      const r = await median3(() =>
        authed
          .from('expenses')
          .select('id, description, amount, expense_date, paid_by, split_method, expense_splits ( id, user_id, share_amount, is_paid )')
          .eq('experience_id', state.mediaExp)
          .order('expense_date', { ascending: false }),
      );
      if (r.error) return { verdict: 'deny', detail: r.error.message };
      const bytes = JSON.stringify(r.data).length;
      return { verdict: 'allow', detail: `rows=${r.data.length} median=${ms(r.median)} payload=${kb(bytes)} (1 split/expense)` };
    },
  },

  {
    name: 'create-200-dashboard-experiences-bulk',
    expect: 'allow',
    async run({ authed, userId, state }) {
      const rows = Array.from({ length: DASH_EXPERIENCES }, (_, i) => ({
        name: `[scale] dash ${String(i).padStart(3, '0')}`,
        location: i % 3 === 0 ? 'Kyoto, Japan' : null,
        start_date: '2026-10-01',
        end_date: '2026-10-05',
        created_by: userId,
      }));
      const r = await timed(() => authed.from('experiences').insert(rows));
      if (r.error) return { verdict: 'deny', detail: r.error.message };
      return { verdict: 'allow', detail: `bulk insert of ${DASH_EXPERIENCES} (owner-membership trigger each) in ${ms(r.elapsed)}` };
    },
  },

  {
    name: 'dashboard-select-at-200-experiences-client-shape',
    expect: 'allow',
    async run({ authed }) {
      // The exact query experience.service.ts:160-164 issues (EXPERIENCE_SELECT).
      const r = await median3(() =>
        authed
          .from('experiences')
          .select(
            `id, name, location, latitude, longitude, start_date, end_date, cover_photo_url, created_by,
             experience_members ( user_id, role, profiles ( id, display_name, avatar_url ) ),
             media ( count )`,
          )
          .eq('media.media_type', 'photo')
          .order('start_date', { ascending: true }),
      );
      if (r.error) return { verdict: 'deny', detail: r.error.message };
      const bytes = JSON.stringify(r.data).length;
      return { verdict: 'allow', detail: `rows=${r.data.length} median=${ms(r.median)} payload=${kb(bytes)} (1 member each; seed has 3)` };
    },
  },

  {
    name: 'search-users-rpc-timing',
    expect: 'allow',
    async run({ authed }) {
      const r = await median3(() => authed.rpc('search_users', { p_query: 'scale-no-such-user@trippy.local' }));
      if (r.error) return { verdict: 'skip', detail: r.error.message };
      return { verdict: 'allow', detail: `median=${ms(r.median)} at current auth.users volume (single-digit rows)` };
    },
  },

  {
    name: 'cleanup-storage-files',
    expect: 'allow',
    async run({ authed, state }) {
      if (!state.mediaPaths?.length) return { verdict: 'skip', detail: 'nothing uploaded' };
      const { data, error } = await authed.storage.from('media').remove(state.mediaPaths);
      if (error) return { verdict: 'deny', detail: error.message };
      return { verdict: 'allow', detail: `removed ${data.length}/${state.mediaPaths.length} files` };
    },
  },

  {
    name: 'cleanup-delete-all-scratch-experiences',
    expect: 'allow',
    async run({ authed, state }) {
      const { data: scratch, error: listError } = await authed
        .from('experiences')
        .select('id')
        .like('name', '[scale]%');
      if (listError) return { verdict: 'deny', detail: listError.message };
      const ids = scratch.map((r) => r.id);
      const { error } = await authed.from('experiences').delete().in('id', ids);
      if (error) return { verdict: 'deny', detail: error.message };
      return { verdict: 'allow', detail: `deleted ${ids.length} scratch experiences (cascades chat/media/expense rows)` };
    },
  },

  {
    name: 'cleanup-verified-nothing-remains',
    expect: 'empty',
    async run({ authed, state }) {
      const { data, error } = await authed.from('experiences').select('id, name').like('name', '[scale]%');
      if (error) return { verdict: 'deny', detail: error.message };
      const { count } = await authed.from('experiences').select('id', { count: 'exact', head: true });
      const { data: leftovers } = await authed.storage.from('media').list(state.mediaExp ?? '');
      const files = leftovers?.length ?? 0;
      if (data.length > 0 || files > 0) {
        return { verdict: 'allow', detail: `LEFTOVERS: ${data.length} experiences, ${files} storage files` };
      }
      return {
        verdict: 'empty',
        detail: `experience count back to ${count} (pre-run ${state.preCount}); scratch storage folder empty`,
      };
    },
  },
];
