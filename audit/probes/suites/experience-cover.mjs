// Who may set a trip's cover, and which photos are eligible (F-086).
//
// Two rules, and only one of them is obvious. The caller must be the
// experience's CREATOR — matching update_experience, so the failure message
// cannot confirm whether an experience exists. And the media row must BELONG
// to that experience: without that clause a member of trip A could point trip
// A's cover at a photo from trip B, reading across an experience boundary
// through a column. No client would ever attempt it, which is exactly why it
// needs a probe rather than a spec.
//
// Run: node audit/probes/suites/experience-cover.mjs

import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const DEV_PROJECT_REF = 'iyajwrexifaeqqnkepvy';
const DEV_URL = `https://${DEV_PROJECT_REF}.supabase.co`;
const DEV_PUBLISHABLE_KEY = 'sb_publishable_rEN6iJin-cezdCfn705_8A_Z5iXShzT';

if (process.env.SUPABASE_URL && !process.env.SUPABASE_URL.includes(DEV_PROJECT_REF)) {
  console.error('experience-cover: SUPABASE_URL points somewhere that is not dev. Refusing to run.');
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

async function signIn(n) {
  const client = fresh();
  const { data, error } = await client.auth.signInWithPassword({
    email: env[`DEV_USER_${n}_EMAIL`],
    password: env[`DEV_USER_${n}_PASSWORD`],
  });
  if (error) {
    console.error(`experience-cover: DEV_USER_${n} could not sign in: ${error.message}`);
    process.exit(1);
  }
  return { client, id: data.user.id, email: env[`DEV_USER_${n}_EMAIL`] };
}

/**
 * Did this fail because the RULE refused it, or because nothing exists yet?
 *
 * Every "cannot" assertion below passed against a database with no such
 * function — true of everything that does not exist. That is the sixth time
 * this shape has appeared in one day's probes, so it is now a helper rather
 * than a lesson: an assertion of the form "X is not possible" is trivially
 * true before X exists.
 */
const missing = (error) => /schema cache|does not exist|Could not find|column .* does not exist/i.test(error?.message ?? '');

const owner = await signIn(1);
const member = await signIn(2);

console.log(`experience-cover · dev (${DEV_PROJECT_REF})`);
console.log(`  owner:  ${owner.email}\n  member: ${member.email}\n`);

const cleanup = { experienceId: null, otherId: null };

/** An experience owned by `owner`, plus a media row in it. */
async function makeExperienceWithPhoto(name) {
  const { data: experience, error } = await owner.client
    .from('experiences')
    .insert({ name, location: 'Test', start_date: '2026-09-01', end_date: '2026-09-03', created_by: owner.id })
    .select('id')
    .single();
  if (error) throw new Error(`create ${name}: ${error.message}`);

  const { data: media, error: mediaError } = await owner.client
    .from('media')
    .insert({
      experience_id: experience.id,
      uploaded_by: owner.id,
      storage_path: `${experience.id}/${randomUUID()}.jpg`,
      media_type: 'photo',
    })
    .select('id')
    .single();
  if (mediaError) throw new Error(`create media for ${name}: ${mediaError.message}`);

  return { id: experience.id, mediaId: media.id };
}

/** The stored cover, read back — the only thing that proves an update landed. */
async function coverOf(experienceId) {
  const { data } = await owner.client
    .from('experiences')
    .select('cover_media_id')
    .eq('id', experienceId)
    .maybeSingle();
  return data?.cover_media_id ?? null;
}

try {
  const main = await makeExperienceWithPhoto('[e2e] cover');
  cleanup.experienceId = main.id;
  const other = await makeExperienceWithPhoto('[e2e] cover — a different trip');
  cleanup.otherId = other.id;

  // The member joins the first one, so "not the creator" is tested by someone
  // who is genuinely inside the experience rather than a stranger RLS would
  // stop anyway.
  const { data: invite } = await owner.client
    .from('experience_invites')
    .insert({ experience_id: main.id, created_by: owner.id })
    .select('token')
    .single();
  const joined = await member.client.rpc('join_experience_by_token', { p_token: invite.token });
  if (joined.error) throw new Error(`member join: ${joined.error.message}`);

  // ---- the creator may ------------------------------------------------------
  const set = await owner.client.rpc('set_experience_cover', {
    p_experience_id: main.id,
    p_media_id: main.mediaId,
  });
  check('the creator can set a cover', !set.error, set.error?.message ?? 'set');
  check('…and it is stored', (await coverOf(main.id)) === main.mediaId, 'read back, not assumed');

  // ---- a member may not -----------------------------------------------------
  const byMember = await member.client.rpc('set_experience_cover', {
    p_experience_id: main.id,
    p_media_id: main.mediaId,
  });
  check(
    'a member who is not the creator cannot',
    !!byMember.error && !missing(byMember.error),
    missing(byMember.error) ? `VACUOUS — ${byMember.error.message}` : byMember.error?.message ?? 'SET IT',
  );

  // ---- the clause no client would exercise ---------------------------------
  //
  // THE probe. A photo from another experience must be refused, or the cover
  // column becomes a way to read across an experience boundary.
  const crossTrip = await owner.client.rpc('set_experience_cover', {
    p_experience_id: main.id,
    p_media_id: other.mediaId,
  });
  check(
    "a photo from another trip is refused, even for that trip's owner",
    !!crossTrip.error && !missing(crossTrip.error),
    missing(crossTrip.error) ? `VACUOUS — ${crossTrip.error.message}` : crossTrip.error?.message ?? 'ACCEPTED A FOREIGN PHOTO',
  );
  check(
    '…and the existing cover is untouched',
    (await coverOf(main.id)) === main.mediaId,
    'a refused write changed nothing',
  );

  // ---- deleting the photo un-sets the cover ---------------------------------
  //
  // `on delete set null` rather than housekeeping: a cover pointing at a row
  // that is gone would render as a permanently broken image nobody can clear.
  //
  // The precondition is part of the assertion: "the cover is null afterwards"
  // is trivially true when the column does not exist and coverOf returns null
  // for everything.
  const coverBeforeDelete = await coverOf(main.id);
  await owner.client.from('media').delete().eq('id', main.mediaId);
  check(
    'deleting the photo clears the cover rather than orphaning it',
    coverBeforeDelete === main.mediaId && (await coverOf(main.id)) === null,
    coverBeforeDelete === main.mediaId
      ? 'on delete set null'
      : 'VACUOUS — there was no cover set to begin with',
  );
} finally {
  for (const id of [cleanup.experienceId, cleanup.otherId].filter(Boolean)) {
    await owner.client.from('experiences').delete().eq('id', id);
  }
  const { data: left } = await owner.client
    .from('experiences')
    .select('id')
    .in('id', [cleanup.experienceId, cleanup.otherId].filter(Boolean));
  check('cleanup: probe experiences removed', (left ?? []).length === 0, `${(left ?? []).length} left`);

  await Promise.all([owner.client.auth.signOut(), member.client.auth.signOut()]);
  console.log(`\n${passed} passed, ${failed} failed of ${passed + failed}`);
  process.exit(failed > 0 ? 1 : 0);
}
