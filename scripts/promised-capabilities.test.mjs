import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The most public screen may not promise what the deployment refuses.
 *
 * F-262, and F-094 before it: `welcome.component.ts` listed "Shared photo &
 * video timeline" as one of three pillars while the `media` bucket's
 * `allowed_mime_types` had no `video/*` in it, the client filtered
 * `accept="image/*"`, and both timeline queries pinned `media_type = 'photo'`.
 * The screen a stranger sees first was the one overclaiming, and it had been
 * for weeks. Before that, the same screen advertised shared documents after
 * documents were cut from scope.
 *
 * Nothing could catch either, because the promise and the capability live in
 * different languages in different directories and no check read both. This
 * one does — and it is deliberately a BICONDITIONAL rather than a one-way
 * assertion: a screen that claims video needs a bucket that takes video, and
 * equally, quietly dropping video from the bucket must fail here rather than
 * turning the welcome copy into a lie again.
 */

const HERE = fileURLToPath(new URL('.', import.meta.url));
const REPO = join(HERE, '..');

const read = (path) => readFileSync(join(REPO, path), 'utf8');

/** The `media` bucket's allow-list, as declared in the annotated reference. */
function mediaBucketMimeTypes() {
  const schema = read('supabase/schema.sql');
  // The bucket is an INSERT, not a table — which is precisely why db:check-live
  // (columns, policies, indexes) could never have seen F-140.
  const insert = schema.match(/insert into storage\.buckets[\s\S]*?'media'[\s\S]*?on conflict/);
  assert.ok(insert, "could not find the media bucket's insert in supabase/schema.sql");
  return [...insert[0].matchAll(/'((?:image|video)\/[a-z0-9.+-]+)'/g)].map((match) => match[1]);
}

/** Whether the welcome screen's feature list mentions video. */
function welcomeClaimsVideo() {
  return /video/i.test(read('src/app/welcome/welcome.component.ts'));
}

test('the media bucket accepts video if and only if the welcome screen promises it', () => {
  const accepted = mediaBucketMimeTypes();
  const bucketTakesVideo = accepted.some((type) => type.startsWith('video/'));

  assert.equal(
    welcomeClaimsVideo(),
    bucketTakesVideo,
    welcomeClaimsVideo()
      ? `welcome.component.ts promises video; the media bucket accepts only [${accepted.join(', ')}] (F-262)`
      : `the media bucket accepts video but the welcome screen no longer says so — the promise and the capability drifted apart the other way`,
  );
});

test('the client offers to upload exactly what the bucket will take', () => {
  // The third layer of F-140. The bucket and the copy can agree perfectly
  // while the file picker still refuses to show the user any video file.
  const accepted = mediaBucketMimeTypes();
  const template = read('src/app/experiences/timeline/timeline-tab.component.html');
  const accepts = [...template.matchAll(/accept="([^"]+)"/g)].map((match) => match[1]);

  assert.ok(accepts.length > 0, 'no file input found in the timeline template');
  for (const value of accepts) {
    for (const type of accepted.filter((candidate) => candidate.startsWith('video/'))) {
      assert.ok(
        value.includes(type),
        `the bucket accepts ${type} but a file input offers only "${value}" — the picker will not show it`,
      );
    }
  }
});

test('no timeline query filters the stream down to photos', () => {
  // The remaining layer. A bucket that takes video and a picker that offers it
  // still show nothing if the read side pins media_type — which is how F-140
  // stayed invisible: each layer looked reasonable alone.
  const store = read('src/app/experiences/timeline/timeline-photo.store.ts');

  assert.doesNotMatch(
    store,
    /\.eq\(\s*'media_type'\s*,\s*'photo'\s*\)/,
    'a timeline query still filters to photos — video will upload and never appear (F-140)',
  );
});

test('image/heic is not in the media bucket', () => {
  // F-147's residual. The client refuses undecodable files since F-164, but
  // downscaleImage's `failed` fallback uploads the original untouched, so the
  // bucket was the last place a HEIC could land — a file most browsers render
  // as a broken image. Do not re-add it to "support iPhone photos": those
  // arrive as re-encoded JPEG and always did.
  assert.ok(
    !mediaBucketMimeTypes().includes('image/heic'),
    'image/heic is back in the media bucket — see F-147',
  );
});

/**
 * The two clauses that make leaving possible and keep it safe (F-236).
 *
 * Both live inside one PL/pgSQL function body, which `db:check-sync` compares
 * only by *name* — a rewritten body with either clause missing is a green
 * check and a broken rule. The e2e suite proves the behaviour against a real
 * database; this is the cheap guard that fails in CI, where the e2e suite
 * cannot run because it needs three accounts' credentials.
 */
test('remove_experience_member lets a member remove themselves, and only themselves', () => {
  const schema = read('supabase/schema.sql');
  const body = schema.match(
    /create (?:or replace )?function public\.remove_experience_member[\s\S]*?\n\$\$;/,
  );
  assert.ok(body, 'could not find remove_experience_member in supabase/schema.sql');
  const sql = body[0];

  assert.match(
    sql,
    /p_user_id\s*<>\s*auth\.uid\(\)\s*and\s*not\s+is_experience_admin/,
    'the admin gate no longer exempts self-removal — a member cannot leave (F-236)',
  );
  assert.match(
    sql,
    /role\s*<>\s*'owner'/,
    "the owner pin is gone — an experience could be left ownerless",
  );
  // The record is what makes removal stick and leaving reversible; without the
  // guard, leaving would write one and lock the leaver out of their own rejoin.
  assert.match(
    sql,
    /if\s+p_user_id\s*<>\s*auth\.uid\(\)\s*then\s*insert into experience_member_removals/,
    'a voluntary departure would now be recorded as a removal (F-190)',
  );
});

/**
 * What `delete_my_account` must still be doing (F-243).
 *
 * This is the most destructive function in the schema and the one whose bugs
 * are least visible: a scrub that silently stops covering a column added later
 * leaves personal data in a row everyone can read, and nothing fails. The e2e
 * suite proves the behaviour against a real database but cannot run in CI (it
 * needs credentials), and `db:check-sync` compares function *names* — a
 * rewritten body passes it untouched.
 */
test('delete_my_account scrubs every identifying column and ends the auth user', () => {
  const schema = read('supabase/schema.sql');
  const body = schema.match(/create function public\.delete_my_account\(\)[\s\S]*?\n\$\$;/);
  assert.ok(body, 'could not find delete_my_account in supabase/schema.sql');
  const sql = body[0];

  // Every column on `profiles` that carries identity. Adding one to the table
  // and not to the scrub is the failure this pins.
  for (const column of [
    'display_name',
    'first_name',
    'last_name',
    'avatar_url',
    'venmo_handle',
    'cashapp_handle',
    'paypal_handle',
    // The one that is not a pseudonym: Zelle stores an email address or a
    // mobile number, so leaving it behind would survive account deletion as
    // real contact information.
    'zelle_handle',
  ]) {
    // String.raw, because a plain template literal turns `\s` into `s` — the
    // first version of this line asserted /display_names*=/ and failed against
    // a function that scrubs display_name perfectly well.
    assert.match(sql, new RegExp(String.raw`${column}\s*=`), `delete_my_account no longer scrubs ${column}`);
  }

  assert.match(
    sql,
    /delete from auth\.users where id = v_user/,
    'the account itself is no longer deleted — the email and password would survive',
  );

  // The profile row must NOT be deleted: it is what every surviving expense,
  // photo and message points at, and dropping it would break them all.
  assert.doesNotMatch(
    sql,
    /delete from profiles/,
    'delete_my_account deletes the profile row — every anonymised FK just broke (F-243)',
  );

  // Anonymise, not cascade. These four tables are the group's shared record and
  // deleting any of them rewrites other people's money or history.
  for (const table of ['expenses', 'expense_splits', 'media', 'chat_messages']) {
    assert.doesNotMatch(
      sql,
      // String.raw again, and this one mattered more: `\b` in a plain template
      // literal is a BACKSPACE character, so the pattern could never match and
      // a doesNotMatch assertion would have passed forever, silently.
      new RegExp(String.raw`delete from ${table}\b`),
      `delete_my_account deletes from ${table} — that changes other members' records`,
    );
  }
});

test('profiles no longer has a foreign key to auth.users', () => {
  // The tombstone mechanism in one line: without this, deleting the auth user
  // cascades the profile away and every anonymised reference dies with it.
  const schema = read('supabase/schema.sql');
  const table = schema.match(/create table profiles \([\s\S]*?\n\);/);
  assert.ok(table, 'could not find the profiles table');
  assert.doesNotMatch(
    table[0],
    /references auth\.users/,
    'profiles references auth.users again — account deletion would take the shell with it (F-243)',
  );
});

/**
 * The privacy policy and the counters have to agree (F-247).
 *
 * The policy promised "we run no analytics" before funnel counting existed.
 * Shipping counters and leaving that sentence standing would have made it
 * false — the same defect account deletion introduced in that file hours
 * earlier, when scrubbing the profile instead of deleting it quietly falsified
 * the deleted-comments retention claim.
 *
 * A BICONDITIONAL, like the video one above: counters without the disclosure is
 * a policy that lies, and the disclosure without counters is a policy that
 * over-claims what it collects. Dropping the table later without fixing the
 * copy fails here.
 */
test('the privacy policy describes counting if and only if counters exist', () => {
  const schema = read('supabase/schema.sql');
  const policy = read('src/app/legal/privacy.component.html');

  const countersExist = /create table public\.funnel_counters/.test(schema);
  const policyDescribesCounting = /daily counts of how often/i.test(policy);

  assert.equal(
    policyDescribesCounting,
    countersExist,
    countersExist
      ? 'funnel_counters exists but the privacy policy does not mention counting (F-247)'
      : 'the privacy policy describes counting that no longer happens',
  );
});

/**
 * The archive disclosure and the archives themselves have to agree (F-146).
 *
 * Same shape as the counting biconditional above, and added for the same
 * reason: `deleted_chat_messages` retains the text of a message its author
 * asked to remove, indefinitely and past account deletion. A retention the
 * policy does not mention is the kind of thing that is only ever discovered by
 * someone who is already unhappy.
 *
 * Both directions matter. The table without the sentence is a policy that
 * omits a real retention; the sentence without the table over-claims what is
 * kept, which is a smaller sin and still a false statement about someone's
 * data.
 */
test('the privacy policy names chat archiving if and only if the archive exists', () => {
  const schema = read('supabase/schema.sql');
  const policy = read('src/app/legal/privacy.component.html');

  const archiveExists = /create table deleted_chat_messages/.test(schema);
  const policyNamesChat = /delete a comment or a chat message, its original text is kept/i.test(policy);

  assert.equal(
    policyNamesChat,
    archiveExists,
    archiveExists
      ? 'deleted_chat_messages exists but the privacy policy still names comments only (F-146)'
      : 'the privacy policy describes a chat archive that does not exist',
  );
});

/**
 * The push disclosure and the push machinery have to agree (WP-A2).
 *
 * Same biconditional shape as the two above. Web push routes every
 * notification through a browser vendor's push service — a third party the
 * policy did not previously name — with the payload end-to-end encrypted so
 * the vendor relays ciphertext. The table without the disclosure is a policy
 * that omits a real third party; the disclosure without the table claims a
 * capability that does not exist.
 */
test('the privacy policy names push delivery if and only if the token registry exists', () => {
  const schema = read('supabase/schema.sql');
  const policy = read('src/app/legal/privacy.component.html');

  const registryExists = /create table device_push_tokens/.test(schema);
  const policyNamesPush = /push service/i.test(policy);

  assert.equal(
    policyNamesPush,
    registryExists,
    registryExists
      ? 'device_push_tokens exists but the privacy policy does not name push delivery (WP-A2)'
      : 'the privacy policy describes push delivery that does not exist',
  );
});

/**
 * The privacy policy names OpenAI iff receipt scanning exists.
 *
 * Receipt scanning sends a user's receipt photo to a third party trippy had
 * never used — the exact kind of new data flow a "no third-party analytics, no
 * ads, no tracking" policy must disclose. The `receipt_scans` rate-limit table
 * exists only for this feature, so its presence is the capability's tell: the
 * feature without the disclosure is a policy that hides a data flow; the
 * disclosure without the feature over-claims.
 */
test('the privacy policy names OpenAI if and only if receipt scanning exists', () => {
  const schema = read('supabase/schema.sql');
  const policy = read('src/app/legal/privacy.component.html');

  const featureExists = /create table receipt_scans/.test(schema);
  const policyNamesOpenAI = /OpenAI/.test(policy);

  assert.equal(
    policyNamesOpenAI,
    featureExists,
    featureExists
      ? 'receipt_scans exists but the privacy policy does not name OpenAI — the receipt image leaves the app undisclosed'
      : 'the privacy policy names OpenAI but receipt scanning does not exist',
  );
});

test('the policy still refuses third-party analytics and tracking', () => {
  // The part that must survive the rewrite. "No analytics" became "no
  // third-party analytics" so the sentence could stay true — that is a
  // narrowing, and this pins that it did not narrow to nothing.
  const policy = read('src/app/legal/privacy.component.html');
  assert.match(policy, /no third-party analytics/i, 'the third-party analytics promise is gone');
  assert.match(policy, /no advertising/i, 'the advertising promise is gone');
  assert.match(policy, /no tracking cookies/i, 'the tracking-cookie promise is gone');
});

test('the counters hold nothing that identifies anyone', () => {
  // The claim the policy now makes, checked against the schema that has to
  // honour it. A user_id column added here later would make the policy false
  // without anyone editing the policy.
  const schema = read('supabase/schema.sql');
  const table = schema.match(/create table public\.funnel_counters \([\s\S]*?\n\);/);
  assert.ok(table, 'funnel_counters is not declared in schema.sql');
  for (const forbidden of ['user_id', 'session', 'ip_', 'user_agent', 'experience_id']) {
    assert.ok(
      !table[0].includes(forbidden),
      `funnel_counters gained a ${forbidden} column — the privacy policy says there are none`,
    );
  }
});

/**
 * The privacy policy describes demo mode iff the demo account exists.
 *
 * Demo mode signs a visitor into a SHARED, fictional account — a model the
 * policy's "your email, your display name, your password" bullet does not
 * describe, and the terms' "keep your password to yourself" clause
 * contradicts. The `demo_accounts` table exists only for this feature, so its
 * presence is the tell: the feature without the paragraph is a policy that
 * hides an account model; the paragraph without the feature over-claims.
 */
test('the privacy policy describes demo mode if and only if the demo account exists', () => {
  const schema = read('supabase/schema.sql');
  const policy = read('src/app/legal/privacy.component.html');

  const featureExists = /create table public\.demo_accounts/.test(schema);
  const policyDescribesDemo = /Demo mode/.test(policy);

  assert.equal(
    policyDescribesDemo,
    featureExists,
    featureExists
      ? 'demo_accounts exists but the privacy policy has no "Demo mode" paragraph — a shared fictional account, undisclosed'
      : 'the privacy policy describes demo mode but demo_accounts does not exist',
  );
});
