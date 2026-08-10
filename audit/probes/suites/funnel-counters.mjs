// The invite funnel's counters (F-247), and the boundary that keeps them from
// being tracking.
//
// The whole design rests on there being nothing to correlate: a daily tally per
// event, with no user id, no session, no IP, no experience id, and not even a
// row per event. So the assertions come in two halves — the counts must
// actually move (or they are decoration), and the table must be unreachable
// from any client (or the "aggregate only" claim is doing no work).
//
// Reads the counters through the database rather than the API, because the
// table has RLS with zero policies by design: PostgREST serves it to nobody,
// which is the property under test.
//
// Run: node audit/probes/suites/funnel-counters.mjs

import { readFileSync } from 'node:fs';
import { randomUUID, randomBytes } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import pg from 'pg';

const DEV_PROJECT_REF = 'iyajwrexifaeqqnkepvy';
const DEV_URL = `https://${DEV_PROJECT_REF}.supabase.co`;
const DEV_PUBLISHABLE_KEY = 'sb_publishable_rEN6iJin-cezdCfn705_8A_Z5iXShzT';

if (process.env.SUPABASE_URL && !process.env.SUPABASE_URL.includes(DEV_PROJECT_REF)) {
  console.error('funnel-counters: SUPABASE_URL points somewhere that is not dev. Refusing to run.');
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

const fresh = () => createClient(DEV_URL, DEV_PUBLISHABLE_KEY, { auth: { persistSession: false } });

const pooler = new URL(readFileSync('supabase/.temp/pooler-url', 'utf8').trim());
const db = new pg.Client({
  host: pooler.hostname,
  port: 5432,
  user: decodeURIComponent(pooler.username),
  database: 'postgres',
  password: env.SUPABASE_DB_PASSWORD_DEV,
  ssl: { rejectUnauthorized: false },
});
await db.connect();

/** Every counter for today, as a plain object. */
async function counters() {
  const { rows } = await db.query(
    'select event, count from funnel_counters where day = current_date',
  );
  return Object.fromEntries(rows.map((r) => [r.event, Number(r.count)]));
}

const owner = fresh();
const signIn = await owner.auth.signInWithPassword({
  email: env.DEV_USER_1_EMAIL,
  password: env.DEV_USER_1_PASSWORD,
});
if (signIn.error) {
  console.error(`funnel-counters: could not sign in: ${signIn.error.message}`);
  process.exit(1);
}
const ownerId = signIn.data.user.id;
const anon = fresh();

console.log(`funnel-counters · dev (${DEV_PROJECT_REF})\n`);

const cleanup = { experienceId: null };

try {
  // ---- the table is not reachable from a client ---------------------------
  // Each of these distinguishes REFUSED from ABSENT. Against a database with
  // no such table they all passed trivially — "anon cannot read it" is true of
  // everything that does not exist, which is not what this suite is for.
  const missing = (error) => /schema cache|does not exist|Could not find/i.test(error?.message ?? '');

  const anonRead = await anon.from('funnel_counters').select('event').limit(1);
  check(
    'anon cannot read the counters',
    !missing(anonRead.error) && (anonRead.data ?? []).length === 0,
    missing(anonRead.error) ? `VACUOUS — ${anonRead.error.message}` : 'RLS with zero policies: empty, no error',
  );

  const userRead = await owner.from('funnel_counters').select('event').limit(1);
  check(
    'a signed-in user cannot read them either',
    !missing(userRead.error) && (userRead.data ?? []).length === 0,
    missing(userRead.error) ? `VACUOUS — ${userRead.error.message}` : 'empty',
  );

  const anonBump = await anon.rpc('bump_funnel_counter', { p_event: 'invite_preview_valid' });
  check(
    'anon cannot bump a counter',
    !!anonBump.error && !missing(anonBump.error),
    missing(anonBump.error) ? `VACUOUS — ${anonBump.error.message}` : anonBump.error?.message ?? 'BUMPED',
  );

  const userBump = await owner.rpc('bump_funnel_counter', { p_event: 'invite_preview_valid' });
  check(
    'a signed-in user cannot bump one',
    !!userBump.error && !missing(userBump.error),
    missing(userBump.error) ? `VACUOUS — ${userBump.error.message}` : userBump.error?.message ?? 'BUMPED',
  );

  // ---- the counts actually move -------------------------------------------
  const { data: experience, error: createError } = await owner
    .from('experiences')
    .insert({
      name: '[e2e] funnel counters',
      location: 'Test',
      start_date: '2026-09-01',
      end_date: '2026-09-03',
      created_by: ownerId,
    })
    .select('id')
    .single();
  if (createError) throw new Error(`create experience: ${createError.message}`);
  cleanup.experienceId = experience.id;

  const { data: invite } = await owner
    .from('experience_invites')
    .insert({ experience_id: experience.id, created_by: ownerId })
    .select('token')
    .single();
  const { data: stale } = await owner
    .from('experience_invites')
    .insert({
      experience_id: experience.id,
      created_by: ownerId,
      token: randomBytes(16).toString('hex'),
      expires_at: '2020-01-01T00:00:00Z',
    })
    .select('token')
    .single();

  const before = await counters();

  await anon.rpc('preview_experience_invite', { p_token: invite.token });
  const afterValid = await counters();
  check(
    'previewing a valid invite counts it',
    (afterValid.invite_preview_valid ?? 0) === (before.invite_preview_valid ?? 0) + 1,
    `${before.invite_preview_valid ?? 0} -> ${afterValid.invite_preview_valid ?? 0}`,
  );
  // The three branches tell very different stories about a link, so a single
  // "preview" counter would have hidden the one that matters.
  check(
    '…and counts nothing else',
    (afterValid.invite_preview_expired ?? 0) === (before.invite_preview_expired ?? 0) &&
      (afterValid.invite_preview_invalid ?? 0) === (before.invite_preview_invalid ?? 0) &&
      (afterValid.invite_join ?? 0) === (before.invite_join ?? 0),
    'only the valid-preview counter moved',
  );

  await anon.rpc('preview_experience_invite', { p_token: stale.token });
  await anon.rpc('preview_experience_invite', { p_token: randomUUID().replace(/-/g, '') });
  const afterDead = await counters();
  check(
    'expired and unknown links are counted separately',
    (afterDead.invite_preview_expired ?? 0) === (afterValid.invite_preview_expired ?? 0) + 1 &&
      (afterDead.invite_preview_invalid ?? 0) === (afterValid.invite_preview_invalid ?? 0) + 1,
    'a dead link is a different signal from a live one',
  );

  // Joining is the other end of the funnel, and it already had a definer
  // function to count inside.
  const joiner = fresh();
  const joinAuth = await joiner.auth.signInWithPassword({
    email: env.DEV_USER_2_EMAIL,
    password: env.DEV_USER_2_PASSWORD,
  });
  if (joinAuth.error) throw new Error(`joiner sign-in: ${joinAuth.error.message}`);
  await joiner.rpc('join_experience_by_token', { p_token: invite.token });
  const afterJoin = await counters();
  check(
    'joining through a link counts it',
    (afterJoin.invite_join ?? 0) === (afterDead.invite_join ?? 0) + 1,
    `${afterDead.invite_join ?? 0} -> ${afterJoin.invite_join ?? 0}`,
  );
  await joiner.auth.signOut();

  // ---- the vocabulary is closed -------------------------------------------
  // A metrics system's real failure mode is a typo creating a counter nobody
  // reads, which looks identical to "the thing never happened".
  let refused = false;
  try {
    await db.query("select bump_funnel_counter('invite_preveiw_valid')");
  } catch (error) {
    refused = /funnel_counters_event_known|violates check constraint/i.test(error.message);
  }
  check('an invented event name is refused', refused, 'the vocabulary is a constraint, not a convention');

  // ---- and there is nothing personal in there ------------------------------
  const { rows: columns } = await db.query(
    "select column_name from information_schema.columns where table_name = 'funnel_counters' order by column_name",
  );
  const names = columns.map((c) => c.column_name);
  check(
    'the table holds only a day, an event and a count',
    JSON.stringify(names) === JSON.stringify(['count', 'day', 'event']),
    names.join(', ') + ' — nothing to correlate, because nothing was collected',
  );
} finally {
  if (cleanup.experienceId) {
    await owner.from('experiences').delete().eq('id', cleanup.experienceId);
    const { data: left } = await owner.from('experiences').select('id').eq('id', cleanup.experienceId);
    check('cleanup: probe experience removed', (left ?? []).length === 0, `${(left ?? []).length} left`);
  }
  await owner.auth.signOut();
  await db.end();
  console.log(`\n${passed} passed, ${failed} failed of ${passed + failed}`);
  process.exit(failed > 0 ? 1 : 0);
}
