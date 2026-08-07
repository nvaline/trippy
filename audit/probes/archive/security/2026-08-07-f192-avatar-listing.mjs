// F-192, settled with an object actually present (round 20, 2026-08-07).
//
// F-192 says the "avatar images are publicly readable" policy is the only one
// in the schema with no `to <role>` clause, so it defaults to `public` and
// admits `anon` — making an unauthenticated bucket listing a user-id and
// headcount oracle. Round 16's evidence was "HTTP 200, not 403" on an empty
// bucket. That is not discriminating: `storage/v1/object/list` answers 200
// with `[]` for the *media* bucket too, which has no anon policy at all.
//
// So: put one real object in the avatars bucket on dev, list it as anon, and
// remove it. If the listing names it, the policy admits anon; if it comes back
// empty, F-192's mechanism is wrong even though its reading of the SQL is right.
//
// Dev only. The uploaded object is deleted at the end.
//
// Run: node audit/probes/archive/security/2026-08-07-f192-avatar-listing.mjs

import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const DEV_PROJECT_REF = 'iyajwrexifaeqqnkepvy';
const DEV_URL = `https://${DEV_PROJECT_REF}.supabase.co`;
const DEV_PUBLISHABLE_KEY = 'sb_publishable_rEN6iJin-cezdCfn705_8A_Z5iXShzT';

const env = {};
for (const line of readFileSync('.env.audit', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z_0-9]+)\s*=\s*(.*?)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
}

const anon = createClient(DEV_URL, DEV_PUBLISHABLE_KEY, { auth: { persistSession: false } });
const authed = createClient(DEV_URL, DEV_PUBLISHABLE_KEY, { auth: { persistSession: false } });

const png = Uint8Array.from(
  atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='),
  (c) => c.charCodeAt(0),
);

const { data: session, error: signInError } = await authed.auth.signInWithPassword({
  email: env.DEV_USER_1_EMAIL,
  password: env.DEV_USER_1_PASSWORD,
});
if (signInError) { console.error(signInError.message); process.exit(1); }
const uid = session.user.id;

console.log(`baseline: anon list of avatars ->`, JSON.stringify((await anon.storage.from('avatars').list('', { limit: 100 })).data));

const { error: upErr } = await authed.storage.from('avatars').upload(`${uid}/avatar`, png, {
  contentType: 'image/png',
  upsert: true,
});
console.log('upload own avatar ->', upErr ? `denied: ${upErr.message}` : 'ok');

const { data: anonRoot, error: anonRootErr } = await anon.storage.from('avatars').list('', { limit: 100 });
console.log('anon list of avatars root ->', anonRootErr ? `denied: ${anonRootErr.message}` : JSON.stringify(anonRoot));

const { data: anonFolder } = await anon.storage.from('avatars').list(uid, { limit: 100 });
console.log(`anon list of avatars/${uid} ->`, JSON.stringify(anonFolder));

const { data: pub } = anon.storage.from('avatars').getPublicUrl(`${uid}/avatar`);
const res = await fetch(pub.publicUrl);
console.log('anon fetch of the public avatar URL ->', `HTTP ${res.status}`);

const { data: mediaList } = await anon.storage.from('media').list('', { limit: 100 });
console.log('control — anon list of the PRIVATE media bucket ->', JSON.stringify(mediaList));

const { error: rmErr } = await authed.storage.from('avatars').remove([`${uid}/avatar`]);
console.log('cleanup: avatar removed ->', rmErr ? rmErr.message : 'ok');
console.log('post-cleanup anon list ->', JSON.stringify((await anon.storage.from('avatars').list('', { limit: 100 })).data));
