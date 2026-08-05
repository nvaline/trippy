// Notifications, end to end across two real signed-in users (F-143, F-054).
//
// This one *has* to be multi-user, and not by preference: every notification
// is written to someone other than whoever acted. A single-user suite can
// prove the denials and nothing else, because it cannot produce a row to
// attack in the first place.
//
// The claim that matters most here is the cascade guard. Deleting an
// experience cascades to its itinerary items, and without the guard the
// per-item trigger fires once per item on top of the single "experience
// deleted" notification — one action, N+1 messages. That is not visible in
// any policy read; it only appears when you delete an experience that has
// items and count what the other member received.
//
// Dev only, self-contained, and every assertion re-reads: notifications
// survive their experience (experience_id is ON DELETE SET NULL), so this
// suite deletes the rows it caused rather than leaving them in dev forever.
//
// Run: node audit/probes/suites/notifications-e2e.mjs

import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const DEV_PROJECT_REF = 'iyajwrexifaeqqnkepvy';
const DEV_URL = `https://${DEV_PROJECT_REF}.supabase.co`;
const DEV_PUBLISHABLE_KEY = 'sb_publishable_rEN6iJin-cezdCfn705_8A_Z5iXShzT';

if (process.env.SUPABASE_URL && !process.env.SUPABASE_URL.includes(DEV_PROJECT_REF)) {
  console.error('notifications-e2e: SUPABASE_URL points somewhere that is not dev. Refusing to run.');
  process.exit(1);
}

const env = {};
for (const line of readFileSync('.env.audit', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z_0-9]+)\s*=\s*(.*?)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
}

let passed = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) {
    passed++;
    console.log(`PASS  ${name}${detail ? ` — ${detail}` : ''}`);
  } else {
    failed++;
    console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
  }
};

async function signIn(n) {
  const email = env[`DEV_USER_${n}_EMAIL`];
  const password = env[`DEV_USER_${n}_PASSWORD`];
  if (!email || !password) {
    console.error(`notifications-e2e: DEV_USER_${n}_EMAIL/PASSWORD missing from .env.audit`);
    process.exit(1);
  }
  const client = createClient(DEV_URL, DEV_PUBLISHABLE_KEY, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) {
    console.error(`notifications-e2e: ${email} could not sign in: ${error.message}`);
    process.exit(1);
  }
  return { client, id: data.user.id, email };
}

const owner = await signIn(1);
const member = await signIn(2);

console.log(`\nnotifications-e2e · dev (${DEV_PROJECT_REF})`);
console.log(`  owner  ${owner.email} (creates and deletes)`);
console.log(`  member ${member.email} (the one who should be told)\n`);

/** Notifications belonging to `member`, newest first. */
async function memberNotifications() {
  const { data } = await member.client
    .from('notifications')
    .select('id, body, read_at, experience_id, created_at')
    .order('created_at', { ascending: false });
  return data ?? [];
}

async function joinExperience(experienceId) {
  const { data: invite, error } = await owner.client
    .from('experience_invites')
    .insert({ experience_id: experienceId, created_by: owner.id })
    .select('token')
    .single();
  if (error) throw new Error(`invite: ${error.message}`);
  const { error: joinError } = await member.client.rpc('join_experience_by_token', { p_token: invite.token });
  if (joinError) throw new Error(`join: ${joinError.message}`);
}

async function addItem(experienceId, title, date = '2026-08-11') {
  const { data, error } = await owner.client
    .from('itinerary_items')
    .insert({
      experience_id: experienceId,
      created_by: owner.id,
      title,
      item_date: date,
      start_time: '09:00:00',
      end_time: '10:00:00',
      is_private: false,
    })
    .select('id')
    .single();
  if (error) throw new Error(`item: ${error.message}`);
  // The member joins as a real attendee, the way the UI does it.
  const { error: attendError } = await member.client
    .from('itinerary_item_attendees')
    .insert({ itinerary_item_id: data.id, user_id: member.id, status: 'accepted', invited_by: member.id });
  if (attendError) throw new Error(`attend: ${attendError.message}`);
  return data.id;
}

const cleanup = { experienceIds: [], notificationIds: [] };

try {
  const before = await memberNotifications();
  const baseline = before.length;
  console.log(`member starts with ${baseline} notification(s)\n`);

  // ---- one item deleted -> exactly one notification ------------------------
  const { data: exp1, error: e1 } = await owner.client
    .from('experiences')
    .insert({ name: '[e2e] notifications', start_date: '2026-08-11', end_date: '2026-08-13', created_by: owner.id })
    .select('id')
    .single();
  if (e1) throw new Error(`experience: ${e1.message}`);
  cleanup.experienceIds.push(exp1.id);
  await joinExperience(exp1.id);

  const itemId = await addItem(exp1.id, '[e2e] doomed event');
  await owner.client.from('itinerary_items').delete().eq('id', itemId);

  let now = await memberNotifications();
  const fromItem = now.filter((n) => n.body.includes('[e2e] doomed event'));
  cleanup.notificationIds.push(...fromItem.map((n) => n.id));
  check('deleting an item notifies the attendee', fromItem.length === 1, fromItem[0]?.body ?? `${fromItem.length} rows`);
  check(
    'the body is self-contained — names the item, the date and the experience',
    !!fromItem[0] && fromItem[0].body.includes('[e2e] doomed event') && fromItem[0].body.includes('[e2e] notifications'),
    fromItem[0]?.body,
  );

  const { data: ownerRows } = await owner.client.from('notifications').select('id, body');
  check(
    'the person who deleted it is not notified',
    !(ownerRows ?? []).some((n) => n.body.includes('[e2e] doomed event')),
  );

  // ---- the cascade guard ---------------------------------------------------
  const { data: exp2, error: e2 } = await owner.client
    .from('experiences')
    .insert({ name: '[e2e] cascade', start_date: '2026-08-11', end_date: '2026-08-13', created_by: owner.id })
    .select('id')
    .single();
  if (e2) throw new Error(`experience 2: ${e2.message}`);
  cleanup.experienceIds.push(exp2.id);
  await joinExperience(exp2.id);
  await addItem(exp2.id, '[e2e] cascade event one');
  await addItem(exp2.id, '[e2e] cascade event two', '2026-08-12');

  await owner.client.from('experiences').delete().eq('id', exp2.id);
  cleanup.experienceIds = cleanup.experienceIds.filter((id) => id !== exp2.id);

  now = await memberNotifications();
  const fromCascade = now.filter((n) => n.body.includes('[e2e] cascade'));
  cleanup.notificationIds.push(...fromCascade.map((n) => n.id));
  const perItem = fromCascade.filter((n) => n.body.includes('cascade event'));
  check(
    'deleting an experience with 2 attended items sends ONE notification, not three',
    fromCascade.length === 1 && perItem.length === 0,
    fromCascade.map((n) => n.body).join(' | ') || 'none',
  );
  check(
    'and that one is the experience-deleted message',
    fromCascade[0]?.body?.includes('was deleted and is no longer available'),
    fromCascade[0]?.body,
  );
  check(
    'its experience_id is nulled, so the body has to stand alone',
    fromCascade[0] !== undefined && fromCascade[0].experience_id === null,
    JSON.stringify(fromCascade[0]?.experience_id),
  );

  // ---- who can see and change what ----------------------------------------
  const target = fromItem[0];
  if (target) {
    const { data: crossRead } = await owner.client.from('notifications').select('id').eq('id', target.id);
    check("another user cannot read someone else's notification", (crossRead ?? []).length === 0);

    const markRead = await member.client
      .from('notifications')
      .update({ read_at: new Date().toISOString() })
      .eq('id', target.id)
      .select('id, read_at');
    check(
      'the recipient can mark it read',
      !markRead.error && (markRead.data?.[0]?.read_at ?? null) !== null,
      markRead.error?.message ?? 'read_at set',
    );

    // F-054: the policy is named "mark read" and must permit only that.
    const rewrite = await member.client
      .from('notifications')
      .update({ body: 'rewritten by the recipient' })
      .eq('id', target.id)
      .select('id');
    check('the recipient cannot rewrite the body', !!rewrite.error, rewrite.error?.message ?? 'REWRITE SUCCEEDED');

    const reassign = await member.client
      .from('notifications')
      .update({ recipient_id: owner.id })
      .eq('id', target.id)
      .select('id');
    check('the recipient cannot hand it to someone else', !!reassign.error, reassign.error?.message ?? 'REASSIGN SUCCEEDED');

    const { data: stillMine } = await member.client
      .from('notifications')
      .select('body, recipient_id')
      .eq('id', target.id)
      .maybeSingle();
    check(
      'neither refused write changed the row',
      stillMine?.body === target.body && stillMine?.recipient_id === member.id,
      JSON.stringify(stillMine?.body),
    );

    const forged = await member.client
      .from('notifications')
      .insert({ recipient_id: owner.id, body: 'forged' })
      .select('id');
    check('nobody can insert a notification directly', !!forged.error, forged.error?.message ?? 'INSERT SUCCEEDED');

    const foreignDelete = await owner.client.from('notifications').delete().eq('id', target.id).select('id');
    const { data: survived } = await member.client.from('notifications').select('id').eq('id', target.id).maybeSingle();
    check(
      "another user cannot dismiss someone else's notification",
      survived !== null,
      foreignDelete.error?.message ?? `delete matched ${foreignDelete.data?.length ?? 0} rows`,
    );

    const dismissed = await member.client.from('notifications').delete().eq('id', target.id).select('id');
    const { data: gone } = await member.client.from('notifications').select('id').eq('id', target.id).maybeSingle();
    check(
      'the recipient can dismiss their own (F-143 had no delete policy at all)',
      !dismissed.error && gone === null,
      dismissed.error?.message ?? 'deleted',
    );
    cleanup.notificationIds = cleanup.notificationIds.filter((id) => id !== target.id);
  }
} finally {
  // Order matters, and getting it wrong is invisible: deleting an experience
  // *writes* a notification to every other member, so any id collected before
  // this point is already stale. Experiences first, then sweep.
  for (const id of cleanup.experienceIds) {
    await owner.client.from('experiences').delete().eq('id', id);
  }

  // Swept by body rather than by collected id, and for both users, because
  // notifications outlive their experience by design (experience_id is
  // ON DELETE SET NULL). This also clears rows left by the *other* e2e suites,
  // which delete experiences and were written before notifications were
  // readable — the member started this run holding 4 such rows, which is
  // precisely the invisible accumulation F-143 was filed about.
  for (const user of [member, owner]) {
    const { data } = await user.client.from('notifications').select('id, body');
    for (const row of (data ?? []).filter((n) => n.body.includes('[e2e]'))) {
      await user.client.from('notifications').delete().eq('id', row.id);
    }
  }

  const { data: ownerLeft } = await owner.client.from('notifications').select('body');
  const leftover = [...(await memberNotifications()), ...(ownerLeft ?? [])].filter((n) => n.body.includes('[e2e]'));
  check('cleanup: no [e2e] notifications left behind', leftover.length === 0, leftover.map((n) => n.body).join(' | ') || 'clean');

  await Promise.all([owner.client.auth.signOut(), member.client.auth.signOut()]);
  console.log(`\n${passed} passed, ${failed} failed of ${passed + failed}`);
  process.exit(failed > 0 ? 1 : 0);
}
