// Chat delivery order vs commit order (F-117), and a long-idle channel.
// trippy-collab-auditor, 2026-08-14. Dev only, one-shot, self-cleaning.
//
// Part 1 fires ten PAIRS of chat inserts from two accounts with no await
// between them, and compares the order the realtime channel delivered them in
// against the order Postgres committed them in. F-117 was filed because the
// client appended in delivery order while the fetch sorted by created_at, so
// the live thread and the reloaded thread disagreed. The fix sorts on insert;
// this measures how often the two orders actually differ, which is the number
// that says whether the fix is load-bearing or decorative.
//
// Part 2 leaves the channel idle for IDLE_MINUTES and then posts, to answer
// "does a tab left open all afternoon still receive".
//
// Run: node audit/probes/archive/collab/2026-08-14-chat-order-and-idle.mjs [idleMinutes]

import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const DEV_URL = 'https://iyajwrexifaeqqnkepvy.supabase.co';
const KEY = 'sb_publishable_rEN6iJin-cezdCfn705_8A_Z5iXShzT';
const IDLE_MINUTES = Number(process.argv[2] ?? 12);

const env = {};
for (const line of readFileSync('.env.audit', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z_0-9]+)\s*=\s*(.*?)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
}
const mk = async (n) => {
  const c = createClient(DEV_URL, KEY, { auth: { persistSession: false } });
  const { data } = await c.auth.signInWithPassword({
    email: env[`DEV_USER_${n}_EMAIL`],
    password: env[`DEV_USER_${n}_PASSWORD`],
  });
  return { c, id: data.user.id };
};
const A = await mk(1);
const B = await mk(2);
const say = console.log;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const TODAY = new Date().toISOString().slice(0, 10);
const { data: exp } = await A.c
  .from('experiences')
  .insert({ name: '[collab] order+idle 2026-08-14', start_date: TODAY, end_date: TODAY, created_by: A.id })
  .select('id')
  .single();
const E = exp.id;
const { data: inv } = await A.c.from('experience_invites').insert({ experience_id: E, created_by: A.id }).select('token').single();
await B.c.rpc('join_experience_by_token', { p_token: inv.token });
say(`lab experience ${E}`);

const delivery = [];
let statuses = [];
const ch = A.c
  .channel(`chat:${E}`)
  .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chat_messages', filter: `experience_id=eq.${E}` }, (p) =>
    delivery.push({ id: p.new.id, createdAt: p.new.created_at, at: Date.now() }),
  );
await new Promise((r) => {
  ch.subscribe((s) => {
    statuses.push(s);
    if (s === 'SUBSCRIBED') r();
  });
  setTimeout(r, 15000);
});
say(`channel: ${statuses.join('>')}`);

say(`\n=== P1 · ten simultaneous pairs: delivery order vs commit order ===`);
let disagreements = 0;
for (let i = 0; i < 10; i++) {
  const before = delivery.length;
  await Promise.all([
    A.c.from('chat_messages').insert({ experience_id: E, author_id: A.id, body: `pair${i} A` }),
    B.c.from('chat_messages').insert({ experience_id: E, author_id: B.id, body: `pair${i} B` }),
  ]);
  await sleep(2500);
  const pair = delivery.slice(before);
  if (pair.length !== 2) {
    say(`  pair${i}: only ${pair.length} event(s) delivered`);
    continue;
  }
  const byDelivery = pair.map((p) => p.id);
  const byCommit = [...pair].sort((x, y) => (x.createdAt < y.createdAt ? -1 : 1)).map((p) => p.id);
  const agree = byDelivery[0] === byCommit[0];
  if (!agree) disagreements++;
  const gapMs = Math.abs(new Date(pair[0].createdAt) - new Date(pair[1].createdAt));
  say(`  pair${i}: delivery ${agree ? '==' : '!='} commit order, commit gap ${gapMs}ms`);
}
say(`  delivery order disagreed with commit order in ${disagreements}/10 pairs`);
say('  (the store sorts by created_at on every insert, so the rendered thread');
say('   follows commit order regardless — F-117.)');

say(`\n=== P2 · idle channel for ${IDLE_MINUTES} minutes ===`);
const idleStart = delivery.length;
const t0 = Date.now();
await sleep(IDLE_MINUTES * 60 * 1000);
say(`  idled ${((Date.now() - t0) / 60000).toFixed(1)} min; channel statuses: ${statuses.join('>')}`);
await B.c.from('chat_messages').insert({ experience_id: E, author_id: B.id, body: 'post after a long idle' });
await sleep(6000);
say(`  events after the idle: ${delivery.length - idleStart}`);
say(`  verdict: ${delivery.length - idleStart > 0 ? 'still receiving' : 'SILENT after idle'}`);
say(`  final statuses: ${statuses.join('>')}`);

await A.c.removeChannel(ch);
await A.c.from('experiences').delete().eq('id', E);
const { data: left } = await A.c.from('experiences').select('id').eq('id', E);
say(`\nteardown: rows remaining = ${left.length}`);
await A.c.auth.signOut();
await B.c.auth.signOut();
