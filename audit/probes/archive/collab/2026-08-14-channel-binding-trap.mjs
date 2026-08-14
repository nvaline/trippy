// Why one channel with many postgres_changes bindings went silent — 2026-08-14.
//
// The first inventory attempt put 13 bindings on one channel, got SUBSCRIBED,
// and received nothing at all — including chat_messages, which works. This
// isolates the cause, because the answer decides whether it is a harness
// curiosity or a trap the app can fall into: ExperienceChatStore already puts
// TWO bindings on one channel, and any future store that adds a third to the
// same topic inherits whatever rule this finds.
//
// Dev only, one-shot. Run:
//   node audit/probes/archive/collab/2026-08-14-channel-binding-trap.mjs

import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const DEV_URL = 'https://iyajwrexifaeqqnkepvy.supabase.co';
const KEY = 'sb_publishable_rEN6iJin-cezdCfn705_8A_Z5iXShzT';

const env = {};
for (const line of readFileSync('.env.audit', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z_0-9]+)\s*=\s*(.*?)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
}
const mk = async (n) => {
  const c = createClient(DEV_URL, KEY, { auth: { persistSession: false } });
  const { data } = await c.auth.signInWithPassword({ email: env[`DEV_USER_${n}_EMAIL`], password: env[`DEV_USER_${n}_PASSWORD`] });
  return { c, id: data.user.id };
};
const A = await mk(1);
const B = await mk(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = console.log;

const TODAY = new Date().toISOString().slice(0, 10);
const { data: exp } = await A.c
  .from('experiences')
  .insert({ name: '[collab] binding trap 2026-08-14', start_date: TODAY, end_date: TODAY, created_by: A.id })
  .select('id')
  .single();
const E = exp.id;
const { data: inv } = await A.c.from('experience_invites').insert({ experience_id: E, created_by: A.id }).select('token').single();
await B.c.rpc('join_experience_by_token', { p_token: inv.token });

async function trial(name, extraTables) {
  const hits = [];
  const ch = A.c.channel(`trap-${name}-${Date.now()}`).on(
    'postgres_changes',
    { event: 'INSERT', schema: 'public', table: 'chat_messages', filter: `experience_id=eq.${E}` },
    () => hits.push('chat'),
  );
  for (const t of extraTables) {
    ch.on('postgres_changes', { event: '*', schema: 'public', table: t }, () => hits.push(t));
  }
  let st = 'none';
  await new Promise((r) => {
    ch.subscribe((s) => {
      st = s;
      if (s !== 'JOINING') r();
    });
    setTimeout(r, 12000);
  });
  await B.c.from('chat_messages').insert({ experience_id: E, author_id: B.id, body: `trap ${name}` });
  await sleep(4000);
  say(`  ${name.padEnd(46)} status=${st.padEnd(12)} chat events=${hits.filter((h) => h === 'chat').length}`);
  await A.c.removeChannel(ch);
}

say('\nDoes an extra binding on the same channel silence chat?');
await trial('chat alone (the app today)', []);
await trial('chat + 1 unpublished table (itinerary_items)', ['itinerary_items']);
await trial('chat + 3 unpublished tables', ['itinerary_items', 'expenses', 'ideas']);
await trial('chat + 12 unpublished tables', [
  'itinerary_items', 'itinerary_item_attendees', 'expenses', 'expense_splits', 'ideas', 'idea_votes',
  'comments', 'media', 'experience_members', 'experiences', 'notifications', 'shopping_items',
]);

await A.c.from('experiences').delete().eq('id', E);
const { data: left } = await A.c.from('experiences').select('id').eq('id', E);
say(`\nteardown: rows remaining = ${left.length}`);
await A.c.auth.signOut();
await B.c.auth.signOut();
