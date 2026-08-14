// "I sent it and it disappeared" — the sender's own message during a socket
// blip. trippy-collab-auditor, 2026-08-14. Dev only, one-shot, self-cleaning.
//
// ExperienceChatStore.sendMessage has NO optimistic insert, deliberately: the
// realtime echo is the one code path that renders a message, for the sender and
// for everyone else alike. That is a good decision with one consequence nothing
// in the store guards — while the socket is down, REST still works, so the
// insert succeeds, the composer clears, and the sender's own message is not on
// screen anywhere until the channel rejoins and the F-111 backfill runs.
//
// This measures the gap with an UNCLEAN socket close (conn.close()), which is
// what a wifi handoff looks like, rather than realtime.disconnect(), which is a
// deliberate teardown.
//
// Run: node audit/probes/archive/collab/2026-08-14-own-message-vanishes.mjs

import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const DEV_URL = 'https://iyajwrexifaeqqnkepvy.supabase.co';
const KEY = 'sb_publishable_rEN6iJin-cezdCfn705_8A_Z5iXShzT';

const env = {};
for (const l of readFileSync('.env.audit', 'utf8').split(/\r?\n/)) {
  const m = l.match(/^\s*([A-Z_0-9]+)\s*=\s*(.*?)\s*$/);
  if (m) env[m[1]] = m[2];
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
const say = console.log;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const T = new Date().toISOString().slice(0, 10);
const { data: exp } = await A.c
  .from('experiences')
  .insert({ name: '[collab] own-message 2026-08-14', start_date: T, end_date: T, created_by: A.id })
  .select('id')
  .single();
const E = exp.id;

// The store's exact shape, including the backfill on SUBSCRIBED.
const rendered = new Map();
const statuses = [];
let backfills = 0;
const loadNewestPage = async () => {
  backfills++;
  const { data } = await A.c
    .from('chat_messages')
    .select('id, body, created_at')
    .eq('experience_id', E)
    .order('created_at', { ascending: false })
    .limit(30);
  for (const r of data ?? []) rendered.set(r.id, r.body);
};

const ch = A.c
  .channel(`chat:${E}`)
  .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chat_messages', filter: `experience_id=eq.${E}` }, (p) =>
    rendered.set(p.new.id, p.new.body),
  )
  .subscribe((s) => {
    statuses.push(`${s}@${new Date().toISOString().slice(11, 23)}`);
    if (s === 'SUBSCRIBED') void loadNewestPage();
  });

// Wait for the real join rather than a fixed sleep: a run that measures a
// channel which never subscribed reports the product broken when it is not.
for (let i = 0; i < 60 && !statuses.some((s) => s.startsWith('SUBSCRIBED')); i++) await sleep(500);
await sleep(1500);
say(`channel: ${statuses.join(' > ')}`);
say(`rendered after first join: ${rendered.size} (backfills run: ${backfills})`);

say('\n=== the socket dies mid-conversation ===');
// realtime-js 2.x hides the WebSocket behind socketAdapter.socket.conn.
const phx = A.c.realtime.socketAdapter?.socket;
const sock = phx?.conn;
say(`  phoenix socket: ${!!phx}; websocket: ${!!sock}; state before: ${A.c.realtime.connectionState?.() ?? 'n/a'}`);
say(`  heartbeat interval: ${A.c.realtime.heartbeatIntervalMs}ms`);
// 1006 cannot be sent by an endpoint; 4000 is an application code and reaches
// phoenix's onclose the same way an abrupt drop does.
sock?.close(4000, 'simulated network loss');
await sleep(300);
say(`  state after close: ${A.c.realtime.connectionState?.() ?? 'n/a'}`);

const t0 = Date.now();
const { data: mine } = await A.c
  .from('chat_messages')
  .insert({ experience_id: E, author_id: A.id, body: 'my own message, sent during the blip' })
  .select('id')
  .single();
say(`  REST insert succeeded (${Date.now() - t0}ms) — the composer clears, sendMessage returns true`);
say(`  is it on the sender's own screen? ${rendered.has(mine.id)}`);

// Wait for the client's own reconnect, without helping it.
const start = Date.now();
let restoredAt = null;
for (let i = 0; i < 120; i++) {
  await sleep(500);
  if (rendered.has(mine.id)) {
    restoredAt = Date.now() - start;
    break;
  }
}
say(`  appeared on the sender's screen after ${restoredAt === null ? '>60s (never, within the window)' : `${restoredAt}ms`}`);
say(`  channel status trail: ${statuses.join(' > ')}`);
say(`  backfills run: ${backfills}`);

await A.c.removeChannel(ch);
// Teardown in a finally-shaped position: an earlier draft threw before this
// line and left a lab experience behind, which is the failure this directory's
// own rules exist to prevent.
await A.c.from('experiences').delete().eq('id', E);
const { data: left } = await A.c.from('experiences').select('id').eq('id', E);
say(`\nteardown: rows remaining = ${left.length}`);
await A.c.auth.signOut();
