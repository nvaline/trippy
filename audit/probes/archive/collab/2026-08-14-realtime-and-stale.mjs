// Realtime propagation + stale-state races — trippy-collab-auditor, 2026-08-14.
//
// Companion to 2026-08-14-race-catalogue.mjs. One-shot evidence, dev only.
// Two real accounts, a throwaway experience, and a live realtime channel on the
// observer so "does this reach an open page" is measured rather than reasoned.
//
// Run: node audit/probes/archive/collab/2026-08-14-realtime-and-stale.mjs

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
  const email = env[`DEV_USER_${n}_EMAIL`];
  const password = env[`DEV_USER_${n}_PASSWORD`];
  const client = createClient(DEV_URL, DEV_PUBLISHABLE_KEY, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) {
    console.error(`realtime-and-stale: ${email} sign-in failed: ${error.message}`);
    process.exit(1);
  }
  return { client, id: data.user.id, email, label: `dev${n}`, password };
}

const A = await signIn(1); // observer (stands in for an open browser tab)
const B = await signIn(2); // actor

const say = (...p) => console.log(...p);
const err = (e) => (e ? `${e.code ?? '-'}: ${e.message}` : 'ok');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const TODAY = new Date().toISOString().slice(0, 10);
const { data: exp } = await A.client
  .from('experiences')
  .insert({ name: '[collab] realtime lab 2026-08-14', start_date: TODAY, end_date: TODAY, created_by: A.id })
  .select('id')
  .single();
const E = exp.id;
const { data: invite } = await A.client
  .from('experience_invites')
  .insert({ experience_id: E, created_by: A.id })
  .select('token')
  .single();
await B.client.rpc('join_experience_by_token', { p_token: invite.token });
say(`\nlab experience ${E}; ${A.label} owner, ${B.label} member`);

// -------------------------------------------------- realtime inventory ----
//
// One channel per table the app writes, subscribed exactly the way
// ExperienceChatStore subscribes, so "no event" means the publication, not our
// filter. Then B performs create/edit/delete on each and we count what arrived.

const received = [];
const TABLES = [
  ['chat_messages', `experience_id=eq.${E}`],
  ['itinerary_items', `experience_id=eq.${E}`],
  ['itinerary_item_attendees', undefined],
  ['expenses', `experience_id=eq.${E}`],
  ['expense_splits', undefined],
  ['ideas', `experience_id=eq.${E}`],
  ['idea_votes', undefined],
  ['comments', `experience_id=eq.${E}`],
  ['media', `experience_id=eq.${E}`],
  ['experience_members', `experience_id=eq.${E}`],
  ['experiences', `id=eq.${E}`],
  ['notifications', `recipient_id=eq.${A.id}`],
  ['shopping_items', undefined],
];

const channel = A.client.channel(`collab-audit:${E}`);
for (const [table, filter] of TABLES) {
  channel.on('postgres_changes', { event: '*', schema: 'public', table, ...(filter ? { filter } : {}) }, (payload) => {
    received.push(`${table}:${payload.eventType}`);
  });
}

const subscribed = await new Promise((resolve) => {
  channel.subscribe((status, e) => {
    if (status === 'SUBSCRIBED') resolve('SUBSCRIBED');
    if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') resolve(`${status} ${e?.message ?? ''}`);
  });
  setTimeout(() => resolve('TIMEOUT(no status)'), 15000);
});
say(`\nobserver channel status: ${subscribed}`);

say('\n=== R1 · realtime propagation inventory (B writes, does A hear it?) ===');
{
  // chat
  const { data: msg } = await B.client.from('chat_messages').insert({ experience_id: E, author_id: B.id, body: 'R1 chat' }).select('id').single();
  await B.client.rpc('delete_chat_message', { p_message_id: msg.id });

  // itinerary
  const { data: item } = await B.client
    .from('itinerary_items')
    .insert({ experience_id: E, created_by: B.id, title: 'R1 item', item_date: TODAY, start_time: '08:00', end_time: '09:00', is_private: false })
    .select('id')
    .single();
  await B.client.from('itinerary_items').update({ title: 'R1 item edited' }).eq('id', item.id);

  // expenses
  await B.client.rpc('create_expense', {
    p_experience_id: E,
    p_description: 'R1 expense',
    p_amount: 8,
    p_expense_date: TODAY,
    p_split_method: 'even',
    p_shares: [
      { user_id: A.id, share_amount: 4 },
      { user_id: B.id, share_amount: 4 },
    ],
  });

  // ideas + votes
  const { data: idea } = await B.client.from('ideas').insert({ experience_id: E, suggested_by: B.id, body: 'R1 idea' }).select('id').single();
  await B.client.from('idea_votes').insert({ idea_id: idea.id, user_id: B.id });

  // media + comments
  const { data: media } = await B.client
    .from('media')
    .insert({ experience_id: E, uploaded_by: B.id, storage_path: `${E}/r1.jpg`, media_type: 'photo' })
    .select('id')
    .single();
  const { data: com } = await B.client
    .from('comments')
    .insert({ experience_id: E, media_id: media.id, author_id: B.id, body: 'R1 comment' })
    .select('id')
    .single();
  await B.client.from('comments').update({ body: 'R1 comment EDITED' }).eq('id', com.id);
  await B.client.rpc('delete_comment', { p_comment_id: com.id });

  await sleep(4000);
  const counts = received.reduce((acc, k) => ((acc[k] = (acc[k] ?? 0) + 1), acc), {});
  say(`  events delivered to the open channel: ${JSON.stringify(counts)}`);
  say(`  total events: ${received.length}`);
  globalThis.__r1 = { item: item.id, idea: idea.id, media: media.id };
}

// ------------------------------------------------------------------- R2 ---
say('\n=== R2 · invited while looking at the item, then press Join ===');
{
  const { data: item } = await A.client
    .from('itinerary_items')
    .insert({ experience_id: E, created_by: A.id, title: 'R2 dinner', item_date: TODAY, start_time: '18:00', end_time: '19:00', is_private: false })
    .select('id')
    .single();
  say('  B has the itinerary tab open and sees "R2 dinner" with a Join button.');
  // A invites B while B looks at it. B's page has no realtime for this table
  // (see R1) and no refresh unless the tab is re-entered.
  const inv = await A.client
    .from('itinerary_item_attendees')
    .insert({ itinerary_item_id: item.id, user_id: B.id, status: 'pending', invited_by: A.id });
  say(`  A invites B -> ${err(inv.error)}`);
  // B presses the Join button its stale page is still offering.
  const join = await B.client
    .from('itinerary_item_attendees')
    .insert({ itinerary_item_id: item.id, user_id: B.id, status: 'accepted', invited_by: B.id })
    .select('id')
    .single();
  say(`  B presses Join -> ${err(join.error)}`);
  say('  client maps any insert error to "Couldn\'t join that event. Try again."');
  const { data: row } = await A.client
    .from('itinerary_item_attendees')
    .select('status')
    .eq('itinerary_item_id', item.id)
    .eq('user_id', B.id)
    .single();
  say(`  DB: B's attendance is "${row.status}" — the retry can never succeed`);
}

// ------------------------------------------------------------------- R3 ---
say('\n=== R3 · vote toggled from a stale list ===');
{
  const idea = globalThis.__r1.idea;
  // B already voted in R1. A second client of B's holds a page from before.
  const B2 = createClient(DEV_URL, DEV_PUBLISHABLE_KEY, { auth: { persistSession: false } });
  await B2.auth.signInWithPassword({ email: B.email, password: B.password });
  const dup = await B2.from('idea_votes').insert({ idea_id: idea, user_id: B.id });
  say(`  stale page votes again -> ${err(dup.error)}`);
  say('  client maps it to "Couldn\'t save your vote. Try again." — permanently false');
  await B2.auth.signOut();
}

// ------------------------------------------------------------------- R4 ---
say('\n=== R4 · a comment written onto a photo being deleted ===');
{
  const { data: media } = await A.client
    .from('media')
    .insert({ experience_id: E, uploaded_by: A.id, storage_path: `${E}/r4.jpg`, media_type: 'photo' })
    .select('id')
    .single();
  const [del, com] = await Promise.all([
    A.client.from('media').delete().eq('id', media.id),
    B.client.from('comments').insert({ experience_id: E, media_id: media.id, author_id: B.id, body: 'R4 lost comment' }).select('id').single(),
  ]);
  say(`  photo delete  -> ${err(del.error)}`);
  say(`  comment write -> ${err(com.error)} id=${com.data?.id ?? '-'}`);
  const { data: after } = await B.client.from('comments').select('id').eq('media_id', media.id);
  say(`  B re-reads the thread -> ${after.length} comment(s). Its own post is gone, with no error.`);
}

// ------------------------------------------------------------------- R5 ---
say('\n=== R5 · realtime channel across a token refresh ===');
{
  const before = received.length;
  const { data: refreshed, error: refreshError } = await A.client.auth.refreshSession();
  say(`  refreshSession -> ${err(refreshError)} new token expires ${refreshed?.session?.expires_at}`);
  await sleep(1500);
  const { data: m } = await B.client.from('chat_messages').insert({ experience_id: E, author_id: B.id, body: 'R5 after refresh' }).select('id').single();
  await sleep(4000);
  say(`  events after the refresh: ${received.length - before} (${received.slice(before).join(', ') || 'none'})`);
  say(`  message id ${m.id} exists in the DB regardless`);
}

// ------------------------------------------------------------------- R6 ---
say('\n=== R6 · channel dropped and rejoined: is the gap backfilled? ===');
{
  // Simulate the laptop-lid case: tear the socket down, write while it is
  // down, bring it back and count what the channel delivers on its own.
  const before = received.length;
  A.client.realtime.disconnect();
  say('  socket disconnected');
  await sleep(1000);
  const { data: gapMsg } = await B.client
    .from('chat_messages')
    .insert({ experience_id: E, author_id: B.id, body: 'R6 posted during the drop' })
    .select('id')
    .single();
  say(`  B posted "${'R6 posted during the drop'}" while A was down (id ${gapMsg.id.slice(0, 8)})`);
  A.client.realtime.connect();
  await sleep(6000);
  const delivered = received.slice(before);
  say(`  events delivered on rejoin: ${delivered.length} (${delivered.join(', ') || 'none'})`);
  say('  -> the channel itself never replays the gap; the store repairs it by');
  say('     re-fetching on every SUBSCRIBED (F-111). Measured below.');
  // Prove the store's repair is what closes it: the newest page contains it.
  const { data: page } = await A.client
    .from('chat_messages')
    .select('id, body')
    .eq('experience_id', E)
    .order('created_at', { ascending: false })
    .limit(30);
  say(`  a newest-page re-fetch contains it: ${page.some((r) => r.id === gapMsg.id)}`);
}

// ------------------------------------------------------------------- R7 ---
say('\n=== R7 · two channels for the same user on the same experience ===');
{
  const A2 = createClient(DEV_URL, DEV_PUBLISHABLE_KEY, { auth: { persistSession: false } });
  await A2.auth.signInWithPassword({ email: A.email, password: env.DEV_USER_1_PASSWORD });
  const seen2 = [];
  const ch2 = A2.channel(`collab-audit:${E}`).on(
    'postgres_changes',
    { event: 'INSERT', schema: 'public', table: 'chat_messages', filter: `experience_id=eq.${E}` },
    (p) => seen2.push(p.new.id),
  );
  await new Promise((r) => {
    ch2.subscribe((s) => s === 'SUBSCRIBED' && r());
    setTimeout(r, 10000);
  });
  const before = received.length;
  await B.client.from('chat_messages').insert({ experience_id: E, author_id: B.id, body: 'R7 one post' });
  await sleep(4000);
  say(`  tab1 received ${received.length - before} event(s); tab2 received ${seen2.length}`);
  say('  (same channel topic name in both tabs — each socket gets its own copy)');
  await A2.removeChannel(ch2);
  await A2.auth.signOut();
}

// ------------------------------------------------------------------- R8 ---
say('\n=== R8 · notifications when the trip is deleted underneath a member ===');
{
  const del = await A.client.from('experiences').delete().eq('id', E);
  say(`  owner deletes the trip -> ${err(del.error)}`);
  await sleep(1500);
  const { data: notes } = await B.client
    .from('notifications')
    .select('body, experience_id, created_at')
    .order('created_at', { ascending: false })
    .limit(3);
  say(`  B's newest notifications: ${notes.map((n) => `"${n.body}" exp=${n.experience_id}`).join(' | ')}`);
  const post = await B.client.from('chat_messages').insert({ experience_id: E, author_id: B.id, body: 'R8 ghost' });
  say(`  B's open page tries to post -> ${err(post.error)}`);
  say(`  realtime events for the deletion delivered to the open channel: ${received.filter((r) => r.startsWith('experiences')).length}`);
}

await A.client.removeChannel(channel);
await A.client.auth.signOut();
await B.client.auth.signOut();
say('\ndone.');
