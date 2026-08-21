// The itinerary calendar feed: a public function whose only credential is the
// URL, executed end to end.
//
// Dev only, standalone. This is the FIRST function in the project deployed
// with JWT verification OFF, so the boundary the other suites take from the
// gateway ("no valid JWT, no entry") does not exist here — everything rests on
// the token lookup and the per-fetch membership re-check inside the function,
// and this suite is what proves those by calling the real deployed endpoint
// with plain fetch() and NO Authorization header, exactly as Google's poller
// will.
//
// The scope assertion matters as much as the refusals: the feed must carry
// the events its owner ATTENDS and nothing else — not the trip's whole
// itinerary, and never another member's private items.
//
// Run: node audit/probes/suites/itinerary-feed-e2e.mjs
// (standalone, not through audit-probe.mjs: that harness signs in one user.)

import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const DEV_PROJECT_REF = 'iyajwrexifaeqqnkepvy';
const DEV_URL = `https://${DEV_PROJECT_REF}.supabase.co`;
const DEV_PUBLISHABLE_KEY = 'sb_publishable_rEN6iJin-cezdCfn705_8A_Z5iXShzT';
const FEED_URL = `${DEV_URL}/functions/v1/itinerary-feed`;

if (process.env.SUPABASE_URL && !process.env.SUPABASE_URL.includes(DEV_PROJECT_REF)) {
  console.error('itinerary-feed-e2e: SUPABASE_URL points somewhere that is not dev. Refusing to run.');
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
    console.error(`itinerary-feed-e2e: DEV_USER_${n}_EMAIL/PASSWORD missing from .env.audit`);
    process.exit(1);
  }
  const client = createClient(DEV_URL, DEV_PUBLISHABLE_KEY, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) {
    console.error(`itinerary-feed-e2e: ${email} could not sign in: ${error.message}`);
    process.exit(1);
  }
  return { client, id: data.user.id, email };
}

/** Anonymous, header-free — the calendar poller's exact posture. */
async function fetchFeed(token) {
  const response = await fetch(`${FEED_URL}?token=${token}`);
  return { status: response.status, body: await response.text(), type: response.headers.get('content-type') ?? '' };
}

const u1 = await signIn(1); // the feed's owner
const u2 = await signIn(2); // another member of the seeded trip

// The seeded Kyoto trip: both dev users are members via seed.sql.
const { data: trips } = await u1.client.from('experiences').select('id, name').ilike('name', '%Kyoto%').limit(1);
if (!trips?.length) {
  console.error('itinerary-feed-e2e: seeded Kyoto experience not found');
  process.exit(1);
}
const experienceId = trips[0].id;

const probeItems = [];

async function addItem(client, title, isPrivate = false) {
  const { data: me } = await client.auth.getUser();
  const { data, error } = await client
    .from('itinerary_items')
    .insert({
      experience_id: experienceId,
      created_by: me.user.id,
      title,
      item_date: '2026-08-12',
      start_time: '09:00',
      end_time: '10:00',
      is_private: isPrivate,
    })
    .select('id')
    .single();
  if (error) {
    console.error(`itinerary-feed-e2e: could not stage "${title}": ${error.message}`);
    process.exit(1);
  }
  probeItems.push({ client, id: data.id });
  return data.id;
}

try {
  // ---- staging: three items with three different relationships to u1 ------
  // Creating an item auto-accepts the creator (the on-insert trigger), so
  // "u1 attends" falls out of authorship here; u2's items are ones u1 does
  // NOT attend.
  const attendedId = await addItem(u1.client, 'FEED_PROBE attended');
  const notAttendedId = await addItem(u2.client, 'FEED_PROBE someone elses');
  const privateOtherId = await addItem(u2.client, 'FEED_PROBE private of u2', true);

  // ---- minting ------------------------------------------------------------
  const { data: token, error: mintError } = await u1.client.rpc('itinerary_feed_token', {
    p_experience_id: experienceId,
  });
  check('a member can mint a feed token', !mintError && !!token, mintError?.message ?? '');
  check('the token is the 128-bit shape the function demands', /^[0-9a-f]{32}$/.test(token ?? ''));

  const { data: tokenAgain } = await u1.client.rpc('itinerary_feed_token', { p_experience_id: experienceId });
  check('minting twice returns the SAME token (get-or-create)', tokenAgain === token);

  // The RPC path is the only client path: the table itself must be dark.
  {
    const { data, error } = await u1.client.from('itinerary_feed_tokens').select('token');
    check(
      'the token table refuses direct client reads (42501)',
      error?.code === '42501' || (Array.isArray(data) && data.length === 0 && !!error),
      error ? error.code : `SUCCEEDED rows=${data?.length}`,
    );
  }

  // ---- the feed, fetched as the poller ------------------------------------
  {
    const feed = await fetchFeed(token);
    check('a valid token answers 200 with text/calendar, no auth header', feed.status === 200 && feed.type.includes('text/calendar'), `status=${feed.status} type=${feed.type}`);
    check('the feed carries the attended event', feed.body.includes('FEED_PROBE attended'));
    check('the feed omits an event its owner is not attending', !feed.body.includes('someone elses'));
    check("the feed omits another member's private item", !feed.body.includes('private of u2'));
    check('events are floating local times (no Z on DTSTART)', /DTSTART:\d{8}T\d{6}\r\n/.test(feed.body));
    check('the calendar is named after the trip', feed.body.includes('X-WR-CALNAME:'));
  }

  // ---- refusals -----------------------------------------------------------
  {
    const bogus = await fetchFeed('0'.repeat(32));
    const malformed = await fetchFeed('not-a-token');
    check('an unknown token answers 404', bogus.status === 404, `status=${bogus.status}`);
    check('a malformed token answers 404, identically', malformed.status === 404, `status=${malformed.status}`);
  }

  // ---- rotation is revocation ---------------------------------------------
  {
    const { data: rotated, error } = await u1.client.rpc('rotate_itinerary_feed_token', {
      p_experience_id: experienceId,
    });
    check('rotation returns a NEW token', !error && rotated && rotated !== token, error?.message ?? '');

    const old = await fetchFeed(token);
    const fresh = await fetchFeed(rotated);
    check('the old token is dead the moment rotation returns', old.status === 404, `status=${old.status}`);
    check('the new token serves the same feed', fresh.status === 200 && fresh.body.includes('FEED_PROBE attended'), `status=${fresh.status}`);
  }

  // ---- a non-member cannot mint -------------------------------------------
  {
    // dev user 3 is a member of the seeded trip too, so stage a fresh trip
    // u2 is NOT in: u1's own solo probe trip.
    const { data: solo, error: soloError } = await u1.client
      .from('experiences')
      .insert({ name: 'FEED_PROBE solo trip', created_by: u1.id, start_date: '2026-09-01', end_date: '2026-09-02' })
      .select('id')
      .single();
    if (soloError) {
      check('could stage a solo trip for the non-member case', false, soloError.message);
    } else {
      const { error } = await u2.client.rpc('itinerary_feed_token', { p_experience_id: solo.id });
      check('a non-member is refused a token for that trip', !!error, error ? error.message : 'minted!');

      // Membership is re-checked per fetch: mint as u1, then delete the trip —
      // cascade removes membership AND the token row, and the URL dies.
      const { data: soloToken } = await u1.client.rpc('itinerary_feed_token', { p_experience_id: solo.id });
      const live = await fetchFeed(soloToken);
      await u1.client.from('experiences').delete().eq('id', solo.id);
      const dead = await fetchFeed(soloToken);
      check('the solo-trip feed worked while the trip existed', live.status === 200, `status=${live.status}`);
      check('deleting the trip kills its feed URL', dead.status === 404, `status=${dead.status}`);
    }
  }
} finally {
  // ---- cleanup, verified by re-read (the probes directory's founding lesson)
  for (const item of probeItems) {
    await item.client.from('itinerary_items').delete().eq('id', item.id);
  }
  const { data: leftovers } = await u1.client
    .from('itinerary_items')
    .select('id, title')
    .eq('experience_id', experienceId)
    .ilike('title', 'FEED_PROBE%');
  if (leftovers?.length) {
    console.log(`CLEANUP WARNING: ${leftovers.length} probe item(s) left behind`);
    failed++;
  }
  await u1.client.auth.signOut();
  await u2.client.auth.signOut();
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
