// The version lever's boundary (WP-A5 / AS-23), executed against dev.
//
// Two properties that a code read cannot settle:
//   1. ANON can read the floor — the forced-upgrade screen renders before
//      sign-in, so if anon could not read client_requirements a too-old native
//      client could never learn it must update. This is the one table whose
//      anon-readability is a feature, so it is asserted, not assumed.
//   2. No client role — anon OR authenticated — can write it. The value
//      changes only by migration; a client that could raise or lower the floor
//      could brick or un-gate every other client.
//
// A PostgREST write that RLS/privilege filtered to zero rows can still answer
// 204, so every "refused" is checked by re-reading the value.
//
// Run: node audit/probes/suites/client-requirements-e2e.mjs

import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const DEV_PROJECT_REF = 'iyajwrexifaeqqnkepvy';
const DEV_URL = `https://${DEV_PROJECT_REF}.supabase.co`;
const DEV_PUBLISHABLE_KEY = 'sb_publishable_rEN6iJin-cezdCfn705_8A_Z5iXShzT';

if (process.env.SUPABASE_URL && !process.env.SUPABASE_URL.includes(DEV_PROJECT_REF)) {
  console.error('client-requirements-e2e: SUPABASE_URL points somewhere that is not dev. Refusing to run.');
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

// Anon: the publishable key with NO sign-in — the state a native app is in
// before anyone logs in.
const anon = createClient(DEV_URL, DEV_PUBLISHABLE_KEY, { auth: { persistSession: false } });

const authed = createClient(DEV_URL, DEV_PUBLISHABLE_KEY, { auth: { persistSession: false } });
const { data: signIn, error: authError } = await authed.auth.signInWithPassword({
  email: env.DEV_USER_1_EMAIL,
  password: env.DEV_USER_1_PASSWORD,
});
if (authError || !signIn.user) {
  console.error(`client-requirements-e2e: sign-in failed: ${authError?.message}`);
  process.exit(1);
}

try {
  // ---- anon can read the floor (the feature) ------------------------------
  {
    const { data, error } = await anon.from('client_requirements').select('platform, min_build');
    const platforms = (data ?? []).map((r) => r.platform).sort();
    check(
      'ANON can read the version floor — the upgrade screen works before sign-in',
      !error && platforms.length === 2 && platforms[0] === 'android' && platforms[1] === 'ios',
      JSON.stringify(data),
    );
  }

  {
    const { data, error } = await authed.from('client_requirements').select('platform, min_build');
    check('a signed-in user can read it too', !error && (data ?? []).length === 2);
  }

  // ---- nobody may write it ------------------------------------------------
  const original = 0; // both rows seed at 0

  for (const [label, client] of [
    ['anon', anon],
    ['authenticated', authed],
  ]) {
    {
      const { error } = await client.from('client_requirements').update({ min_build: 999 }).eq('platform', 'ios');
      const { data } = await anon.from('client_requirements').select('min_build').eq('platform', 'ios').single();
      check(
        `${label} cannot RAISE the floor — refused, verified by re-read`,
        error?.code === '42501' && data?.min_build === original,
        `code=${error?.code ?? 'none'} value=${data?.min_build}`,
      );
    }

    {
      const { error } = await client.from('client_requirements').delete().eq('platform', 'android');
      const { data } = await anon.from('client_requirements').select('platform').eq('platform', 'android');
      check(
        `${label} cannot DELETE a floor row — refused, verified by re-read`,
        error?.code === '42501' && (data ?? []).length === 1,
        `code=${error?.code ?? 'none'} still-present=${(data ?? []).length === 1}`,
      );
    }

    {
      const { error } = await client
        .from('client_requirements')
        .insert({ platform: 'ios', min_build: 999 });
      check(`${label} cannot INSERT a floor row — refused by privilege`, error?.code === '42501', error?.code ?? 'none');
    }
  }
} finally {
  await authed.auth.signOut();
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
