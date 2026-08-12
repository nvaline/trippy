// Organiser moderation across THREE real signed-in users (F-275).
//
// Five kinds are reportable — media, comment, message, idea, member — and until
// 2026-08-12 only two had a remedy an organiser could reach: `member` via
// remove_experience_member, and `message` via delete_chat_message, which F-146
// authorised for the trip creator. A reported photo, comment or idea could only
// be answered by removing the person who posted it.
//
// Three accounts, not two, and the third is the one that matters. Two can show
// "the organiser may, the author may". Only a third separates *organiser* from
// *any fellow member* — and getting that wrong is the whole risk here, because a
// policy reading `is_experience_member(...) or ...` instead of `and` would pass
// every two-account test while letting any traveller delete anyone's photo.
//
// Every refusal is proven by RE-READING the row. A PostgREST DELETE that RLS
// filtered to zero rows answers 204 with no error, so "no error" proves nothing;
// only the row still being there proves it was refused. That is this directory's
// founding lesson and it applies to all six delete assertions below.
//
// Dev only, self-contained, cleans up after itself.
//
// Run: node audit/probes/suites/organiser-moderation-e2e.mjs
// (standalone, not through audit-probe.mjs: that harness signs in one user.)

import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const DEV_PROJECT_REF = 'iyajwrexifaeqqnkepvy';
const DEV_URL = `https://${DEV_PROJECT_REF}.supabase.co`;
const DEV_PUBLISHABLE_KEY = 'sb_publishable_rEN6iJin-cezdCfn705_8A_Z5iXShzT';

if (process.env.SUPABASE_URL && !process.env.SUPABASE_URL.includes(DEV_PROJECT_REF)) {
  console.error('organiser-moderation-e2e: SUPABASE_URL points somewhere that is not dev. Refusing to run.');
  process.exit(1);
}

// Split on either line ending: a `.` never matches `\r`, so /(.*)$/ silently
// fails on a CRLF line and reports keys "missing" from a file that has them.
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
    console.error(`organiser-moderation-e2e: DEV_USER_${n}_EMAIL/PASSWORD missing from .env.audit`);
    process.exit(1);
  }
  const client = createClient(DEV_URL, DEV_PUBLISHABLE_KEY, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) {
    console.error(`organiser-moderation-e2e: ${email} could not sign in: ${error.message}`);
    process.exit(1);
  }
  return { client, id: data.user.id, email };
}

const organiser = await signIn(1);
const author = await signIn(2);
const bystander = await signIn(3);

console.log(`\norganiser-moderation-e2e · dev (${DEV_PROJECT_REF})`);
console.log(`  organiser  ${organiser.email}  (created the trip)`);
console.log(`  author     ${author.email}  (posts the content)`);
console.log(`  bystander  ${bystander.email}  (a member, NOT the organiser)\n`);

const cleanup = { experienceId: null };

/** Does a row still exist, read as someone who can definitely see it? */
async function stillThere(table, id) {
  const { data } = await organiser.client.from(table).select('id').eq('id', id).maybeSingle();
  return data !== null;
}

try {
  // ---- setup ---------------------------------------------------------------
  const { data: created, error: createError } = await organiser.client
    .from('experiences')
    .insert({
      name: '[e2e] organiser moderation',
      location: 'Kyoto, Japan',
      start_date: '2026-08-11',
      end_date: '2026-08-13',
      created_by: organiser.id,
    })
    .select('id')
    .single();
  if (createError) throw new Error(`setup create experience: ${createError.message}`);
  cleanup.experienceId = created.id;

  const { data: invite, error: inviteError } = await organiser.client
    .from('experience_invites')
    .insert({ experience_id: created.id, created_by: organiser.id })
    .select('token')
    .single();
  if (inviteError) throw new Error(`setup create invite: ${inviteError.message}`);

  for (const who of [author, bystander]) {
    const { error } = await who.client.rpc('join_experience_by_token', { p_token: invite.token });
    if (error) throw new Error(`setup join (${who.email}): ${error.message}`);
  }

  check('setup: the bystander is a real member', await (async () => {
    const { data } = await bystander.client.from('experiences').select('id').eq('id', created.id).maybeSingle();
    return data !== null;
  })(), 'so every refusal below is about moderation rights, not membership');

  // A helper that posts one row of each kind AS THE AUTHOR.
  async function postIdea(label) {
    const { data, error } = await author.client
      .from('ideas')
      .insert({ experience_id: created.id, suggested_by: author.id, body: `[e2e] ${label}` })
      .select('id')
      .single();
    if (error) throw new Error(`post idea (${label}): ${error.message}`);
    return data.id;
  }

  async function postMedia(label) {
    const { data, error } = await author.client
      .from('media')
      .insert({
        experience_id: created.id,
        uploaded_by: author.id,
        storage_path: `${created.id}/[e2e]-${label}-${crypto.randomUUID()}.jpg`,
        media_type: 'photo',
      })
      .select('id')
      .single();
    if (error) throw new Error(`post media (${label}): ${error.message}`);
    return data.id;
  }

  async function postComment(mediaId, label) {
    const { data, error } = await author.client
      .from('comments')
      .insert({ experience_id: created.id, media_id: mediaId, author_id: author.id, body: `[e2e] ${label}` })
      .select('id')
      .single();
    if (error) throw new Error(`post comment (${label}): ${error.message}`);
    return data.id;
  }

  // ---- ideas ---------------------------------------------------------------
  const ideaForBystander = await postIdea('idea a bystander must not touch');
  await bystander.client.from('ideas').delete().eq('id', ideaForBystander);
  check(
    'a member who is neither author nor organiser CANNOT delete an idea',
    await stillThere('ideas', ideaForBystander),
    'the row survived, which is the only proof — a filtered DELETE answers 204',
  );

  const ideaForOrganiser = await postIdea('idea the organiser removes');
  await organiser.client.from('ideas').delete().eq('id', ideaForOrganiser);
  check('the organiser CAN delete someone else\'s idea', !(await stillThere('ideas', ideaForOrganiser)));

  const ideaForAuthor = await postIdea('idea the author removes');
  await author.client.from('ideas').delete().eq('id', ideaForAuthor);
  check(
    'the author can still delete their own idea',
    !(await stillThere('ideas', ideaForAuthor)),
    'the likelier failure of a widened policy is breaking the path that worked',
  );

  // ---- media ---------------------------------------------------------------
  const mediaForBystander = await postMedia('bystander');
  await bystander.client.from('media').delete().eq('id', mediaForBystander);
  check('a member who is neither uploader nor organiser CANNOT delete media', await stillThere('media', mediaForBystander));

  const mediaForOrganiser = await postMedia('organiser');
  await organiser.client.from('media').delete().eq('id', mediaForOrganiser);
  check('the organiser CAN delete someone else\'s media', !(await stillThere('media', mediaForOrganiser)));

  const mediaForAuthor = await postMedia('author');
  await author.client.from('media').delete().eq('id', mediaForAuthor);
  check('the uploader can still delete their own media', !(await stillThere('media', mediaForAuthor)));

  // ---- comments (an RPC, so a refusal RAISES rather than filtering) ---------
  const commentHost = await postMedia('comment host');

  const commentForBystander = await postComment(commentHost, 'comment a bystander must not touch');
  const { error: bystanderCommentError } = await bystander.client.rpc('delete_comment', {
    p_comment_id: commentForBystander,
  });
  check('a member who is neither author nor organiser CANNOT delete a comment', bystanderCommentError !== null,
    bystanderCommentError ? bystanderCommentError.message : 'NO ERROR — it was allowed');

  const { data: survivor } = await organiser.client
    .from('comments')
    .select('deleted_at')
    .eq('id', commentForBystander)
    .single();
  check('…and the comment really is untouched', survivor?.deleted_at === null, 'deleted_at is still null');

  const commentForOrganiser = await postComment(commentHost, 'comment the organiser removes');
  const { error: organiserCommentError } = await organiser.client.rpc('delete_comment', {
    p_comment_id: commentForOrganiser,
  });
  check('the organiser CAN delete someone else\'s comment', organiserCommentError === null,
    organiserCommentError ? organiserCommentError.message : '');

  const { data: moderated } = await organiser.client
    .from('comments')
    .select('deleted_at, deleted_by, body')
    .eq('id', commentForOrganiser)
    .single();
  check('…and it is tombstoned, not blanked', moderated?.deleted_at !== null && moderated?.body === null,
    `body=${moderated?.body === null ? 'null' : JSON.stringify(moderated?.body)}`);
  check('…and deleted_by names the ORGANISER, not the author', moderated?.deleted_by === organiser.id,
    'the archive column that only starts earning its keep once a third party can delete');

  const commentForAuthor = await postComment(commentHost, 'comment the author removes');
  const { error: authorCommentError } = await author.client.rpc('delete_comment', { p_comment_id: commentForAuthor });
  check('the author can still delete their own comment', authorCommentError === null,
    authorCommentError ? authorCommentError.message : '');

  // ---- the refusal must not be an oracle -----------------------------------
  const { error: ghostError } = await bystander.client.rpc('delete_comment', {
    p_comment_id: '00000000-0000-0000-0000-000000000000',
  });
  check(
    'a comment that does not exist is refused in the SAME words as one you may not touch',
    ghostError !== null && ghostError.message === bystanderCommentError?.message,
    'otherwise the error distinguishes real ids from fake ones',
  );
} finally {
  if (cleanup.experienceId) {
    const { error } = await organiser.client.from('experiences').delete().eq('id', cleanup.experienceId);
    check('cleanup: the probe experience is removed', !error, error ? error.message : '');
  }
}

console.log(`\n${passed} passed, ${failed} failed of ${passed + failed}\n`);
process.exit(failed === 0 ? 0 : 1);
