// Travel plans ("Getting there"): the privacy clause and the write
// boundaries, executed with two real accounts.
//
// Dev only, standalone. The one property that makes this feature safe to
// ship is that `shared = false` is a DATABASE fact: the select policy hides
// an unshared plan from everyone but its owner. A client courtesy would
// satisfy every component spec and still leak — so the invisibility is
// asserted here as the second account, against the real policies.
//
// A PostgREST update/delete RLS-filtered to zero rows still answers 204, so
// every denial below is proven by re-reading as the owner.
//
// Run: node audit/probes/suites/travel-plans-e2e.mjs
// (standalone, not through audit-probe.mjs: that harness signs in one user.)

import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const DEV_PROJECT_REF = 'iyajwrexifaeqqnkepvy';
const DEV_URL = `https://${DEV_PROJECT_REF}.supabase.co`;
const DEV_PUBLISHABLE_KEY = 'sb_publishable_rEN6iJin-cezdCfn705_8A_Z5iXShzT';

if (process.env.SUPABASE_URL && !process.env.SUPABASE_URL.includes(DEV_PROJECT_REF)) {
  console.error('travel-plans-e2e: SUPABASE_URL points somewhere that is not dev. Refusing to run.');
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
  if (ok) {
    passed++;
    console.log(`PASS  ${name}${detail ? ` — ${detail}` : ''}`);
  } else {
    failed++;
    console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

async function signIn(n) {
  const email = env[`DEV_USER_${n}_EMAIL`];
  const password = env[`DEV_USER_${n}_PASSWORD`];
  if (!email || !password) {
    console.error(`travel-plans-e2e: DEV_USER_${n}_EMAIL/PASSWORD missing from .env.audit`);
    process.exit(1);
  }
  const client = createClient(DEV_URL, DEV_PUBLISHABLE_KEY, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) {
    console.error(`travel-plans-e2e: ${email} could not sign in: ${error.message}`);
    process.exit(1);
  }
  return { client, id: data.user.id, email };
}

const u1 = await signIn(1);
const u2 = await signIn(2);
// The third account exists for the seat BOUND: proving 'No seats left' needs
// one rider holding the only seat and a different rider refused.
const u3 = await signIn(3);

// A THROWAWAY trip, never the seeded one: the share trigger posts author-less
// chat system lines that no client path can delete (delete_chat_message
// refuses null authors by design), so the probe's artifacts must all die with
// the trip's own cascade at cleanup.
const friendshipIds = [];
async function admit(guest) {
  await u1.client.from('friendships').delete().or(`user_id_1.eq.${guest.id},user_id_2.eq.${guest.id}`);
  const { data: friendship, error: friendError } = await u1.client
    .from('friendships')
    .insert({ user_id_1: u1.id, user_id_2: guest.id, requested_by: u1.id })
    .select('id')
    .single();
  if (friendError) throw new Error('befriend: ' + friendError.message);
  friendshipIds.push(friendship.id);
  const { error: acceptFriend } = await guest.client.rpc('accept_friend_request', { p_friendship_id: friendship.id });
  if (acceptFriend) throw new Error('accept friend: ' + acceptFriend.message);
}

async function stageTrip() {
  const { data: experience, error } = await u1.client
    .from('experiences')
    .insert({ name: '[e2e] travel plans', start_date: '2026-08-08', end_date: '2026-08-13', created_by: u1.id })
    .select('id')
    .single();
  if (error) throw new Error('create experience: ' + error.message);

  for (const guest of [u2, u3]) {
    await admit(guest);
    const { data: invite, error: inviteError } = await u1.client
      .from('experience_member_invites')
      .insert({ experience_id: experience.id, invitee_id: guest.id, invited_by: u1.id })
      .select('id')
      .single();
    if (inviteError) throw new Error('invite: ' + inviteError.message);
    const { error: acceptError } = await guest.client.rpc('accept_experience_invite', { p_invite_id: invite.id });
    if (acceptError) throw new Error('accept invite: ' + acceptError.message);
  }
  return experience.id;
}

const experienceId = await stageTrip();

function flight(overrides = {}) {
  return {
    experience_id: experienceId,
    user_id: u1.id,
    kind: 'flight',
    direction: 'arrival',
    travel_date: '2026-08-08',
    flight_number: 'TP 100',
    airline: 'Probe Air',
    origin_code: 'SFO',
    origin_time: '09:05',
    dest_code: 'KIX',
    dest_time: '13:40',
    shared: true,
    ...overrides,
  };
}

const cleanupIds = [];

try {
  // ---- a shared plan is readable by another member -------------------------
  {
    const { data, error } = await u1.client.from('travel_plans').insert(flight()).select('id').single();
    check('a member can add their own shared plan', !error && !!data, error?.message ?? '');
    if (data) cleanupIds.push(data.id);

    const { data: seen } = await u2.client
      .from('travel_plans')
      .select('id, flight_number')
      .eq('experience_id', experienceId)
      .eq('user_id', u1.id);
    check('another member sees the shared plan', (seen ?? []).some((row) => row.id === data?.id));
  }

  // ---- the privacy clause: shared=false is invisible to everyone else ------
  {
    const { data, error } = await u1.client
      .from('travel_plans')
      .insert(flight({ direction: 'departure', travel_date: '2026-08-13', shared: false }))
      .select('id')
      .single();
    check('a private plan can be saved', !error && !!data, error?.message ?? '');
    if (data) cleanupIds.push(data.id);

    const { data: mine } = await u1.client.from('travel_plans').select('id').eq('id', data.id);
    check('the owner still reads their private plan', (mine ?? []).length === 1);

    const { data: theirs } = await u2.client.from('travel_plans').select('id').eq('id', data.id);
    check('ANOTHER MEMBER cannot see the private plan — the feature-defining clause', (theirs ?? []).length === 0);
  }

  // ---- one plan per member per direction per day ---------------------------
  {
    const { error } = await u1.client.from('travel_plans').insert(flight({ flight_number: 'TP 200' }));
    check('a second arrival plan for the same day is refused (23505)', error?.code === '23505', error?.code ?? 'inserted!');
  }

  // ---- write boundaries, proven by re-read ---------------------------------
  {
    const target = cleanupIds[0];
    const { error: forgeError } = await u2.client
      .from('travel_plans')
      .insert(flight({ user_id: u1.id, travel_date: '2026-08-09' }));
    check('a member cannot file a plan under someone else (42501)', forgeError?.code === '42501', forgeError?.code ?? 'inserted!');

    await u2.client.from('travel_plans').update({ flight_number: 'HACKED' }).eq('id', target);
    const { data: after } = await u1.client.from('travel_plans').select('flight_number').eq('id', target).single();
    check("another member's update silently changed nothing (re-read)", after?.flight_number === 'TP 100', after?.flight_number);

    await u2.client.from('travel_plans').delete().eq('id', target);
    const { data: still } = await u1.client.from('travel_plans').select('id').eq('id', target);
    check("another member's delete removed nothing (re-read)", (still ?? []).length === 1);
  }

  // ---- constraints ---------------------------------------------------------
  {
    const { error } = await u1.client
      .from('travel_plans')
      .insert(flight({ travel_date: '2026-08-10', origin_code: null }));
    check(
      'a flight without its route is refused by the named constraint',
      !!error && /travel_plans_flight_fields/.test(error.message ?? ''),
      error?.message ?? 'inserted!',
    );

    const { error: seatsError } = await u1.client
      .from('travel_plans')
      .insert(flight({ travel_date: '2026-08-10', seats_offered: 3 }));
    check(
      'seats on a flight are refused — seats are a driving thing',
      !!seatsError && /travel_plans_seats_driving_only/.test(seatsError.message ?? ''),
      seatsError?.message ?? 'inserted!',
    );
  }

  // ---- the share-time system line (the PR B surface, proven now) -----------
  {
    const planId = cleanupIds[0];
    const { data: lines } = await u1.client
      .from('chat_messages')
      .select('id, body, author_id, travel_plan_id')
      .eq('travel_plan_id', planId);
    check(
      'sharing wrote the author-less system line',
      (lines ?? []).length === 1 && lines[0].author_id === null && /flight was added to the itinerary/.test(lines[0].body ?? ''),
      lines?.[0]?.body ?? 'no line',
    );

    // The PRIVATE plan wrote nothing — the trigger honors the toggle.
    const { data: privateLines } = await u1.client
      .from('chat_messages')
      .select('id')
      .eq('travel_plan_id', cleanupIds[1]);
    check('the private plan posted NO system line', (privateLines ?? []).length === 0);
  }

  // ---- seats (PR C): the RPC's cross-row rules -----------------------------
  {
    const { data: ride, error } = await u1.client
      .from('travel_plans')
      .insert(flight({ kind: 'driving', travel_date: '2026-08-11', flight_number: null, airline: null, origin_code: null, origin_time: null, dest_code: null, dest_time: '14:00', arrive_place: 'the airport', seats_offered: 1 }))
      .select('id')
      .single();
    check('a drive can offer seats', !error && !!ride, error?.message ?? '');
    const rideId = ride?.id;

    const { error: driverError } = await u1.client.rpc('claim_travel_seat', { p_plan_id: rideId });
    check('the driver cannot claim their own seat', /You are the driver/.test(driverError?.message ?? ''), driverError?.message ?? 'claimed!');

    const { error: claimError } = await u2.client.rpc('claim_travel_seat', { p_plan_id: rideId });
    check('a member claims the open seat', !claimError, claimError?.message ?? '');

    const { data: claims } = await u2.client.from('travel_seat_claims').select('user_id').eq('plan_id', rideId);
    check('the claim is readable by members (one rider)', (claims ?? []).length === 1 && claims[0].user_id === u2.id);

    const { data: driverNotes } = await u1.client
      .from('notifications')
      .select('id, body')
      .eq('experience_id', experienceId)
      .eq('recipient_id', u1.id)
      .like('body', '%grabbed a seat%');
    check('the driver was notified of the rider', (driverNotes ?? []).length === 1, driverNotes?.[0]?.body ?? 'no notification');

    const { error: fullError } = await u3.client.rpc('claim_travel_seat', { p_plan_id: rideId });
    check("a second rider is refused — the seat BOUND ('No seats left')", /No seats left/.test(fullError?.message ?? ''), fullError?.message ?? 'claimed!');

    const { error: releaseError } = await u2.client.rpc('release_travel_seat', { p_plan_id: rideId });
    check('the rider can release the seat', !releaseError, releaseError?.message ?? '');
    const { error: reclaimError } = await u3.client.rpc('claim_travel_seat', { p_plan_id: rideId });
    check('a release frees the seat for someone else', !reclaimError, reclaimError?.message ?? '');
  }

  // ---- nudges (PR C): once per recipient per travel day, by ANYONE ---------
  {
    const { error } = await u1.client.rpc('nudge_travel_plans', {
      p_experience_id: experienceId,
      p_recipient_id: u2.id,
      p_travel_date: '2026-08-08',
    });
    check('a member can nudge an unshared member', !error, error?.message ?? '');

    const { data: nudgeNotes } = await u2.client
      .from('notifications')
      .select('id, body')
      .eq('experience_id', experienceId)
      .eq('recipient_id', u2.id)
      .like('body', '%share your travel plans%');
    check('the recipient was notified', (nudgeNotes ?? []).length === 1, nudgeNotes?.[0]?.body ?? 'no notification');

    const { error: dupError } = await u1.client.rpc('nudge_travel_plans', {
      p_experience_id: experienceId,
      p_recipient_id: u2.id,
      p_travel_date: '2026-08-08',
    });
    check("the same day is deduped ('Already nudged today')", /Already nudged today/.test(dupError?.message ?? ''), dupError?.message ?? 'sent!');

    // The dedupe is per RECIPIENT+day, not per actor: a different member's
    // nudge for the same day is refused too — the recipient hears it once.
    const { error: otherActorError } = await u3.client.rpc('nudge_travel_plans', {
      p_experience_id: experienceId,
      p_recipient_id: u2.id,
      p_travel_date: '2026-08-08',
    });
    check("anyone's nudge counts — a second actor is deduped too", /Already nudged today/.test(otherActorError?.message ?? ''), otherActorError?.message ?? 'sent!');

    const { error: selfError } = await u2.client.rpc('nudge_travel_plans', {
      p_experience_id: experienceId,
      p_recipient_id: u2.id,
      p_travel_date: '2026-08-09',
    });
    check('a self-nudge is refused', /cannot nudge yourself/.test(selfError?.message ?? ''), selfError?.message ?? 'sent!');

    const { data: nudgeRows } = await u3.client
      .from('travel_nudges')
      .select('recipient_id, travel_date')
      .eq('experience_id', experienceId);
    check('members can read who was nudged (the button settles from this)', (nudgeRows ?? []).length === 1 && nudgeRows[0].recipient_id === u2.id);
  }

  // ---- a non-member gets nothing -------------------------------------------
  {
    const { data: solo } = await u1.client
      .from('experiences')
      .insert({ name: 'TP_PROBE solo', created_by: u1.id, start_date: '2026-09-01', end_date: '2026-09-02' })
      .select('id')
      .single();
    if (solo) {
      const { data: planRow } = await u1.client
        .from('travel_plans')
        .insert(flight({ experience_id: solo.id, travel_date: '2026-09-01' }))
        .select('id')
        .single();
      const { data: outsider } = await u2.client.from('travel_plans').select('id').eq('experience_id', solo.id);
      check('a non-member sees nothing, shared or not', (outsider ?? []).length === 0, `rows=${outsider?.length}`);
      const { error: outsiderInsert } = await u2.client
        .from('travel_plans')
        .insert(flight({ experience_id: solo.id, user_id: u2.id, travel_date: '2026-09-01' }));
      check('a non-member cannot add a plan (42501)', outsiderInsert?.code === '42501', outsiderInsert?.code ?? 'inserted!');
      await u1.client.from('experiences').delete().eq('id', solo.id);
      const { data: cascaded } = await u1.client.from('travel_plans').select('id').eq('id', planRow?.id ?? '');
      check('deleting the trip cascades its plans away', (cascaded ?? []).length === 0);
    }
  }
} finally {
  // Deleting the trip cascades plans, claims and its chat with it — verified
  // by re-read as the probes directory's founding lesson requires.
  await u1.client.from('experiences').delete().eq('id', experienceId);
  const { data: leftoverTrip } = await u1.client.from('experiences').select('id').eq('id', experienceId);
  if (leftoverTrip?.length) {
    console.log('CLEANUP WARNING: the probe trip survived deletion');
    failed++;
  }
  for (const id of friendshipIds) {
    await u1.client.from('friendships').delete().eq('id', id);
  }
  await u1.client.auth.signOut();
  await u2.client.auth.signOut();
  await u3.client.auth.signOut();
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
