#!/usr/bin/env node
// Seed (or refresh) the demo account and its world on ONE project.
//
//   npm run demo:seed -- --project dev
//   npm run demo:seed -- --project production --i-mean-it
//
// ## What this is
//
// Demo mode (MZ-41) signs a portfolio visitor in AS a fictional person — Alex
// Rivera — with fictional friends and seeded trips. This script is the only
// thing that writes any of that. It is owner-run, per project, and idempotent:
// re-running it destroys and recreates the demo world (the cast keeps their
// ids), which is also how the content is refreshed — every date is relative to
// the run, so "upcoming" stays upcoming for as long as someone re-runs it.
//
// ## Why it may write to production, when nothing else here does
//
// The audit probes are dev-only and `db:seed` hard-refuses a non-dev link,
// both for the same reason: convenience must not normalise production writes.
// This script is the deliberate exception — the demo LIVES on production, and
// there is no other way to put it there. So it pays for the exception:
// production needs `--i-mean-it`, a backup younger than an hour (it asks the
// database, via hours_since_last_backup()), and every destructive step is
// scoped to rows owned by the demo accounts and re-read afterwards.
//
// ## How the writes get past the read-only boundary
//
// deny_demo_writes keys on auth.uid(). This script uses the service role,
// which has none — so it passes without any bypass. It does NOT set the
// `trippy.demo_seeding` GUC; that exists for a future SQL-side job.
//
// ## Photos
//
// picsum.photos at FIXED ids (deterministic re-runs) — Unsplash photographs
// under the Unsplash licence — downloaded here and uploaded into OUR media
// bucket. The client never fetches from picsum; that host is banned from
// src/ and the CSP by no-placeholder-origins.test.mjs, and this script does
// not change that. Avatars are DiceBear "notionists" (CC0), same treatment.
//
// The cast's real auth users are created through the admin API (the only way
// that survives GoTrue's expectations; supabase/seed.sql says why SQL cannot),
// with random passwords that are never printed and, for everyone but Alex, a
// ban that outlives us — so nobody can sign in as a friend by any path.

import { readFileSync } from 'node:fs';
import { randomBytes, randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

// ---------------------------------------------------------------------------
// Target
// ---------------------------------------------------------------------------

const PROJECTS = {
  dev: { ref: 'iyajwrexifaeqqnkepvy', keyVar: 'SUPABASE_SERVICE_ROLE_DEV' },
  production: { ref: 'mbbgexgpxcljjukjkgav', keyVar: 'SUPABASE_SERVICE_ROLE_PROD' },
};

const args = process.argv.slice(2);
const projectName = args[args.indexOf('--project') + 1];
const project = PROJECTS[projectName];
if (!project || !args.includes('--project')) {
  console.error('usage: npm run demo:seed -- --project dev | --project production --i-mean-it');
  process.exit(1);
}
if (projectName === 'production' && !args.includes('--i-mean-it')) {
  console.error('demo:seed: production needs --i-mean-it. This DESTROYS and recreates the demo world there.');
  process.exit(1);
}

const env = {};
for (const line of readFileSync('.env.audit', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z_0-9]+)\s*=\s*(.*?)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
}
const serviceKey = env[project.keyVar];
if (!serviceKey) {
  console.error(`demo:seed: ${project.keyVar} missing from .env.audit (node scripts/whereami.mjs lists what this machine has).`);
  process.exit(1);
}

const URL_BASE = `https://${project.ref}.supabase.co`;
const admin = createClient(URL_BASE, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

console.log(`demo:seed · ${projectName} (${project.ref})`);

if (projectName === 'production') {
  const { data: hours, error } = await admin.rpc('hours_since_last_backup');
  if (error || hours === null || hours === undefined || Number(hours) > 1) {
    console.error(
      `demo:seed: refusing production without a backup younger than an hour ` +
        `(hours_since_last_backup = ${error ? error.message : hours}). Run npm run db:backup first.`,
    );
    process.exit(1);
  }
  console.log(`  last backup ${Number(hours).toFixed(2)}h ago — proceeding`);
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const RUN = Date.now();
const DAY = 86_400_000;
/** YYYY-MM-DD, `n` days from today (local date). */
function day(n) {
  const d = new Date(RUN + n * DAY);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
/** ISO timestamp `n` days from now at HH:MM local. */
function at(n, hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  const d = new Date(RUN + n * DAY);
  d.setHours(h, m, 0, 0);
  return d.toISOString();
}

function fail(step, error) {
  console.error(`demo:seed: ${step}: ${error?.message ?? error}`);
  process.exit(1);
}

async function insert(table, rows) {
  const { data, error } = await admin.from(table).insert(rows).select();
  if (error) fail(`insert ${table}`, error);
  return data;
}

async function fetchBytes(url) {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`${url} → ${res.status}`);
  return { bytes: new Uint8Array(await res.arrayBuffer()), type: res.headers.get('content-type') ?? 'application/octet-stream' };
}

async function upload(bucket, path, url, contentType) {
  const { bytes } = await fetchBytes(url);
  const { error } = await admin.storage.from(bucket).upload(path, bytes, { contentType, upsert: true });
  if (error) fail(`upload ${bucket}/${path}`, error);
  return bytes.length;
}

// ---------------------------------------------------------------------------
// 1. The cast
// ---------------------------------------------------------------------------

const CAST = [
  { key: 'alex', role: 'protagonist', email: 'demo@itrippy.local', first: 'Alex', last: 'Rivera' },
  { key: 'maya', role: 'cast', email: 'maya.demo@itrippy.local', first: 'Maya', last: 'Chen' },
  { key: 'jordan', role: 'cast', email: 'jordan.demo@itrippy.local', first: 'Jordan', last: 'Okafor' },
  { key: 'priya', role: 'cast', email: 'priya.demo@itrippy.local', first: 'Priya', last: 'Nair' },
  { key: 'sam', role: 'cast', email: 'sam.demo@itrippy.local', first: 'Sam', last: 'Delgado' },
  { key: 'leo', role: 'cast', email: 'leo.demo@itrippy.local', first: 'Leo', last: 'Park' },
  { key: 'nina', role: 'cast', email: 'nina.demo@itrippy.local', first: 'Nina', last: 'Alvarez' },
];
const U = {}; // key → user id

{
  const { data: listed, error } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
  if (error) fail('listUsers', error);
  const byEmail = new Map(listed.users.map((u) => [u.email?.toLowerCase(), u]));

  for (const member of CAST) {
    let user = byEmail.get(member.email);
    if (!user) {
      const { data, error: createError } = await admin.auth.admin.createUser({
        email: member.email,
        password: randomBytes(30).toString('base64url'),
        email_confirm: true,
        user_metadata: { display_name: `${member.first} ${member.last}`, first_name: member.first, last_name: member.last },
      });
      if (createError) fail(`createUser ${member.email}`, createError);
      user = data.user;
      console.log(`  created ${member.email}`);
    }
    U[member.key] = user.id;
    // The cast can never sign in by any path — password, reset link, OTP —
    // while still rendering in rosters. Alex must be able to.
    const { error: banError } = await admin.auth.admin.updateUserById(user.id, {
      ban_duration: member.role === 'cast' ? '876000h' : 'none',
    });
    if (banError) fail(`ban ${member.email}`, banError);
  }

  const { error: regError } = await admin
    .from('demo_accounts')
    .upsert(CAST.map((m) => ({ user_id: U[m.key], role: m.role })), { onConflict: 'user_id' });
  if (regError) fail('demo_accounts upsert', regError);
  console.log(`  ${CAST.length} demo accounts registered (Alex + ${CAST.length - 1} cast, cast banned)`);
}

const ids = CAST.map((m) => U[m.key]);
const inList = `(${ids.join(',')})`;

// ---------------------------------------------------------------------------
// 2. Reset — everything the demo accounts own, then re-read
// ---------------------------------------------------------------------------

{
  const { data: old, error } = await admin.from('experiences').select('id').in('created_by', ids);
  if (error) fail('list old experiences', error);
  for (const { id } of old ?? []) {
    // SQL cannot delete storage objects (storage.protect_delete); the API can.
    const { data: objects } = await admin.storage.from('media').list(id, { limit: 1000 });
    const paths = (objects ?? []).map((o) => `${id}/${o.name}`);
    if (paths.length > 0) {
      const { error: rmError } = await admin.storage.from('media').remove(paths);
      if (rmError) fail(`remove media for ${id}`, rmError);
    }
  }
  const { error: delError } = await admin.from('experiences').delete().in('created_by', ids);
  if (delError) fail('delete old experiences', delError);
  await admin.from('friendships').delete().or(`user_id_1.in.${inList},user_id_2.in.${inList}`);
  await admin.from('notifications').delete().in('recipient_id', ids);
  await admin.from('experience_member_invites').delete().in('invitee_id', ids);

  const { count } = await admin.from('experiences').select('id', { count: 'exact', head: true }).in('created_by', ids);
  if (count !== 0) fail('reset re-read', `${count} demo experiences still present`);
  console.log(`  reset: ${old?.length ?? 0} old experience(s) and their media removed (re-read: 0 left)`);
}

// ---------------------------------------------------------------------------
// 3. Profiles: avatars and Alex's theme
// ---------------------------------------------------------------------------

for (const member of CAST) {
  const path = `${U[member.key]}/avatar`;
  await upload('avatars', path, `https://api.dicebear.com/9.x/notionists/png?seed=${member.first}&size=256`, 'image/png');
  const { data: { publicUrl } } = admin.storage.from('avatars').getPublicUrl(path);
  const patch = { avatar_url: `${publicUrl}?t=${RUN}` };
  if (member.role === 'protagonist') patch.theme_preference = 'trippy';
  const { error } = await admin.from('profiles').update(patch).eq('id', U[member.key]);
  if (error) fail(`profile ${member.key}`, error);
}
console.log('  avatars uploaded, Alex on the trippy theme');

// ---------------------------------------------------------------------------
// 4. Friends: everyone knows everyone; Nina has asked and Alex has not answered
// ---------------------------------------------------------------------------

{
  const core = ['alex', 'maya', 'jordan', 'priya', 'sam', 'leo'];
  const rows = [];
  for (let i = 0; i < core.length; i++) {
    for (let j = i + 1; j < core.length; j++) {
      rows.push({
        user_id_1: U[core[i]], user_id_2: U[core[j]], status: 'accepted', requested_by: U[core[i]],
        created_at: at(-400 + i * 7 + j, '12:00'), responded_at: at(-399 + i * 7 + j, '09:00'),
      });
    }
  }
  rows.push({ user_id_1: U.nina, user_id_2: U.alex, status: 'pending', requested_by: U.nina, created_at: at(-2, '19:40') });
  await insert('friendships', rows);
  console.log(`  ${rows.length} friendships (1 pending, from Nina)`);
}

// ---------------------------------------------------------------------------
// 5. Experiences
// ---------------------------------------------------------------------------

async function experience(row, members) {
  const [exp] = await insert('experiences', [row]);
  // on_experience_created made the creator the owner; the rest join directly.
  await insert(
    'experience_members',
    members.map((key, i) => ({ experience_id: exp.id, user_id: U[key], role: 'member', joined_at: at(-1, `0${(i % 9) + 1}:15`) })),
  );
  return exp.id;
}

// --- Tahoe Ski Weekend (past, Alex owns, everyone came) ----------------------
const T = -92; // trip start, days from now
const tahoe = await experience(
  {
    name: 'Tahoe Ski Weekend', location: 'South Lake Tahoe, CA', latitude: 38.9399, longitude: -119.9772,
    start_date: day(T), end_date: day(T + 2), created_by: U.alex, created_at: at(T - 40, '20:12'),
    description: 'Three days at the cabin. Heavenly on Saturday, hot tub every night, Priya on sunrise duty.',
  },
  ['maya', 'jordan', 'priya', 'sam', 'leo'],
);

// --- Maya & Jordan's Wedding (upcoming, Maya owns) --------------------------
const W = 42;
const wedding = await experience(
  {
    name: "Maya & Jordan's Wedding", location: 'Sonoma, CA', latitude: 38.291, longitude: -122.458,
    start_date: day(W), end_date: day(W + 2), created_by: U.maya, created_at: at(-60, '11:03'),
    description: 'Rehearsal dinner Friday, vineyard ceremony Saturday, farewell brunch Sunday. Rooms are blocked at the inn under "Chen–Okafor".',
  },
  ['alex', 'jordan', 'priya', 'sam', 'leo'],
);

// --- Friendsgiving 2026 (upcoming, Alex owns, no Leo) -----------------------
const F = 70;
const friendsgiving = await experience(
  {
    name: 'Friendsgiving 2026', location: 'Oakland, CA', latitude: 37.8044, longitude: -122.2712,
    start_date: day(F), end_date: day(F), created_by: U.alex, created_at: at(-9, '21:30'),
    description: "Alex's place, 2pm onward. Bring one dish and one opinion about cranberry sauce.",
  },
  ['maya', 'jordan', 'priya', 'sam'],
);

// --- Cabo Long Weekend (past, Sam owns, four of us, fully settled) ----------
const C = -214;
const cabo = await experience(
  {
    name: 'Cabo Long Weekend', location: 'Cabo San Lucas, Mexico', latitude: 22.8905, longitude: -109.9167,
    start_date: day(C), end_date: day(C + 3), created_by: U.sam, created_at: at(C - 55, '13:45'),
    description: 'Four days, one villa, zero plans except the sunset cruise.',
  },
  ['alex', 'maya', 'jordan'],
);

// --- Sam's 30th in Austin (upcoming, Alex is INVITED, not a member) ---------
const A = 120;
const austin = await experience(
  {
    name: "Sam's 30th in Austin", location: 'Austin, TX', latitude: 30.2672, longitude: -97.7431,
    start_date: day(A), end_date: day(A + 2), created_by: U.sam, created_at: at(-3, '17:20'),
    description: 'Barbecue, live music, and a very long Saturday.',
  },
  ['priya', 'leo'],
);
await insert('experience_member_invites', [{ experience_id: austin, invitee_id: U.alex, invited_by: U.sam, created_at: at(-3, '17:25') }]);
console.log('  5 experiences (Alex owns 2, member of 2, invited to 1)');

// ---------------------------------------------------------------------------
// 6. Photos — into OUR bucket, with real dates
// ---------------------------------------------------------------------------

async function photos(experienceId, specs) {
  const rows = [];
  let bytes = 0;
  for (const spec of specs) {
    const id = randomUUID();
    const full = `${experienceId}/${id}.jpg`;
    const thumb = `${experienceId}/${id}.thumb.jpg`;
    bytes += await upload('media', full, `https://picsum.photos/id/${spec.picsum}/1600/1067`, 'image/jpeg');
    bytes += await upload('media', thumb, `https://picsum.photos/id/${spec.picsum}/400/267`, 'image/jpeg');
    rows.push({
      experience_id: experienceId, uploaded_by: U[spec.by], storage_path: full, thumb_path: thumb, media_type: 'photo',
      caption: spec.caption ?? null, taken_at: spec.takenAt, width: 1600, height: 1067, created_at: spec.takenAt,
    });
  }
  const inserted = await insert('media', rows);
  console.log(`  ${inserted.length} photos (${(bytes / 1024 / 1024).toFixed(1)} MB) for ${experienceId.slice(0, 8)}…`);
  return inserted;
}

const tahoePhotos = await photos(tahoe, [
  { picsum: 29, by: 'alex', takenAt: at(T, '13:10'), caption: 'Made it. Lake is unreal today.' },
  { picsum: 28, by: 'priya', takenAt: at(T, '14:02') },
  { picsum: 18, by: 'maya', takenAt: at(T, '16:45'), caption: 'Cabin vibes' },
  { picsum: 17, by: 'jordan', takenAt: at(T + 1, '09:31'), caption: 'First chair 😤' },
  { picsum: 10, by: 'sam', takenAt: at(T + 1, '11:15') },
  { picsum: 15, by: 'alex', takenAt: at(T + 1, '12:40'), caption: 'Leo found the only powder left' },
  { picsum: 11, by: 'leo', takenAt: at(T + 1, '15:58') },
  { picsum: 14, by: 'maya', takenAt: at(T + 1, '19:20'), caption: 'Taco night. Jordan made the salsa, don’t let him tell you otherwise.' },
  { picsum: 19, by: 'priya', takenAt: at(T + 2, '06:48'), caption: 'Sunrise at Emerald Bay. Worth it. Nobody else thought so.' },
  { picsum: 12, by: 'alex', takenAt: at(T + 2, '10:05'), caption: 'Last run' },
]);
await admin.from('experiences').update({ cover_media_id: tahoePhotos[0].id }).eq('id', tahoe);

const caboPhotos = await photos(cabo, [
  { picsum: 13, by: 'sam', takenAt: at(C, '18:30'), caption: 'Arrived. The villa has a name and it is “Casa Tranquila”.' },
  { picsum: 16, by: 'alex', takenAt: at(C + 1, '17:55'), caption: 'Sunset cruise' },
  { picsum: 33, by: 'maya', takenAt: at(C + 1, '18:20') },
  { picsum: 49, by: 'jordan', takenAt: at(C + 2, '10:12'), caption: 'Chileno Bay — saw a turtle, no photo, you’ll have to trust us' },
  { picsum: 54, by: 'alex', takenAt: at(C + 2, '20:05') },
  { picsum: 59, by: 'maya', takenAt: at(C + 3, '08:40'), caption: 'Last coffee' },
]);
await admin.from('experiences').update({ cover_media_id: caboPhotos[1].id }).eq('id', cabo);

await insert('comments', [
  { experience_id: cabo, media_id: caboPhotos[1].id, author_id: U.maya, body: 'This is going on the wall.', created_at: at(C + 1, '21:10') },
  { experience_id: cabo, media_id: caboPhotos[1].id, author_id: U.sam, body: 'Framed. Done. Don’t argue.', created_at: at(C + 1, '21:14') },
  { experience_id: cabo, media_id: caboPhotos[3].id, author_id: U.alex, body: 'The turtle was real.', created_at: at(C + 2, '12:30') },
  { experience_id: tahoe, media_id: tahoePhotos[8].id, author_id: U.sam, body: 'I was asleep and I regret nothing', created_at: at(T + 2, '09:02') },
  { experience_id: tahoe, media_id: tahoePhotos[7].id, author_id: U.jordan, body: 'I DID make the salsa', created_at: at(T + 1, '21:00') },
]);
await insert('reactions', [
  { media_id: tahoePhotos[0].id, user_id: U.maya, emoji: '😮' },
  { media_id: tahoePhotos[0].id, user_id: U.priya, emoji: '❤️' },
  { media_id: tahoePhotos[3].id, user_id: U.alex, emoji: '😂' },
  { media_id: tahoePhotos[8].id, user_id: U.alex, emoji: '❤️' },
  { media_id: tahoePhotos[8].id, user_id: U.leo, emoji: '🎉' },
  { media_id: caboPhotos[1].id, user_id: U.alex, emoji: '❤️' },
  { media_id: caboPhotos[1].id, user_id: U.jordan, emoji: '❤️' },
  { media_id: caboPhotos[3].id, user_id: U.maya, emoji: '😂' },
]);

// ---------------------------------------------------------------------------
// 7. Chat
// ---------------------------------------------------------------------------

async function chat(experienceId, lines) {
  const rows = lines.map(([by, body, d, hhmm, extra]) => ({
    experience_id: experienceId, author_id: U[by], body, created_at: at(d, hhmm), ...(extra ?? {}),
  }));
  return insert('chat_messages', rows);
}

const tahoeChat = await chat(tahoe, [
  ['alex', 'Cabin is booked! Feb weekend, 3 nights. Six beds if two people are okay with the bunk room.', T - 40, '20:15'],
  ['maya', 'BUNK ROOM 🙋‍♀️', T - 40, '20:16'],
  ['jordan', 'I have a bad back and a good attitude, put me wherever', T - 40, '20:21'],
  ['priya', 'Does the cabin have a hot tub or is this a scam', T - 40, '20:34'],
  ['alex', 'It has a hot tub. It is not a scam. Link in the itinerary.', T - 40, '20:36'],
  ['sam', 'Leo and I can drive up Friday morning if someone else takes the afternoon shift', T - 39, '08:50'],
  ['leo', 'confirmed, I have chains and a playlist', T - 39, '08:52'],
  ['maya', 'the playlist is the concerning part', T - 39, '08:53'],
  ['alex', 'Lift tickets: Jordan is buying the 6-pack deal, we split. Cabin I’ll put on my card and add it here.', T - 20, '12:04'],
  ['jordan', 'Bought. $130 each, expense added.', T - 18, '17:41'],
  ['priya', 'I made a shopping list so we don’t do the thing where we buy four bags of tortilla chips and no eggs', T - 3, '19:10'],
  ['sam', 'four bags of chips is a valid plan', T - 3, '19:11'],
  ['alex', 'Leaving now. ETA noon-ish. Maya and Priya are with me.', T, '08:03'],
  ['jordan', 'Sam’s with me, we’re 20 min behind you', T, '08:22'],
  ['leo', 'solo, meeting you there, stopping for coffee', T, '08:40'],
  ['alex', 'WE ARE HERE. Lake is unreal.', T, '13:12'],
  ['maya', 'hot tub confirmed real. priya owes me an apology', T, '16:50'],
  ['priya', 'I said IF', T, '16:51'],
  ['jordan', 'first chair tomorrow, who’s in', T, '21:30'],
  ['leo', 'me', T, '21:30'],
  ['sam', 'define first', T, '21:31'],
  ['alex', '8:15 at the gondola. Coffee is on me.', T, '21:33'],
  ['jordan', 'FIRST CHAIR 😤', T + 1, '09:32'],
  ['sam', 'we are 4 chairs behind you and morally superior', T + 1, '09:40'],
  ['leo', 'found powder. not saying where.', T + 1, '12:35'],
  ['alex', 'Leo found the only powder left', T + 1, '12:41'],
  ['maya', 'taco night is at 7, Jordan claims he is making salsa', T + 1, '17:05'],
  ['jordan', 'I am making salsa', T + 1, '17:06'],
  ['priya', 'Sunrise at Emerald Bay tomorrow, 6:30, I put it in the itinerary. Zero pressure. Some pressure.', T + 1, '20:12'],
  ['sam', 'I will be asleep', T + 1, '20:13'],
  ['maya', 'I will consider it', T + 1, '20:13'],
  ['jordan', null, T + 1, '20:15', { deleted_at: at(T + 1, '20:16'), deleted_by: U.jordan }],
  ['jordan', '(that was a typo, ignore)', T + 1, '20:16'],
  ['priya', 'Sunrise was worth it. Nobody else thought so.', T + 2, '06:50'],
  ['alex', 'Last run then pack up. Checkout is 11.', T + 2, '09:15'],
  ['alex', 'Home safe. Expenses are all in — Sam and Leo you still owe on the cabin, everyone else is square 🙏', T + 2, '19:40'],
  ['sam', 'paying you friday when I get paid, sorry!!', T + 2, '19:52'],
  ['leo', 'same, venmo incoming', T + 2, '20:01'],
  ['maya', 'best weekend. same time next year?', T + 3, '10:20'],
  ['priya', 'only if sunrise is mandatory', T + 3, '10:22'],
]);
await insert('chat_message_reactions', [
  { message_id: tahoeChat[15].id, user_id: U.maya, emoji: '🎉' },
  { message_id: tahoeChat[15].id, user_id: U.sam, emoji: '🎉' },
  { message_id: tahoeChat[22].id, user_id: U.alex, emoji: '😂' },
  { message_id: tahoeChat[22].id, user_id: U.maya, emoji: '😂' },
  { message_id: tahoeChat[24].id, user_id: U.alex, emoji: '😮' },
  { message_id: tahoeChat[38].id, user_id: U.alex, emoji: '❤️' },
  { message_id: tahoeChat[38].id, user_id: U.jordan, emoji: '❤️' },
  { message_id: tahoeChat[38].id, user_id: U.leo, emoji: '❤️' },
]);

await chat(wedding, [
  ['maya', 'Hi everyone!! Rehearsal dinner Friday at the inn, ceremony Saturday at 3, brunch Sunday. Details in the itinerary as we finalise.', -60, '11:10'],
  ['jordan', 'Also there will be a dance floor and I will be on it', -60, '11:12'],
  ['priya', 'Flying in Friday morning, I’ll have a rental car with 2 spare seats from SFO if anyone wants a ride', -30, '18:45'],
  ['alex', 'So excited for you two 🥹 I land Friday too, might take you up on that Priya', -30, '19:02'],
  ['sam', 'Driving up Thursday night, 2 seats in my car from Oakland', -28, '21:15'],
  ['leo', 'sam I’m in your car', -28, '21:16'],
  ['maya', 'Gift list is in shopping — please don’t buy us a third toaster', -14, '09:30'],
  ['jordan', 'we want the toaster', -14, '09:31'],
  ['maya', 'Alex can you RSVP for brunch when you get a sec? Need numbers for the inn 💛', -2, '14:20'],
]);

await chat(friendsgiving, [
  ['alex', 'Friendsgiving is ON. My place, 2pm. I’m doing the turkey. Everything else is up for grabs — see the shopping list.', -9, '21:35'],
  ['maya', 'I claim sweet potatoes and I claim them aggressively', -9, '21:40'],
  ['sam', 'pies. two of them. one will be good.', -9, '21:52'],
  ['priya', 'cranberry sauce, from a can, as nature intended', -8, '08:12'],
  ['jordan', 'I’m on wine and I’m taking recommendations', -8, '08:30'],
  ['alex', 'Added a board game tournament idea — vote if you’re in', -5, '19:00'],
]);

await chat(cabo, [
  ['sam', 'Villa is confirmed. It has a name. It is “Casa Tranquila”.', C - 50, '13:50'],
  ['alex', 'incredible', C - 50, '13:55'],
  ['maya', 'booked my flight, arriving Thursday 4pm', C - 40, '10:10'],
  ['jordan', 'Sunset cruise Friday? I found one with a decent rating and questionable margaritas', C - 20, '22:05'],
  ['alex', 'yes. I’ll book it and add the expense.', C - 20, '22:08'],
  ['sam', 'We are here and the pool is exactly the temperature of the air', C, '18:35'],
  ['maya', 'THE TURTLE', C + 2, '12:20'],
  ['jordan', 'no photo, no turtle', C + 2, '12:21'],
  ['alex', 'All settled up — thanks for a perfect weekend 🌅', C + 5, '09:00'],
]);
console.log('  chat seeded in 4 experiences');

// ---------------------------------------------------------------------------
// 8. Itinerary (the AFTER triggers write the system chat cards for us)
// ---------------------------------------------------------------------------

async function item(experienceId, by, title, d, start, end, attendees = [], pending = []) {
  const [row] = await insert('itinerary_items', [
    { experience_id: experienceId, created_by: U[by], title, item_date: day(d), start_time: start, end_time: end, created_at: at(Math.min(d - 1, -1), '10:00') },
  ]);
  // on_itinerary_item_created already added the creator as accepted.
  const rows = attendees.filter((k) => k !== by).map((k) => ({ itinerary_item_id: row.id, user_id: U[k], status: 'accepted', invited_by: U[by] }));
  rows.push(...pending.map((k) => ({ itinerary_item_id: row.id, user_id: U[k], status: 'pending', invited_by: U[by] })));
  if (rows.length) await insert('itinerary_item_attendees', rows);
  return row;
}

const everyone = ['alex', 'maya', 'jordan', 'priya', 'sam', 'leo'];
await item(tahoe, 'alex', 'Drive up + check in', T, '08:00', '12:30', everyone);
await item(tahoe, 'jordan', 'Heavenly — first chair', T + 1, '08:15', '15:30', ['alex', 'jordan', 'leo', 'sam', 'maya']);
await item(tahoe, 'maya', 'Taco night + hot tub', T + 1, '19:00', '22:00', everyone);
await item(tahoe, 'priya', 'Sunrise at Emerald Bay', T + 2, '06:30', '08:00', ['priya', 'alex', 'maya']);

await item(wedding, 'maya', 'Rehearsal dinner at the inn', W, '18:00', '21:00', everyone);
await item(wedding, 'maya', 'Ceremony at the vineyard', W + 1, '15:00', '17:00', everyone);
await item(wedding, 'jordan', 'Reception (dance floor is mandatory)', W + 1, '17:30', '23:30', everyone);
await item(wedding, 'maya', 'Farewell brunch', W + 2, '10:00', '12:00', ['maya', 'jordan', 'priya', 'sam'], ['alex', 'leo']);

await item(friendsgiving, 'alex', 'Cook-off kickoff', F, '14:00', '17:00', ['alex', 'maya', 'sam', 'priya']);
await item(friendsgiving, 'alex', 'Dinner', F, '17:30', '21:00', ['alex', 'maya', 'jordan', 'priya', 'sam']);

await item(cabo, 'alex', 'Sunset cruise', C + 1, '17:00', '19:30', ['alex', 'maya', 'jordan', 'sam']);
await item(cabo, 'jordan', 'Snorkel at Chileno Bay', C + 2, '09:00', '12:00', ['alex', 'maya', 'jordan', 'sam']);
console.log('  itinerary seeded (Alex has a pending invite to the wedding brunch)');

// ---------------------------------------------------------------------------
// 9. Expenses — Tahoe still has balances; Cabo is fully settled
// ---------------------------------------------------------------------------

async function expense(experienceId, paidBy, description, amount, category, d, shares, method = 'even') {
  const [row] = await insert('expenses', [
    { experience_id: experienceId, paid_by: U[paidBy], description, amount, category, expense_date: day(d), split_method: method, created_at: at(d, '20:00') },
  ]);
  await insert(
    'expense_splits',
    Object.entries(shares).map(([key, [share, paid]]) => ({
      expense_id: row.id, user_id: U[key], share_amount: share, is_paid: paid, paid_at: paid ? at(d + 1, '12:00') : null,
    })),
  );
}

await expense(tahoe, 'alex', 'Cabin — 3 nights', 1140.0, 'lodging', T - 40, {
  alex: [190, true], maya: [190, true], jordan: [190, true], priya: [190, true], sam: [190, false], leo: [190, false],
});
await expense(tahoe, 'jordan', 'Lift tickets (6-pack)', 780.0, 'activities', T - 18, {
  alex: [130, true], maya: [130, false], jordan: [130, true], priya: [130, true], sam: [130, false], leo: [130, true],
}, 'amount');
await expense(tahoe, 'maya', 'Groceries — Safeway run', 236.4, 'food', T, {
  alex: [39.4, false], maya: [39.4, true], jordan: [39.4, true], priya: [39.4, true], sam: [39.4, false], leo: [39.4, false],
});
await expense(tahoe, 'alex', 'Taco night', 96.0, 'food', T + 1, {
  alex: [16, true], maya: [16, true], jordan: [16, true], priya: [16, true], sam: [16, true], leo: [16, false],
});

await expense(cabo, 'sam', 'Villa — Casa Tranquila', 1600.0, 'lodging', C - 50, { alex: [400, true], maya: [400, true], jordan: [400, true], sam: [400, true] });
await expense(cabo, 'alex', 'Sunset cruise', 340.0, 'activities', C - 20, { alex: [85, true], maya: [85, true], jordan: [85, true], sam: [85, true] });
await expense(cabo, 'maya', 'Tacos + margaritas', 128.0, 'food', C + 2, { alex: [32, true], maya: [32, true], jordan: [32, true], sam: [32, true] });
console.log('  expenses seeded (Tahoe: Sam and Leo still owe; Cabo: settled)');

// ---------------------------------------------------------------------------
// 10. Shopping — assignments fire the real notification trigger
// ---------------------------------------------------------------------------

async function list(experienceId, by, name, items, isPrivate = false) {
  const [l] = await insert('shopping_lists', [{ experience_id: experienceId, created_by: U[by], name, is_private: isPrivate, created_at: at(-4, '18:00') }]);
  await insert(
    'shopping_items',
    items.map(([itemName, quantity, unit, assignedTo, checkedBy]) => ({
      list_id: l.id, added_by: U[by], name: itemName, quantity, unit,
      assigned_to: assignedTo ? U[assignedTo] : null,
      checked_at: checkedBy ? at(-1, '15:00') : null, checked_by: checkedBy ? U[checkedBy] : null,
    })),
  );
}

await list(tahoe, 'priya', 'Cabin supplies', [
  ['Eggs', 2, 'dozen', 'maya', 'maya'],
  ['Coffee beans', 1, 'bag', 'alex', 'alex'],
  ['Tortillas', 3, 'pack', 'jordan', 'jordan'],
  ['Beer', 24, 'can', 'sam', 'sam'],
  ['Hot chocolate', 1, 'box', 'priya', 'priya'],
  ['Firewood (2 bundles)', null, null, 'leo', 'leo'],
]);
await list(wedding, 'maya', 'Gifts & bits', [
  ['Card for the couple', null, null, 'alex', null],
  ['Sunscreen', 1, 'bottle', 'priya', null],
  ['Speaker for the after-party', null, null, 'jordan', 'jordan'],
]);
await list(friendsgiving, 'alex', 'Menu', [
  ['Turkey', 14, 'lb', 'alex', null],
  ['Sweet potatoes', 5, 'lb', 'maya', null],
  ['Cranberries', 2, 'bag', 'priya', null],
  ['Pie crusts', 2, 'pack', 'sam', null],
  ['Wine', 4, 'bottle', 'jordan', null],
  ['Stuffing mix', 2, 'box', null, null],
  ['Dinner rolls', 2, 'dozen', null, null],
]);
await list(friendsgiving, 'alex', "Alex's prep", [
  ['Brine the turkey Wednesday night', null, null, null, null],
  ["Borrow Maya's roasting pan", null, null, null, null],
  ['Extra folding chairs from the garage', null, null, null, true],
], true);
console.log('  shopping seeded (incl. a private list of Alex’s)');

// ---------------------------------------------------------------------------
// 11. Ideas, travel, invite link, notifications
// ---------------------------------------------------------------------------

{
  const ideas = await insert('ideas', [
    { experience_id: friendsgiving, suggested_by: U.priya, body: 'Post-dinner walk around Lake Merritt', created_at: at(-7, '12:00') },
    { experience_id: friendsgiving, suggested_by: U.sam, body: 'Board game tournament — loser does dishes', created_at: at(-5, '18:55') },
    { experience_id: friendsgiving, suggested_by: U.maya, body: 'Secret Santa draw before dessert', created_at: at(-4, '09:20') },
  ]);
  await insert('idea_votes', [
    { idea_id: ideas[0].id, user_id: U.maya }, { idea_id: ideas[0].id, user_id: U.sam },
    { idea_id: ideas[1].id, user_id: U.alex }, { idea_id: ideas[1].id, user_id: U.jordan }, { idea_id: ideas[1].id, user_id: U.priya },
    { idea_id: ideas[2].id, user_id: U.alex },
  ]);
}

{
  const plans = await insert('travel_plans', [
    { experience_id: tahoe, user_id: U.alex, kind: 'driving', direction: 'arrival', travel_date: day(T), arrive_place: 'the cabin', seats_offered: 3, created_at: at(T - 10, '19:00') },
    { experience_id: tahoe, user_id: U.jordan, kind: 'driving', direction: 'arrival', travel_date: day(T), arrive_place: 'the cabin', seats_offered: 2, created_at: at(T - 10, '19:30') },
    { experience_id: tahoe, user_id: U.leo, kind: 'driving', direction: 'departure', travel_date: day(T + 2), arrive_place: 'Oakland', seats_offered: 2, created_at: at(T - 9, '08:00') },
    { experience_id: wedding, user_id: U.priya, kind: 'flight', direction: 'arrival', travel_date: day(W), airline: 'Alaska', flight_number: 'AS 1042', origin_code: 'SEA', origin_time: '07:05', dest_code: 'SFO', dest_time: '09:20', created_at: at(-30, '18:40') },
    { experience_id: wedding, user_id: U.alex, kind: 'flight', direction: 'arrival', travel_date: day(W), airline: 'United', flight_number: 'UA 512', origin_code: 'LAX', origin_time: '08:30', dest_code: 'SFO', dest_time: '10:00', created_at: at(-29, '09:15') },
    { experience_id: wedding, user_id: U.sam, kind: 'driving', direction: 'arrival', travel_date: day(W - 1), arrive_place: 'the inn', seats_offered: 2, created_at: at(-28, '21:10') },
  ]);
  await insert('travel_seat_claims', [
    { plan_id: plans[0].id, user_id: U.maya, created_at: at(T - 9, '10:00') },
    { plan_id: plans[0].id, user_id: U.priya, created_at: at(T - 9, '10:30') },
    { plan_id: plans[1].id, user_id: U.sam, created_at: at(T - 9, '12:00') },
    { plan_id: plans[5].id, user_id: U.leo, created_at: at(-28, '21:16') },
  ]);
}

// A live invite link for the trip Alex owns, so the invite sheet shows a real
// token. Far-future expiry: a demo cannot mint a fresh one when it lapses.
await insert('experience_invites', [{ experience_id: friendsgiving, created_by: U.alex, expires_at: at(365, '12:00'), created_at: at(-9, '21:36') }]);

// The seat claims above bypass claim_travel_seat(), which is what notifies;
// the shopping assignment and the member invite were notified by their
// triggers as they were inserted. These are the ones the RPC would have sent.
await insert('notifications', [
  { experience_id: tahoe, recipient_id: U.alex, actor_id: U.maya, body: 'Maya grabbed a seat in your car to Tahoe', read_at: at(T - 9, '11:00'), created_at: at(T - 9, '10:00') },
  { experience_id: tahoe, recipient_id: U.alex, actor_id: U.priya, body: 'Priya grabbed a seat in your car to Tahoe', read_at: at(T - 9, '11:00'), created_at: at(T - 9, '10:30') },
  { experience_id: null, recipient_id: U.alex, actor_id: U.nina, body: 'Nina Alvarez sent you a friend request', created_at: at(-2, '19:40') },
]);
console.log('  ideas, travel plans, invite link and notifications seeded');

// ---------------------------------------------------------------------------
// 12. Re-read
// ---------------------------------------------------------------------------

const summary = {};
for (const [table, column] of [['experiences', 'created_by'], ['media', 'uploaded_by'], ['chat_messages', 'author_id'], ['expenses', 'paid_by'], ['notifications', 'recipient_id']]) {
  const { count } = await admin.from(table).select('id', { count: 'exact', head: true }).in(column, ids);
  summary[table] = count;
}
const { count: memberships } = await admin.from('experience_members').select('id', { count: 'exact', head: true }).eq('user_id', U.alex);
const { data: protagonist } = await admin.from('demo_accounts').select('user_id').eq('role', 'protagonist').single();

console.log('\nre-read:');
console.log(`  experiences ${summary.experiences} · photos ${summary.media} · chat ${summary.chat_messages} · expenses ${summary.expenses} · notifications ${summary.notifications}`);
console.log(`  Alex is a member of ${memberships} experience(s); protagonist row → ${protagonist?.user_id === U.alex ? 'Alex ✓' : 'WRONG'}`);
if (summary.experiences !== 5 || memberships !== 4 || protagonist?.user_id !== U.alex) {
  console.error('demo:seed: re-read does not match the plan — inspect before trusting this seed.');
  process.exit(1);
}
console.log(`\ndemo:seed · done on ${projectName}. Re-run any time to refresh dates.`);
