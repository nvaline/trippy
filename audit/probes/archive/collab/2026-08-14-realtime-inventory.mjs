// Realtime propagation inventory, one channel per table — 2026-08-14.
//
// WHY THIS EXISTS SEPARATELY: the first attempt put thirteen postgres_changes
// bindings on ONE channel. It reported SUBSCRIBED and then delivered zero
// events — including for chat_messages, which demonstrably works. That reads
// exactly like "chat realtime is broken" and is not; it is the harness. So this
// version gives every table its own channel and its own subscribe status, and
// keeps chat as the control: if the control is silent the run is void.
//
// Dev only. Creates a throwaway experience and deletes it. One-shot evidence.
// Run: node audit/probes/archive/collab/2026-08-14-realtime-inventory.mjs

import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const DEV_PROJECT_REF = 'iyajwrexifaeqqnkepvy';
const DEV_URL = `https://${DEV_PROJECT_REF}.supabase.co`;
const DEV_PUBLISHABLE_KEY = 'sb_publishable_rEN6iJin-cezdCfn705_8A_Z5iXShzT';

const env = {};
for (const line of readFileSync('.env.audit', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z_0-9]+)\s*=\s*(.*?)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
}

async function signIn(n) {
  const client = createClient(DEV_URL, DEV_PUBLISHABLE_KEY, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signInWithPassword({
    email: env[`DEV_USER_${n}_EMAIL`],
    password: env[`DEV_USER_${n}_PASSWORD`],
  });
  if (error) {
    console.error(error.message);
    process.exit(1);
  }
  return { client, id: data.user.id, email: env[`DEV_USER_${n}_EMAIL`], password: env[`DEV_USER_${n}_PASSWORD`] };
}

const A = await signIn(1);
const B = await signIn(2);
const say = (...p) => console.log(...p);
const err = (e) => (e ? `${e.code ?? '-'}: ${e.message}` : 'ok');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const TODAY = new Date().toISOString().slice(0, 10);
const { data: exp } = await A.client
  .from('experiences')
  .insert({ name: '[collab] rt inventory 2026-08-14', start_date: TODAY, end_date: TODAY, created_by: A.id })
  .select('id')
  .single();
const E = exp.id;
const { data: invite } = await A.client
  .from('experience_invites')
  .insert({ experience_id: E, created_by: A.id })
  .select('token')
  .single();
await B.client.rpc('join_experience_by_token', { p_token: invite.token });
say(`\nlab experience ${E}`);

const TABLES = [
  ['chat_messages', `experience_id=eq.${E}`],
  ['itinerary_items', `experience_id=eq.${E}`],
  ['itinerary_item_attendees', null],
  ['expenses', `experience_id=eq.${E}`],
  ['expense_splits', null],
  ['ideas', `experience_id=eq.${E}`],
  ['idea_votes', null],
  ['comments', `experience_id=eq.${E}`],
  ['media', `experience_id=eq.${E}`],
  ['experience_members', `experience_id=eq.${E}`],
  ['experiences', `id=eq.${E}`],
  ['notifications', `recipient_id=eq.${A.id}`],
  ['shopping_lists', null],
  ['shopping_items', null],
];

const log = new Map(TABLES.map(([t]) => [t, []]));
const status = new Map();
const channels = [];

for (const [table, filter] of TABLES) {
  const ch = A.client
    .channel(`inv-${table}-${E}`)
    .on('postgres_changes', { event: '*', schema: 'public', table, ...(filter ? { filter } : {}) }, (payload) =>
      log.get(table).push(payload.eventType),
    );
  channels.push(ch);
  await new Promise((resolve) => {
    ch.subscribe((s, e) => {
      if (s === 'SUBSCRIBED' || s === 'CHANNEL_ERROR' || s === 'TIMED_OUT' || s === 'CLOSED') {
        status.set(table, `${s}${e ? ` (${e.message})` : ''}`);
        resolve();
      }
    });
    setTimeout(() => {
      if (!status.has(table)) status.set(table, 'NO STATUS in 12s');
      resolve();
    }, 12000);
  });
}

say('\nchannel subscribe status per table:');
for (const [t, s] of status) say(`  ${t.padEnd(26)} ${s}`);

// ------------------------------------------------------------------------
// Control first: if chat does not arrive, nothing below means anything.
say('\n--- control: a chat message from B ---');
const { data: ctrl } = await B.client
  .from('chat_messages')
  .insert({ experience_id: E, author_id: B.id, body: 'control message' })
  .select('id')
  .single();
await sleep(4000);
say(`  chat_messages events so far: ${JSON.stringify(log.get('chat_messages'))}`);
if (log.get('chat_messages').length === 0) {
  say('  !! CONTROL FAILED — the harness, not the product. Aborting the inventory.');
  for (const ch of channels) await A.client.removeChannel(ch);
  await A.client.from('experiences').delete().eq('id', E);
  process.exit(1);
}

// ------------------------------------------------------------------------
say('\n--- B performs create / edit / delete on every feature ---');
await B.client.rpc('delete_chat_message', { p_message_id: ctrl.id });

const { data: item } = await B.client
  .from('itinerary_items')
  .insert({ experience_id: E, created_by: B.id, title: 'inv item', item_date: TODAY, start_time: '08:00', end_time: '09:00', is_private: false })
  .select('id')
  .single();
await B.client.from('itinerary_items').update({ title: 'inv item edited' }).eq('id', item.id);

const { data: att } = await A.client
  .from('itinerary_item_attendees')
  .insert({ itinerary_item_id: item.id, user_id: A.id, status: 'accepted', invited_by: A.id })
  .select('id')
  .single();
await A.client.from('itinerary_item_attendees').delete().eq('id', att.id);

const ce = await B.client.rpc('create_expense', {
  p_experience_id: E,
  p_description: 'inv expense',
  p_amount: 8,
  p_expense_date: TODAY,
  p_split_method: 'even',
  p_shares: [
    { user_id: A.id, share_amount: 4 },
    { user_id: B.id, share_amount: 4 },
  ],
});
say(`  create_expense -> ${err(ce.error)}`);
const { data: e1 } = await B.client.from('expenses').select('id, expense_splits(id, user_id)').eq('experience_id', E).single();
await B.client.rpc('mark_split_paid', { p_split_id: e1.expense_splits.find((s) => s.user_id === A.id).id });
await B.client.from('expenses').delete().eq('id', e1.id);

const { data: idea } = await B.client.from('ideas').insert({ experience_id: E, suggested_by: B.id, body: 'inv idea' }).select('id').single();
await B.client.from('idea_votes').insert({ idea_id: idea.id, user_id: B.id });
await B.client.from('idea_votes').delete().eq('idea_id', idea.id).eq('user_id', B.id);
await B.client.from('ideas').delete().eq('id', idea.id);

const { data: media } = await B.client
  .from('media')
  .insert({ experience_id: E, uploaded_by: B.id, storage_path: `${E}/inv.jpg`, media_type: 'photo' })
  .select('id')
  .single();
const { data: com } = await B.client
  .from('comments')
  .insert({ experience_id: E, media_id: media.id, author_id: B.id, body: 'inv comment' })
  .select('id')
  .single();
await B.client.from('comments').update({ body: 'inv comment EDITED' }).eq('id', com.id);
await B.client.rpc('delete_comment', { p_comment_id: com.id });
await B.client.from('media').delete().eq('id', media.id);

const { data: list } = await B.client
  .from('shopping_lists')
  .insert({ experience_id: E, name: 'inv list', created_by: B.id })
  .select('id')
  .single();
if (list) {
  const { data: si } = await B.client.from('shopping_items').insert({ list_id: list.id, name: 'inv item', added_by: B.id }).select('id').single();
  if (si) await B.client.rpc('set_shopping_item_checked', { p_item_id: si.id, p_checked: true });
}

// membership churn: B leaves and rejoins
await B.client.rpc('remove_experience_member', { p_experience_id: E, p_user_id: B.id });
await B.client.rpc('join_experience_by_token', { p_token: invite.token });

await sleep(6000);

say('\n=== propagation inventory (events reaching an OPEN page, no reload) ===');
say('  table                       events delivered');
for (const [t, evts] of log) {
  const counts = evts.reduce((a, e) => ((a[e] = (a[e] ?? 0) + 1), a), {});
  say(`  ${t.padEnd(26)} ${evts.length === 0 ? '(none)' : JSON.stringify(counts)}`);
}

// teardown
for (const ch of channels) await A.client.removeChannel(ch);
const del = await A.client.from('experiences').delete().eq('id', E);
const { data: left } = await A.client.from('experiences').select('id').eq('id', E);
say(`\nteardown: delete -> ${err(del.error)}; rows remaining on re-read = ${left.length}`);
await A.client.auth.signOut();
await B.client.auth.signOut();
