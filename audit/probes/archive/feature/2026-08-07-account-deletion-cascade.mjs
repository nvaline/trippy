// Does deleting an `auth.users` row actually work? — F-243 / F-162 evidence.
//
// ## Why this exists
//
// `ACCEPTED.md`'s `deleted_comments` entry retains archived text "until the
// author's account is deleted", and F-060 added a cascade
// (`20260803185117_deleted_comments_cascade_on_account_deletion.sql`) so the
// archive "no longer blocks a future account-deletion path". That cascade has
// **never been exercised** — nobody has ever deleted an account here, because
// there is no path that does it.
//
// The static answer, from `supabase/schema.sql` on 2026-08-07: **28 foreign keys
// reference a user identity, and 22 of them declare no ON DELETE at all**, which
// in Postgres means NO ACTION — the delete is refused while a referencing row
// exists. `profiles.id` cascades from `auth.users`, so deleting the auth row
// deletes the profile row, and *that* is what the 22 refuse.
//
// So the prediction this probe exists to falsify:
//
//   1. A brand-new user who has done nothing deletes cleanly (only `profiles`,
//      which cascades).
//   2. A user who has joined a single experience CANNOT be deleted, and the
//      error names `experience_members_user_id_fkey`.
//
// If (2) fails to reproduce, the static reading is wrong and F-243's scope
// changes completely — which is the whole reason to run it rather than assert it.
//
// ## Why it is not a suite probe
//
// It would fail every round until account deletion is designed, and a suite that
// always fails blocks every lane. Archive: one-shot evidence, kept so the claim
// can be re-read.
//
// ## It needs a service-role key, which this machine does not have
//
// Deleting an `auth.users` row is an admin operation — no client role can do it,
// by design. Set SUPABASE_SERVICE_ROLE_KEY (dev project only) and run:
//
//   node audit/probes/archive/feature/2026-08-07-account-deletion-cascade.mjs
//
// It creates its own throwaway accounts and removes everything it made.

import { createClient } from '@supabase/supabase-js';
import { readFileSync } from 'node:fs';

const DEV_URL = 'https://iyajwrexifaeqqnkepvy.supabase.co';

// Hard-coded to dev, the same way scripts/audit-probe.mjs is: an experiment that
// deletes users must never be able to point at production by environment.
function loadKey() {
  let key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) {
    try {
      const env = readFileSync('.env.audit', 'utf8');
      key = /^SUPABASE_SERVICE_ROLE_KEY=(.*)$/m.exec(env)?.[1]?.trim();
    } catch {
      /* .env.audit is optional */
    }
  }
  if (!key) {
    console.error(
      'SUPABASE_SERVICE_ROLE_KEY is not set (env or .env.audit).\n\n' +
        'This probe deletes auth.users rows, which no client role can do. It cannot run\n' +
        'from a machine that only has the SUPABASE_AUDIT_* pair — which, as of 2026-08-07,\n' +
        'is this one. The static analysis in F-162 stands in for it until then.',
    );
    process.exit(2);
  }
  return key;
}

const admin = createClient(DEV_URL, loadKey(), {
  auth: { persistSession: false, autoRefreshToken: false },
});

const stamp = Date.now();
const created = { users: [], experiences: [] };
const results = [];

function record(name, expected, actual, detail) {
  const pass = expected === actual;
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}  expected ${expected}, got ${actual}${detail ? ` — ${detail}` : ''}`);
}

async function makeUser(label) {
  const email = `del-probe-${label}-${stamp}@trippy.local`;
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password: `probe-${stamp}-pw`,
    email_confirm: true,
    user_metadata: { display_name: `Delete probe ${label}` },
  });
  if (error) throw new Error(`could not create ${label}: ${error.message}`);
  created.users.push(data.user.id);
  return data.user.id;
}

/** Attempts the delete. Returns null on success, or the error message. */
async function tryDelete(userId) {
  const { error } = await admin.auth.admin.deleteUser(userId);
  if (!error) {
    created.users = created.users.filter((id) => id !== userId);
    return null;
  }
  return error.message;
}

try {
  // ---- 1. Baseline: a user who has done nothing.
  //
  // Only a `profiles` row exists, and that FK cascades from auth.users. If this
  // fails, something more fundamental is wrong than the 22 blocking FKs.
  const untouched = await makeUser('untouched');
  const baselineError = await tryDelete(untouched);
  record(
    'brand-new user with no activity deletes cleanly',
    'success',
    baselineError === null ? 'success' : 'refused',
    baselineError ?? '',
  );

  // ---- 2. The minimal realistic user: one experience membership.
  //
  // Joining an experience is the least a real account can have done, and
  // `experience_members.user_id` is one of the 22 NO ACTION FKs. Predicted to
  // refuse, naming that constraint.
  const member = await makeUser('member');
  const { data: experience, error: expError } = await admin
    .from('experiences')
    .insert({ name: `[del probe] ${stamp}`, created_by: member, start_date: '2026-08-10', end_date: '2026-08-11' })
    .select('id')
    .single();
  if (expError) throw new Error(`could not create the fixture experience: ${expError.message}`);
  created.experiences.push(experience.id);

  // The creator trigger may already have added the membership; make sure.
  await admin
    .from('experience_members')
    .upsert({ experience_id: experience.id, user_id: member, role: 'owner' }, { onConflict: 'experience_id,user_id' });

  const memberError = await tryDelete(member);
  record(
    'user who joined one experience is REFUSED',
    'refused',
    memberError === null ? 'success' : 'refused',
    memberError ?? 'delete succeeded — the static reading of 22 blocking FKs is WRONG',
  );

  if (memberError) {
    const names = memberError.match(/[a-z_]+_fkey/g) ?? [];
    record(
      'the refusal names a foreign key, so the blocker is identifiable',
      'named',
      names.length > 0 ? 'named' : 'unnamed',
      names.join(', ') || memberError,
    );
    console.log(`\n  The constraint that blocked: ${names.join(', ') || '(not named in the message)'}`);
  }
} catch (error) {
  console.error(`\nProbe aborted: ${error.message}`);
  results.push({ name: 'probe ran to completion', pass: false, detail: error.message });
} finally {
  // ---- Cleanup. Experiences first: their rows reference the users.
  for (const id of created.experiences) {
    await admin.from('experiences').delete().eq('id', id);
  }
  for (const id of created.users) {
    const { error } = await admin.auth.admin.deleteUser(id);
    if (error) {
      console.error(
        `\n  CLEANUP FAILED for ${id}: ${error.message}\n` +
          '  Remove it by hand in the dev dashboard — a probe that leaves accounts behind is\n' +
          '  the thing audit/AUDITOR-CONVENTIONS.md rule 2 is about.',
      );
    }
  }
  const failed = results.filter((r) => !r.pass).length;
  console.log(`\n${results.length - failed} passed, ${failed} failed of ${results.length}`);
  process.exit(failed > 0 ? 1 : 0);
}
