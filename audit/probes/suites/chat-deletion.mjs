// Deleting a chat message (F-146).
//
// chat_messages had no UPDATE and no DELETE policy at all, so the only write
// path added is delete_chat_message() — a security definer function, like
// delete_comment(). Everything here attempts the thing rather than reading the
// SQL, because a definer function never passes through a SELECT policy and its
// own checks are therefore the entire boundary.
//
// Three accounts:
//   u1 — creator/owner of the probe experience
//   u2 — a member who writes the messages, is removed at the end, and attacks
//   u3 — an ordinary member who wrote nothing
//
// Two assertions here are the ones that would otherwise ship broken:
//
//   * **The archive must be unreadable, and refused with 42501.** F-271 shipped
//     three deny-probes that passed vacuously on "table not found"; an empty
//     result and a refused request are not the same claim, and only the second
//     one means the privilege is absent.
//   * **The body must actually be cleared**, not merely flagged deleted. A
//     tombstone that leaves the text in the row is a tombstone in the UI only,
//     and every client already receives that row over realtime.
//
// Run: npm run audit:e2e:chat-deletion

import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const DEV_PROJECT_REF = 'iyajwrexifaeqqnkepvy';
const DEV_URL = `https://${DEV_PROJECT_REF}.supabase.co`;
const DEV_PUBLISHABLE_KEY = 'sb_publishable_rEN6iJin-cezdCfn705_8A_Z5iXShzT';

if (process.env.SUPABASE_URL && !process.env.SUPABASE_URL.includes(DEV_PROJECT_REF)) {
  console.error('refusing to run: SUPABASE_URL is not dev.');
  process.exit(1);
}

const env = {};
for (const line of readFileSync('.env.audit', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z_0-9]+)\s*=\s*(.*?)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
}

let passed = 0;
let failed = 0;
function check(name, ok, detail = '') {
  if (ok) { passed++; console.log(`PASS  ${name}${detail ? ` — ${detail}` : ''}`); }
  else { failed++; console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`); }
}

async function signIn(n) {
  const email = env[`DEV_USER_${n}_EMAIL`];
  const password = env[`DEV_USER_${n}_PASSWORD`];
  const client = createClient(DEV_URL, DEV_PUBLISHABLE_KEY, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) { console.error(`${email}: ${error.message}`); process.exit(1); }
  return { client, id: data.user.id, email };
}

const NAME = '[chat-del] chat message deletion';

async function main() {
  const u1 = await signIn(1);
  const u2 = await signIn(2);
  const u3 = await signIn(3);
  console.log(`u1=${u1.email} u2=${u2.email} u3=${u3.email}\n`);

  const { data: exp, error: expErr } = await u1.client
    .from('experiences')
    .insert({ name: NAME, created_by: u1.id, start_date: '2026-09-01', end_date: '2026-09-05' })
    .select('id').single();
  if (expErr) throw new Error(`experience: ${expErr.message}`);
  const E = exp.id;

  const { data: invite, error: invErr } = await u1.client
    .from('experience_invites').insert({ experience_id: E, created_by: u1.id })
    .select('token').single();
  if (invErr) throw new Error(`invite: ${invErr.message}`);
  for (const u of [u2, u3]) {
    const { error } = await u.client.rpc('join_experience_by_token', { p_token: invite.token });
    if (error) throw new Error(`join ${u.email}: ${error.message}`);
  }

  async function post(user, body) {
    const { data, error } = await user.client
      .from('chat_messages').insert({ experience_id: E, author_id: user.id, body })
      .select('id').single();
    if (error) throw new Error(`post: ${error.message}`);
    return data.id;
  }

  /** Reads the row back as u1, who can always see the thread. */
  async function readMessage(id) {
    const { data } = await u1.client
      .from('chat_messages').select('body, deleted_at, deleted_by').eq('id', id).maybeSingle();
    return data;
  }

  // ---- the author can take their own message back ------------------------
  {
    const id = await post(u2, '[chat-del] u2 says something regrettable');
    const { error } = await u2.client.rpc('delete_chat_message', { p_message_id: id });
    const row = await readMessage(id);

    check('an author can delete their own message', !error && row?.deleted_at !== null,
      error ? `${error.code} ${error.message}` : 'deleted');

    // The assertion that matters more than the flag: every client already has
    // this row, so text left behind is text still delivered.
    check('…and the body is actually CLEARED, not just flagged',
      row?.body === null, `body=${row?.body === null ? 'null' : JSON.stringify(row?.body)}`);

    check('…and the deletion records who did it', row?.deleted_by === u2.id,
      row?.deleted_by === u2.id ? 'u2' : `${row?.deleted_by}`);
  }

  // ---- an ordinary member cannot delete someone else's --------------------
  {
    const id = await post(u2, '[chat-del] u2 message that u3 wants gone');
    const { error } = await u3.client.rpc('delete_chat_message', { p_message_id: id });
    const row = await readMessage(id);

    check('an ordinary member CANNOT delete another member\'s message',
      !!error && row?.deleted_at === null && row?.body !== null,
      row?.deleted_at === null ? `refused: ${error?.message ?? 'no error'}` : 'DELETED IT');
  }

  // ---- the experience creator can, which is what makes F-271's remedy real -
  {
    const id = await post(u2, '[chat-del] u2 message the organiser removes');
    const { error } = await u1.client.rpc('delete_chat_message', { p_message_id: id });
    const row = await readMessage(id);

    check('the experience creator CAN delete any member\'s message',
      !error && row?.deleted_at !== null && row?.body === null,
      error ? `${error.code} ${error.message}` : 'deleted by the organiser');
    check('…and it is recorded as the organiser\'s deletion, not the author\'s',
      row?.deleted_by === u1.id, row?.deleted_by === u1.id ? 'u1' : `${row?.deleted_by}`);
  }

  // ---- system messages resist everyone ------------------------------------
  {
    // Creating an itinerary item posts an author-less system message via
    // notify_chat_of_new_itinerary_item().
    const { data: item, error: itemErr } = await u1.client
      .from('itinerary_items')
      .insert({ experience_id: E, created_by: u1.id, title: '[chat-del] event', item_date: '2026-09-02', start_time: '09:00', end_time: '10:00' })
      .select('id').single();
    if (itemErr) throw new Error(`itinerary item: ${itemErr.message}`);

    const { data: sys } = await u1.client
      .from('chat_messages').select('id, author_id, body')
      .eq('experience_id', E).is('author_id', null).limit(1).maybeSingle();

    check('setup: a system message exists to attack', sys !== null,
      sys ? 'author-less message present' : 'MISSING — the trigger did not fire');

    if (sys) {
      // The creator is the strongest caller there is: owner of the trip, and
      // the person who caused this message to exist.
      const { error } = await u1.client.rpc('delete_chat_message', { p_message_id: sys.id });
      const row = await readMessage(sys.id);
      check('even the creator CANNOT delete a system message',
        !!error && row?.deleted_at === null,
        row?.deleted_at === null ? `refused: ${error?.message ?? 'no error'}` : 'DELETED IT');
    }
  }

  // ---- the archive is unreadable by every client --------------------------
  {
    const { data, error } = await u1.client.from('deleted_chat_messages').select('body').limit(1);
    // An empty result and a refusal are different claims. Only 42501 proves the
    // privilege is absent rather than the rows merely being filtered away.
    check('the archive is REFUSED, not merely empty', error?.code === '42501',
      `code=${error?.code ?? 'none'} rows=${data?.length ?? 'n/a'} — expected 42501`);
  }

  {
    const { error } = await u1.client
      .from('deleted_chat_messages')
      .insert({ message_id: E, experience_id: E, author_id: u1.id, body: 'x', message_created_at: new Date().toISOString(), deleted_by: u1.id });
    check('and it cannot be written to directly either', error?.code === '42501',
      `code=${error?.code ?? 'none'} — expected 42501`);
  }

  // ---- a removed member cannot delete what they wrote ---------------------
  {
    const id = await post(u2, '[chat-del] u2 message written before removal');
    const { error: removeErr } = await u1.client.rpc('remove_experience_member', {
      p_experience_id: E, p_user_id: u2.id,
    });
    if (removeErr) throw new Error(`remove: ${removeErr.message}`);

    const { error } = await u2.client.rpc('delete_chat_message', { p_message_id: id });
    const row = await readMessage(id);
    // F-064's rule, restated where a definer function is the only thing that
    // can apply it: authorship does not outlive membership.
    check('a REMOVED member cannot delete the message they wrote',
      !!error && row?.deleted_at === null && row?.body !== null,
      row?.deleted_at === null ? `refused: ${error?.message ?? 'no error'}` : 'DELETED IT');
  }

  // ---- deleting twice is not an error path worth leaving open -------------
  {
    const id = await post(u3, '[chat-del] u3 message deleted twice');
    await u3.client.rpc('delete_chat_message', { p_message_id: id });
    const { error } = await u3.client.rpc('delete_chat_message', { p_message_id: id });
    check('deleting an already-deleted message is refused rather than re-archived',
      !!error, error ? `refused: ${error.message}` : 'SECOND DELETE SUCCEEDED');
  }

  // ---- the assertion no unit test can make -------------------------------
  //
  // A soft delete is an UPDATE, and it reaches everyone else through the same
  // realtime channel the thread is already on. The store's UPDATE handler used
  // to copy only the two itinerary-tombstone columns, so before F-146's client
  // change the delete arrived here and was DROPPED ON THE FLOOR — every other
  // open tab kept showing the text until reload, invisibly to whoever deleted.
  //
  // Subscribes exactly as the store does. It cannot prove the component renders
  // the payload, but it proves the wire delivers what the component needs,
  // which is the half that failed.
  //
  // Structured as subscribe -> await SUBSCRIBED -> act -> await the event. The
  // first version fired the delete from inside the subscribe callback and timed
  // out; a standalone script with this ordering delivered both INSERT and
  // UPDATE in seconds, so the ordering was the bug and the product was fine.
  // Worth the note: a realtime probe that races its own subscription reports a
  // product defect that is not there.
  {
    const id = await post(u3, '[chat-del] a message another tab is watching');

    const seen = [];
    const channel = u1.client.channel(`probe-chat:${E}`).on(
      'postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'chat_messages', filter: `experience_id=eq.${E}` },
      (payload) => { if (payload.new?.id === id) seen.push(payload.new); },
    );
    await new Promise((resolve) => channel.subscribe((status) => { if (status === 'SUBSCRIBED') resolve(); }));

    const { error: delErr } = await u3.client.rpc('delete_chat_message', { p_message_id: id });
    if (delErr) throw new Error(`realtime setup delete: ${delErr.message}`);

    // 30s, not 15. The first ceiling was marginal: running this suite back to
    // back with two others timed out here and reported three failures that a
    // re-run did not reproduce — which reads exactly like the feature being
    // broken for other viewers. A realtime assertion that is tight enough to
    // flake is worse than none, because its false alarm is indistinguishable
    // from the true one it exists to catch.
    for (let i = 0; i < 120 && seen.length === 0; i++) {
      await new Promise((r) => setTimeout(r, 250));
    }
    await u1.client.removeChannel(channel);
    const row = seen[0];

    check('a deletion reaches another member over realtime', !!row,
      row ? 'UPDATE delivered' : 'NO UPDATE EVENT IN 30s');
    check('…and the payload carries the CLEARED body, not the original text',
      row?.body === null, `body=${row?.body === null ? 'null' : JSON.stringify(row?.body)}`);
    check('…and carries who deleted it, so the thread can say so',
      !!row?.deleted_at && row?.deleted_by === u3.id,
      `deleted_by=${row?.deleted_by === u3.id ? 'u3' : row?.deleted_by}`);
  }

  const { error: cleanupErr } = await u1.client.from('experiences').delete().eq('id', E);
  const { data: gone } = await u1.client.from('experiences').select('id').eq('id', E).maybeSingle();
  check('cleanup: probe experience removed', gone === null, cleanupErr?.message ?? 'deleted');

  console.log(`\n${passed} passed, ${failed} failed of ${passed + failed}`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
