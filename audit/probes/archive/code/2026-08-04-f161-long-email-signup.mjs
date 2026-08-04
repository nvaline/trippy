// F-161: can a long email address break signup? DEV ONLY (harness-enforced).
//
// handle_new_user falls back to `coalesce(metadata->>'display_name', new.email)`
// inserting into a column constrained to 80 characters. An address longer than
// that should make the trigger's insert violate the check, which aborts the
// auth.users insert entirely.
//
// Round 11 filed this PLAUSIBLE because it was read, not run. It is cheap to
// run and it pollutes nothing *while broken*: if the claim holds, the signup
// fails and no user is created. Only a passing run leaves a row behind, which
// is disclosed and handed to the owner to delete.
//
// The app's own signup always sends display_name metadata, so this exercises
// the fallback the way a direct API signup or an OAuth flow would.

import { readFileSync, existsSync } from 'node:fs';

const DEV_URL = 'https://iyajwrexifaeqqnkepvy.supabase.co';
const DEV_PUBLISHABLE_KEY = 'sb_publishable_rEN6iJin-cezdCfn705_8A_Z5iXShzT';

/** 81 characters before the @, so the whole address is well past 80. */
function longAddress() {
  const local = `f161-${'x'.repeat(76)}`;
  return `${local}@trippy.local`;
}

async function signUp(email) {
  const res = await fetch(`${DEV_URL}/auth/v1/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: DEV_PUBLISHABLE_KEY },
    // No `data` field: that is the point — the trigger's email fallback is
    // only reachable when signup sends no display_name.
    body: JSON.stringify({ email, password: 'f161-probe-password' }),
  });
  return { status: res.status, body: (await res.text()).slice(0, 220) };
}

export default [
  {
    name: 'signup-survives-an-email-longer-than-the-display-name-limit',
    expect: 'allow',
    async run() {
      const email = longAddress();
      if (email.length <= 80) {
        return { verdict: 'skip', detail: `test address is only ${email.length} chars` };
      }

      const res = await signUp(email);

      if (res.status >= 200 && res.status < 300) {
        return {
          verdict: 'allow',
          detail:
            `signup succeeded for a ${email.length}-char address — the trigger truncates. ` +
            `OWNER CLEANUP: delete dev auth user ${email}`,
        };
      }

      return {
        verdict: 'deny',
        detail:
          `signup REFUSED for a ${email.length}-char address (status ${res.status}) ${res.body} ` +
          '— handle_new_user produced a display_name its own table rejects, and no user was created',
      };
    },
  },
];
