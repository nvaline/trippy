// Two-client race catalogue — trippy-collab-auditor, 2026-08-14.
//
// One-shot evidence for the 2026-08-14 collab report. NOT a regression suite:
// it creates and destroys a throwaway experience, and several scenarios assert
// on timing rather than on a fixed truth.
//
// Three real signed-in accounts (dev1/dev2/dev3 from .env.audit), dev project
// only. Every scenario fires both halves with Promise.all so the two requests
// are genuinely in flight together, then re-reads the database as a third
// question — a client's own answer is not evidence about what the row holds.
//
// Run: node audit/probes/archive/collab/2026-08-14-race-catalogue.mjs

import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const DEV_PROJECT_REF = 'iyajwrexifaeqqnkepvy';
const DEV_URL = `https://${DEV_PROJECT_REF}.supabase.co`;
const DEV_PUBLISHABLE_KEY = 'sb_publishable_rEN6iJin-cezdCfn705_8A_Z5iXShzT';

if (process.env.SUPABASE_URL && !process.env.SUPABASE_URL.includes(DEV_PROJECT_REF)) {
  console.error('race-catalogue: SUPABASE_URL points somewhere that is not dev. Refusing to run.');
  process.exit(1);
}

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
    console.error(`race-catalogue: ${email} could not sign in: ${error.message}`);
    process.exit(1);
  }
  return { client, id: data.user.id, email, label: `dev${n}` };
}

const A = await signIn(1);
const B = await signIn(2);
const C = await signIn(3);

const say = (...parts) => console.log(...parts);
const err = (e) => (e ? `${e.code ?? '-'}: ${e.message}` : 'ok');

// ---------------------------------------------------------------- setup ----

const TODAY = new Date().toISOString().slice(0, 10);
const { data: exp, error: expError } = await A.client
  .from('experiences')
  .insert({ name: '[collab] race lab 2026-08-14', location: 'Nowhere', start_date: TODAY, end_date: TODAY, created_by: A.id })
  .select('id')
  .single();
if (expError) {
  console.error('race-catalogue: could not create the lab experience:', expError.message);
  process.exit(1);
}
const E = exp.id;
say(`\nlab experience ${E} (owner ${A.label})`);

const { data: invite } = await A.client
  .from('experience_invites')
  .insert({ experience_id: E, created_by: A.id })
  .select('token')
  .single();

// ============================================================ SCENARIO 1 ====
// The same invite token consumed by two clients at once.
say('\n=== S1 · same invite token, two clients at once ===');
{
  const t0 = Date.now();
  const [rb, rc] = await Promise.all([
    B.client.rpc('join_experience_by_token', { p_token: invite.token }),
    C.client.rpc('join_experience_by_token', { p_token: invite.token }),
  ]);
  say(`  fired together, settled in ${Date.now() - t0}ms`);
  say(`  B -> ${err(rb.error)} ${rb.data ?? ''}`);
  say(`  C -> ${err(rc.error)} ${rc.data ?? ''}`);
  const { data: rows } = await A.client.from('experience_members').select('user_id, role').eq('experience_id', E);
  say(`  DB roster: ${rows.length} rows -> ${rows.map((r) => `${r.user_id.slice(0, 8)}:${r.role}`).join(', ')}`);
}

// ============================================================ SCENARIO 1b ===
// The SAME client consuming the SAME token twice at once (two tabs).
say('\n=== S1b · one user, same token twice simultaneously ===');
{
  const [r1, r2] = await Promise.all([
    B.client.rpc('join_experience_by_token', { p_token: invite.token }),
    B.client.rpc('join_experience_by_token', { p_token: invite.token }),
  ]);
  say(`  B#1 -> ${err(r1.error)}`);
  say(`  B#2 -> ${err(r2.error)}`);
  const { count } = await A.client
    .from('experience_members')
    .select('user_id', { count: 'exact', head: true })
    .eq('experience_id', E)
    .eq('user_id', B.id);
  say(`  DB: B has ${count} membership row(s)`);
}

// ============================================================ SCENARIO 2 ====
// Both members mark the same expense share paid, simultaneously.
say('\n=== S2 · two clients mark the SAME split paid, simultaneously ===');
{
  // A pays; B and C each owe a share. Only A (paid_by) may settle.
  const { error: ce } = await A.client.rpc('create_expense', {
    p_experience_id: E,
    p_description: 'S2 dinner',
    p_amount: 30,
    p_expense_date: TODAY,
    p_split_method: 'even',
    p_shares: [
      { user_id: A.id, share_amount: 10 },
      { user_id: B.id, share_amount: 10 },
      { user_id: C.id, share_amount: 10 },
    ],
  });
  say(`  create_expense -> ${err(ce)}`);
  const { data: exps } = await A.client
    .from('expenses')
    .select('id, expense_splits ( id, user_id, is_paid )')
    .eq('experience_id', E)
    .eq('description', 'S2 dinner')
    .single();
  const split = exps.expense_splits.find((s) => s.user_id === B.id);

  // Two clients for the SAME user (A) — the two-tabs case, since only the
  // payer may settle. This is the realistic "both of us pressed it" shape.
  const A2 = createClient(DEV_URL, DEV_PUBLISHABLE_KEY, { auth: { persistSession: false } });
  await A2.auth.signInWithPassword({ email: A.email, password: env.DEV_USER_1_PASSWORD });

  const t0 = Date.now();
  const [r1, r2] = await Promise.all([
    A.client.rpc('mark_split_paid', { p_split_id: split.id }),
    A2.rpc('mark_split_paid', { p_split_id: split.id }),
  ]);
  say(`  fired together, settled in ${Date.now() - t0}ms`);
  say(`  tab1 -> ${err(r1.error)}`);
  say(`  tab2 -> ${err(r2.error)}`);
  const { data: after } = await A.client.from('expense_splits').select('is_paid, paid_at').eq('id', split.id).single();
  say(`  DB: is_paid=${after.is_paid} paid_at=${after.paid_at}`);
  await A2.auth.signOut();
  globalThis.__s2Expense = exps.id;
  globalThis.__s2Split = split.id;
}

// ============================================================ SCENARIO 3 ====
// A deletes an expense while B is marking one of its splits paid.
say('\n=== S3 · delete an expense WHILE settling one of its splits ===');
{
  const { error: ce } = await A.client.rpc('create_expense', {
    p_experience_id: E,
    p_description: 'S3 taxi',
    p_amount: 20,
    p_expense_date: TODAY,
    p_split_method: 'even',
    p_shares: [
      { user_id: A.id, share_amount: 10 },
      { user_id: B.id, share_amount: 10 },
    ],
  });
  say(`  create_expense -> ${err(ce)}`);
  const { data: e3 } = await A.client
    .from('expenses')
    .select('id, expense_splits ( id, user_id )')
    .eq('experience_id', E)
    .eq('description', 'S3 taxi')
    .single();
  const split = e3.expense_splits.find((s) => s.user_id === B.id);

  const A2 = createClient(DEV_URL, DEV_PUBLISHABLE_KEY, { auth: { persistSession: false } });
  await A2.auth.signInWithPassword({ email: A.email, password: env.DEV_USER_1_PASSWORD });

  const [del, mark] = await Promise.all([
    A2.from('expenses').delete().eq('id', e3.id),
    A.client.rpc('mark_split_paid', { p_split_id: split.id }),
  ]);
  say(`  delete   -> ${err(del.error)}`);
  say(`  markPaid -> ${err(mark.error)}`);
  const { data: rowsLeft } = await A.client.from('expenses').select('id').eq('id', e3.id);
  say(`  DB: expense rows remaining = ${rowsLeft.length}`);
  await A2.auth.signOut();
}

// ============================================================ SCENARIO 4 ====
// Both add an expense at the same moment — do balances converge?
say('\n=== S4 · two members add an expense at the same moment ===');
{
  const [r1, r2] = await Promise.all([
    A.client.rpc('create_expense', {
      p_experience_id: E,
      p_description: 'S4 A pays',
      p_amount: 10,
      p_expense_date: TODAY,
      p_split_method: 'even',
      p_shares: [
        { user_id: A.id, share_amount: 5 },
        { user_id: B.id, share_amount: 5 },
      ],
    }),
    B.client.rpc('create_expense', {
      p_experience_id: E,
      p_description: 'S4 B pays',
      p_amount: 10,
      p_expense_date: TODAY,
      p_split_method: 'even',
      p_shares: [
        { user_id: A.id, share_amount: 5 },
        { user_id: B.id, share_amount: 5 },
      ],
    }),
  ]);
  say(`  A create -> ${err(r1.error)}`);
  say(`  B create -> ${err(r2.error)}`);
  const readAs = async (who) => {
    const { data } = await who.client
      .from('expenses')
      .select('description, amount, paid_by, expense_splits ( user_id, share_amount, is_paid )')
      .eq('experience_id', E);
    let net = 0;
    for (const e of data) {
      for (const s of e.expense_splits) {
        if (s.is_paid) continue;
        if (e.paid_by === who.id && s.user_id !== who.id) net += Number(s.share_amount);
        if (e.paid_by !== who.id && s.user_id === who.id) net -= Number(s.share_amount);
      }
    }
    return { rows: data.length, net };
  };
  const av = await readAs(A);
  const bv = await readAs(B);
  say(`  A sees ${av.rows} expenses, own net ${av.net}`);
  say(`  B sees ${bv.rows} expenses, own net ${bv.net}`);
  say(`  converged: ${av.rows === bv.rows && av.net === -bv.net ? 'YES' : 'NO'}`);
}

// ============================================================ SCENARIO 5 ====
// A deletes an itinerary item while B accepts an invite to it.
say('\n=== S5 · delete an itinerary item WHILE the invitee accepts ===');
{
  const { data: item } = await A.client
    .from('itinerary_items')
    .insert({
      experience_id: E,
      created_by: A.id,
      title: 'S5 doomed event',
      item_date: TODAY,
      start_time: '09:00',
      end_time: '10:00',
      is_private: false,
    })
    .select('id')
    .single();
  const { data: att } = await A.client
    .from('itinerary_item_attendees')
    .insert({ itinerary_item_id: item.id, user_id: B.id, status: 'pending', invited_by: A.id })
    .select('id')
    .single();

  const [del, acc] = await Promise.all([
    A.client.from('itinerary_items').delete().eq('id', item.id),
    B.client.from('itinerary_item_attendees').update({ status: 'accepted' }).eq('id', att.id).select('id'),
  ]);
  say(`  delete -> ${err(del.error)}`);
  say(`  accept -> ${err(acc.error)} rows=${acc.data ? acc.data.length : 'null'}`);
  const { data: itemLeft } = await A.client.from('itinerary_items').select('id').eq('id', item.id);
  const { data: attLeft } = await A.client.from('itinerary_item_attendees').select('id, status').eq('id', att.id);
  say(`  DB: item rows=${itemLeft.length}, attendee rows=${attLeft.length}`);
}

// ============================================================ SCENARIO 6 ====
// Both members join the same item at once; then the same user joins twice.
say('\n=== S6 · two members join one item at once, and one user joins twice ===');
{
  const { data: item } = await A.client
    .from('itinerary_items')
    .insert({
      experience_id: E,
      created_by: A.id,
      title: 'S6 group event',
      item_date: TODAY,
      start_time: '11:00',
      end_time: '12:00',
      is_private: false,
    })
    .select('id')
    .single();

  const [rb, rc] = await Promise.all([
    B.client
      .from('itinerary_item_attendees')
      .insert({ itinerary_item_id: item.id, user_id: B.id, status: 'accepted', invited_by: B.id })
      .select('id')
      .single(),
    C.client
      .from('itinerary_item_attendees')
      .insert({ itinerary_item_id: item.id, user_id: C.id, status: 'accepted', invited_by: C.id })
      .select('id')
      .single(),
  ]);
  say(`  B join -> ${err(rb.error)}`);
  say(`  C join -> ${err(rc.error)}`);

  const B2 = createClient(DEV_URL, DEV_PUBLISHABLE_KEY, { auth: { persistSession: false } });
  await B2.auth.signInWithPassword({ email: B.email, password: env.DEV_USER_2_PASSWORD });
  // B leaves in one tab and the other tab still believes it is attending.
  const attId = rb.data?.id;
  if (attId) {
    const [d1, d2] = await Promise.all([
      B.client.from('itinerary_item_attendees').delete().eq('id', attId),
      B2.from('itinerary_item_attendees').delete().eq('id', attId),
    ]);
    say(`  B leave tab1 -> ${err(d1.error)}`);
    say(`  B leave tab2 -> ${err(d2.error)}  (both report success; one deleted nothing)`);
  }
  // And now B joins twice at once, the two-tabs "Join" case.
  const [j1, j2] = await Promise.all([
    B.client.from('itinerary_item_attendees').insert({ itinerary_item_id: item.id, user_id: B.id, status: 'accepted', invited_by: B.id }).select('id').single(),
    B2.from('itinerary_item_attendees').insert({ itinerary_item_id: item.id, user_id: B.id, status: 'accepted', invited_by: B.id }).select('id').single(),
  ]);
  say(`  B join tab1 -> ${err(j1.error)}`);
  say(`  B join tab2 -> ${err(j2.error)}`);
  const { data: atts } = await A.client.from('itinerary_item_attendees').select('user_id').eq('itinerary_item_id', item.id);
  say(`  DB: ${atts.length} attendee rows -> ${atts.map((a) => a.user_id.slice(0, 8)).join(', ')}`);
  await B2.auth.signOut();
  globalThis.__s6Item = item.id;
}

// ============================================================ SCENARIO 7 ====
// Two overlapping items created simultaneously by two members.
say('\n=== S7 · two overlapping items created simultaneously ===');
{
  const mk = (who, title) =>
    who.client
      .from('itinerary_items')
      .insert({
        experience_id: E,
        created_by: who.id,
        title,
        item_date: TODAY,
        start_time: '14:00',
        end_time: '15:00',
        is_private: false,
      })
      .select('id')
      .single();
  const [r1, r2] = await Promise.all([mk(A, 'S7 A museum'), mk(B, 'S7 B temple')]);
  say(`  A create -> ${err(r1.error)}`);
  say(`  B create -> ${err(r2.error)}`);
  const { data: overlapping } = await A.client
    .from('itinerary_items')
    .select('title, start_time, end_time, itinerary_item_attendees ( user_id, status )')
    .eq('experience_id', E)
    .eq('item_date', TODAY)
    .eq('start_time', '14:00:00');
  say(`  DB: ${overlapping.length} items in the same 14:00-15:00 slot`);
  for (const o of overlapping) {
    say(`    "${o.title}" attendees=${o.itinerary_item_attendees.map((a) => `${a.user_id.slice(0, 8)}/${a.status}`).join(',')}`);
  }
  say('  (conflict detection is client-side over a locally cached list — neither');
  say('   client had the other item at the moment it checked)');
}

// ============================================================ SCENARIO 8 ====
// Both vote on the same idea simultaneously; both promote the same idea.
say('\n=== S8 · ideas: simultaneous votes, and two promotions of one idea ===');
{
  const { data: idea } = await A.client
    .from('ideas')
    .insert({ experience_id: E, suggested_by: A.id, body: 'S8 karaoke' })
    .select('id')
    .single();

  const [vb, vc] = await Promise.all([
    B.client.from('idea_votes').insert({ idea_id: idea.id, user_id: B.id }),
    C.client.from('idea_votes').insert({ idea_id: idea.id, user_id: C.id }),
  ]);
  say(`  B vote -> ${err(vb.error)}`);
  say(`  C vote -> ${err(vc.error)}`);

  const B2 = createClient(DEV_URL, DEV_PUBLISHABLE_KEY, { auth: { persistSession: false } });
  await B2.auth.signInWithPassword({ email: B.email, password: env.DEV_USER_2_PASSWORD });
  const [v1, v2] = await Promise.all([
    B.client.from('idea_votes').delete().eq('idea_id', idea.id).eq('user_id', B.id),
    B2.from('idea_votes').insert({ idea_id: idea.id, user_id: B.id }),
  ]);
  say(`  B unvote(tab1) -> ${err(v1.error)} | B vote(tab2) -> ${err(v2.error)}`);
  const { data: votes } = await A.client.from('idea_votes').select('user_id').eq('idea_id', idea.id);
  say(`  DB: ${votes.length} vote row(s)`);

  // Two members promote the same idea to the itinerary at the same moment.
  const promote = (who, title) =>
    who.client
      .from('itinerary_items')
      .insert({
        experience_id: E,
        created_by: who.id,
        title,
        item_date: TODAY,
        start_time: '20:00',
        end_time: '21:00',
        is_private: false,
        source_idea_id: idea.id,
      })
      .select('id')
      .single();
  const [p1, p2] = await Promise.all([promote(A, 'S8 karaoke'), promote(B, 'S8 karaoke')]);
  say(`  A promote -> ${err(p1.error)}`);
  say(`  B promote -> ${err(p2.error)}`);
  const { data: promoted } = await A.client
    .from('itinerary_items')
    .select('id, title, created_by')
    .eq('source_idea_id', idea.id);
  say(`  DB: ${promoted.length} itinerary item(s) point at that one idea`);
  await B2.auth.signOut();
}

// ============================================================ SCENARIO 9 ====
// A deletes a media row while B comments on it.
say('\n=== S9 · comment on a photo being deleted ===');
{
  const { data: media } = await A.client
    .from('media')
    .insert({ experience_id: E, uploaded_by: A.id, storage_path: `${E}/s9-fake.jpg`, media_type: 'photo' })
    .select('id')
    .single();
  const [del, com] = await Promise.all([
    A.client.from('media').delete().eq('id', media.id),
    B.client.from('comments').insert({ experience_id: E, media_id: media.id, author_id: B.id, body: 'S9 nice shot' }).select('id').single(),
  ]);
  say(`  photo delete  -> ${err(del.error)}`);
  say(`  comment write -> ${err(com.error)}`);
  const { data: left } = await A.client.from('comments').select('id, media_id').eq('experience_id', E);
  say(`  DB: ${left.length} comment row(s) survive; media row gone = ${(await A.client.from('media').select('id').eq('id', media.id)).data.length === 0}`);
}

// =========================================================== SCENARIO 10 ====
// Two clients comment simultaneously; then A edits and B holds stale text.
say('\n=== S10 · simultaneous comments, then an edit nobody hears about ===');
{
  const { data: media } = await A.client
    .from('media')
    .insert({ experience_id: E, uploaded_by: A.id, storage_path: `${E}/s10-fake.jpg`, media_type: 'photo' })
    .select('id')
    .single();
  const [c1, c2] = await Promise.all([
    A.client.from('comments').insert({ experience_id: E, media_id: media.id, author_id: A.id, body: 'A original' }).select('id').single(),
    B.client.from('comments').insert({ experience_id: E, media_id: media.id, author_id: B.id, body: 'B original' }).select('id').single(),
  ]);
  say(`  A comment -> ${err(c1.error)}`);
  say(`  B comment -> ${err(c2.error)}`);

  // B loads the thread (an open page), then A edits and tombstones.
  const bBefore = await B.client.from('comments').select('id, body, edited_at, deleted_at').eq('media_id', media.id).order('created_at');
  say(`  B page-load snapshot: ${bBefore.data.map((c) => JSON.stringify(c.body)).join(', ')}`);
  await A.client.from('comments').update({ body: 'A EDITED' }).eq('id', c1.data.id);
  const delRes = await A.client.rpc('delete_comment', { p_comment_id: c1.data.id });
  say(`  A edit + delete_comment -> ${err(delRes.error)}`);
  say('  B holds the snapshot above until it refetches; nothing pushes to it');
  const bAfter = await B.client.from('comments').select('id, body, edited_at, deleted_at').eq('media_id', media.id).order('created_at');
  say(`  B on an explicit refetch: ${bAfter.data.map((c) => JSON.stringify(c.body)).join(', ')}`);
  globalThis.__s10Media = media.id;
}

// =========================================================== SCENARIO 11 ====
// Both post chat at the same instant.
say('\n=== S11 · two members post chat at the same instant ===');
{
  const [r1, r2] = await Promise.all([
    A.client.from('chat_messages').insert({ experience_id: E, author_id: A.id, body: 'S11 from A' }).select('id, created_at').single(),
    B.client.from('chat_messages').insert({ experience_id: E, author_id: B.id, body: 'S11 from B' }).select('id, created_at').single(),
  ]);
  say(`  A post -> ${err(r1.error)} at ${r1.data?.created_at}`);
  say(`  B post -> ${err(r2.error)} at ${r2.data?.created_at}`);
  const gap = Math.abs(new Date(r1.data.created_at) - new Date(r2.data.created_at));
  say(`  commit gap: ${gap}ms (JS ms resolution)`);
}

// =========================================================== SCENARIO 12 ====
// Membership changes underneath an open page: role change, then removal.
say('\n=== S12 · stale authority: role change and removal under an open page ===');
{
  // C is promoted to admin. Nothing pushes that; a page open as C keeps the
  // member view until something re-reads the roster.
  const promote = await A.client.rpc('set_experience_member_role', {
    p_experience_id: E,
    p_user_id: C.id,
    p_role: 'admin',
  });
  say(`  A promotes C to admin -> ${err(promote.error)}`);
  const { data: asC } = await C.client.from('experience_members').select('role').eq('experience_id', E).eq('user_id', C.id).single();
  say(`  server says C.role=${asC.role} (a page open as C shows whatever it loaded)`);

  // Now A removes C while C still holds a page. What can C still do?
  const removal = await A.client.rpc('remove_experience_member', { p_experience_id: E, p_user_id: C.id });
  say(`  A removes C -> ${err(removal.error)}`);
  const stillChats = await C.client.from('chat_messages').insert({ experience_id: E, author_id: C.id, body: 'S12 after removal' });
  say(`  C posts chat after removal -> ${err(stillChats.error)}`);
  const stillReads = await C.client.from('chat_messages').select('id').eq('experience_id', E);
  say(`  C reads chat after removal -> rows=${stillReads.data ? stillReads.data.length : 'null'} ${err(stillReads.error)}`);
  const stillJoinsItem = await C.client
    .from('itinerary_item_attendees')
    .insert({ itinerary_item_id: globalThis.__s6Item, user_id: C.id, status: 'accepted', invited_by: C.id });
  say(`  C joins an itinerary item after removal -> ${err(stillJoinsItem.error)}`);
  const stillComments = await C.client
    .from('comments')
    .insert({ experience_id: E, media_id: globalThis.__s10Media, author_id: C.id, body: 'S12 after removal' });
  say(`  C comments after removal -> ${err(stillComments.error)}`);
  const rejoin = await C.client.rpc('join_experience_by_token', { p_token: invite.token });
  say(`  C rejoins with the link they still hold -> ${err(rejoin.error)}`);
}

// =========================================================== SCENARIO 13 ====
// A revokes invite links while B is mid-join.
say('\n=== S13 · revoke invite links WHILE someone is joining ===');
{
  // C was removed above, so a rejoin is blocked by the removal record. Use a
  // second invite and B, who leaves first so the join is a real one.
  await B.client.rpc('remove_experience_member', { p_experience_id: E, p_user_id: B.id }); // self-leave: no record
  const { data: inv2 } = await A.client
    .from('experience_invites')
    .insert({ experience_id: E, created_by: A.id })
    .select('token')
    .single();
  const [revoke, join] = await Promise.all([
    A.client.from('experience_invites').delete().eq('experience_id', E),
    B.client.rpc('join_experience_by_token', { p_token: inv2.token }),
  ]);
  say(`  revoke -> ${err(revoke.error)}`);
  say(`  join   -> ${err(join.error)} ${join.data ?? ''}`);
  const { data: memberNow } = await A.client
    .from('experience_members')
    .select('user_id')
    .eq('experience_id', E)
    .eq('user_id', B.id);
  say(`  DB: B membership rows = ${memberNow.length}`);
  const { data: invitesLeft } = await A.client.from('experience_invites').select('token').eq('experience_id', E);
  say(`  DB: invite rows left = ${invitesLeft.length}`);
}

// =========================================================== SCENARIO 14 ====
// B is viewing an experience whose creator deletes it.
say('\n=== S14 · the creator deletes the trip while another member is reading ===');
{
  // Make sure B is a member again so the read is a legitimate one.
  const { data: inv3 } = await A.client
    .from('experience_invites')
    .insert({ experience_id: E, created_by: A.id })
    .select('token')
    .single();
  await B.client.rpc('join_experience_by_token', { p_token: inv3.token });

  const before = await B.client.from('chat_messages').select('id').eq('experience_id', E);
  say(`  B can read ${before.data.length} chat rows before the delete`);

  const del = await A.client.from('experiences').delete().eq('id', E);
  say(`  A deletes the experience -> ${err(del.error)}`);

  const readChat = await B.client.from('chat_messages').select('id').eq('experience_id', E);
  const readExp = await B.client.from('experiences').select('id, name').eq('id', E);
  const write = await B.client.from('chat_messages').insert({ experience_id: E, author_id: B.id, body: 'S14 ghost post' });
  const notif = await B.client.from('notifications').select('kind, body').order('created_at', { ascending: false }).limit(3);
  say(`  B reads chat  -> rows=${readChat.data ? readChat.data.length : 'null'} ${err(readChat.error)}`);
  say(`  B reads trip  -> rows=${readExp.data ? readExp.data.length : 'null'} ${err(readExp.error)}`);
  say(`  B posts chat  -> ${err(write.error)}`);
  say(`  B notifications (newest 3): ${notif.data ? notif.data.map((n) => `${n.kind}:${n.body?.slice(0, 48)}`).join(' | ') : err(notif.error)}`);
}

// ---------------------------------------------------------- teardown ------
say('\n=== teardown ===');
{
  const { data: gone } = await A.client.from('experiences').select('id').eq('id', E);
  say(`  lab experience rows remaining (re-read, not trusted): ${gone.length}`);
  const { data: orphanComments } = await A.client.from('comments').select('id').eq('experience_id', E);
  say(`  comments remaining: ${orphanComments ? orphanComments.length : 'unreadable'}`);
}

await A.client.auth.signOut();
await B.client.auth.signOut();
await C.client.auth.signOut();
say('\ndone.');
