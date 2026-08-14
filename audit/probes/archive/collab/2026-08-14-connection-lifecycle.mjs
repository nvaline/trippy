// Realtime connection lifecycle + RLS-on-a-live-channel — 2026-08-14.
//
// Every channel here has ONE table binding (chat_messages), because a binding
// on any table outside the supabase_realtime publication silences the whole
// channel while still reporting SUBSCRIBED — measured in
// 2026-08-14-channel-binding-trap.mjs, and the reason an earlier version of
// this file reported "token refresh kills realtime", which was false.
//
// Dev only, one-shot. Creates and deletes a throwaway experience.
// Run: node audit/probes/archive/collab/2026-08-14-connection-lifecycle.mjs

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
  const { data, error } = await c.auth.signInWithPassword({
    email: env[`DEV_USER_${n}_EMAIL`],
    password: env[`DEV_USER_${n}_PASSWORD`],
  });
  if (error) {
    console.error(error.message);
    process.exit(1);
  }
  return { c, id: data.user.id, email: env[`DEV_USER_${n}_EMAIL`], password: env[`DEV_USER_${n}_PASSWORD`] };
};

const A = await mk(1); // observer
const B = await mk(2); // actor
const say = console.log;
const err = (e) => (e ? `${e.code ?? '-'}: ${e.message}` : 'ok');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const TODAY = new Date().toISOString().slice(0, 10);
const { data: exp } = await A.c
  .from('experiences')
  .insert({ name: '[collab] lifecycle 2026-08-14', start_date: TODAY, end_date: TODAY, created_by: A.id })
  .select('id')
  .single();
const E = exp.id;
const { data: inv } = await A.c.from('experience_invites').insert({ experience_id: E, created_by: A.id }).select('token').single();
await B.c.rpc('join_experience_by_token', { p_token: inv.token });
say(`\nlab experience ${E}`);

// The store's exact shape: one channel, INSERT + UPDATE on chat_messages,
// backfill on every SUBSCRIBED.
function openObserver(client, label) {
  const state = { inserts: [], updates: [], joins: 0, statuses: [] };
  const ch = client
    .channel(`chat:${E}`)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chat_messages', filter: `experience_id=eq.${E}` }, (p) =>
      state.inserts.push(p.new.id),
    )
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'chat_messages', filter: `experience_id=eq.${E}` }, (p) =>
      state.updates.push(`${p.new.id.slice(0, 8)} body=${JSON.stringify(p.new.body)}`),
    );
  return new Promise((resolve) => {
    ch.subscribe((s) => {
      state.statuses.push(s);
      if (s === 'SUBSCRIBED') state.joins++;
      if (s === 'SUBSCRIBED' && state.joins === 1) resolve({ ch, state, label });
    });
    setTimeout(() => resolve({ ch, state, label }), 15000);
  });
}

const obs = await openObserver(A.c, 'A');
say(`observer joined: statuses=${obs.state.statuses.join('>')}`);

// ---------------------------------------------------------------- L0 ------
say('\n=== L0 · baseline: an INSERT and a tombstone UPDATE reach the observer ===');
{
  const { data: m } = await B.c.from('chat_messages').insert({ experience_id: E, author_id: B.id, body: 'L0 hello' }).select('id').single();
  await sleep(2500);
  const delRes = await B.c.rpc('delete_chat_message', { p_message_id: m.id });
  await sleep(2500);
  say(`  delete_chat_message -> ${err(delRes.error)}`);
  say(`  inserts=${obs.state.inserts.length} updates=${obs.state.updates.length}`);
  say(`  update payload: ${obs.state.updates.join(' | ')}`);
}

// ---------------------------------------------------------------- L1 ------
say('\n=== L1 · token refresh under a live channel ===');
{
  const before = obs.state.inserts.length;
  const joinsBefore = obs.state.joins;
  const { data: s, error: e } = await A.c.auth.refreshSession();
  say(`  refreshSession -> ${err(e)}; exp=${s?.session?.expires_at}`);
  await sleep(3000);
  await B.c.from('chat_messages').insert({ experience_id: E, author_id: B.id, body: 'L1 after refresh' });
  await sleep(4000);
  say(`  inserts delivered after the refresh: ${obs.state.inserts.length - before}`);
  say(`  channel re-joined during the refresh: ${obs.state.joins - joinsBefore} time(s)`);
  say(`  statuses so far: ${obs.state.statuses.join('>')}`);
}

// ---------------------------------------------------------------- L2 ------
say('\n=== L2 · socket dropped, message posted in the gap, socket restored ===');
{
  const before = obs.state.inserts.length;
  const joinsBefore = obs.state.joins;
  A.c.realtime.disconnect();
  await sleep(1500);
  const { data: gap } = await B.c
    .from('chat_messages')
    .insert({ experience_id: E, author_id: B.id, body: 'L2 posted while A was offline' })
    .select('id')
    .single();
  say(`  posted ${gap.id.slice(0, 8)} while A's socket was down`);
  A.c.realtime.connect();
  await sleep(8000);
  const delivered = obs.state.inserts.slice(before);
  say(`  events delivered on reconnect: ${delivered.length}`);
  say(`  the gap message was among them: ${delivered.includes(gap.id)}`);
  say(`  channel re-joined: ${obs.state.joins - joinsBefore} time(s) -> ${obs.state.joins - joinsBefore > 0 ? 'SUBSCRIBED fires again, so the store re-fetches (F-111)' : 'NO re-join: the store would never backfill'}`);
  say(`  statuses: ${obs.state.statuses.join('>')}`);
  const { data: page } = await A.c
    .from('chat_messages')
    .select('id')
    .eq('experience_id', E)
    .order('created_at', { ascending: false })
    .limit(30);
  say(`  a newest-page re-fetch (what the store does on SUBSCRIBED) contains it: ${page.some((r) => r.id === gap.id)}`);
  // Post one more so we can see the channel is genuinely live again.
  const before2 = obs.state.inserts.length;
  await B.c.from('chat_messages').insert({ experience_id: E, author_id: B.id, body: 'L2 after reconnect' });
  await sleep(4000);
  say(`  live again afterwards: ${obs.state.inserts.length - before2} new event(s)`);
}

// ---------------------------------------------------------------- L3 ------
say('\n=== L3 · the same user with two tabs on the same channel topic ===');
{
  const A2 = createClient(DEV_URL, KEY, { auth: { persistSession: false } });
  await A2.auth.signInWithPassword({ email: A.email, password: A.password });
  const obs2 = await openObserver(A2, 'A-tab2');
  const b1 = obs.state.inserts.length;
  const b2 = obs2.state.inserts.length;
  await B.c.from('chat_messages').insert({ experience_id: E, author_id: B.id, body: 'L3 one post, two tabs' });
  await sleep(4000);
  say(`  tab1 got ${obs.state.inserts.length - b1}, tab2 got ${obs2.state.inserts.length - b2} (expected 1 each, no duplicates)`);
  await A2.removeChannel(obs2.ch);
  await A2.auth.signOut();
}

// ---------------------------------------------------------------- L4 ------
say('\n=== L4 · RLS on a LIVE channel: does removal stop delivery? ===');
{
  // B has a joined channel; A (owner) removes B. Does B's already-joined
  // channel keep receiving the group's messages?
  const bObs = await openObserver(B.c, 'B');
  say(`  B's channel joined: ${bObs.state.statuses.join('>')}`);
  const before = bObs.state.inserts.length;
  await A.c.from('chat_messages').insert({ experience_id: E, author_id: A.id, body: 'L4 before removal' });
  await sleep(3500);
  say(`  B receives while a member: ${bObs.state.inserts.length - before}`);

  const rm = await A.c.rpc('remove_experience_member', { p_experience_id: E, p_user_id: B.id });
  say(`  A removes B -> ${err(rm.error)}`);
  await sleep(2000);

  const mid = bObs.state.inserts.length;
  await A.c.from('chat_messages').insert({ experience_id: E, author_id: A.id, body: 'L4 SECRET after removal' });
  await sleep(6000);
  const leaked = bObs.state.inserts.length - mid;
  say(`  B's still-joined channel received ${leaked} message(s) posted AFTER removal`);
  say(`  verdict: ${leaked === 0 ? 'realtime re-checks RLS per event — correct' : 'LEAK: a removed member keeps receiving live chat'}`);
  const read = await B.c.from('chat_messages').select('id').eq('experience_id', E);
  say(`  B's REST read after removal: rows=${read.data?.length ?? 'null'} ${err(read.error)}`);
  await B.c.removeChannel(bObs.ch);
}

// ---------------------------------------------------------------- L5 ------
say('\n=== L5 · the trip is deleted under a joined channel ===');
{
  const before = obs.state.inserts.length;
  const del = await A.c.from('experiences').delete().eq('id', E);
  say(`  delete experience -> ${err(del.error)}`);
  await sleep(5000);
  say(`  events delivered to A about the deletion: ${obs.state.inserts.length - before} insert(s), ${obs.state.updates.length} update(s) total`);
  say(`  channel status trail: ${obs.state.statuses.join('>')}`);
  say('  -> nothing on the wire says the experience is gone; the page learns it');
  say('     only when a request 403s (SupabaseService.rowGoneAt) or on reload.');
}

await A.c.removeChannel(obs.ch);
const { data: left } = await A.c.from('experiences').select('id').eq('id', E);
say(`\nteardown: rows remaining = ${left.length}`);
await A.c.auth.signOut();
await B.c.auth.signOut();
say('done.');
