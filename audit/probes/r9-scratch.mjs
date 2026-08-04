// Round-9 auth-lane scratch probes. Dev project only. Run directly:
//   node audit/probes/r9-scratch.mjs <step>
import { createClient } from '@supabase/supabase-js';
import { readFileSync } from 'node:fs';

const SB_URL = 'https://iyajwrexifaeqqnkepvy.supabase.co';
const KEY = 'sb_publishable_rEN6iJin-cezdCfn705_8A_Z5iXShzT';

const env = Object.fromEntries(
  readFileSync(new URL('../../.env.audit', import.meta.url), 'utf8')
    .split(/\r?\n/)
    .filter((l) => l.includes('='))
    .map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]),
);

const mk = () => createClient(SB_URL, KEY, { auth: { persistSession: false, autoRefreshToken: false } });

function show(label, { data, error }) {
  if (error) {
    console.log(`${label}: ERROR status=${error.status} code=${error.code ?? '(none)'} name=${error.name} msg=${JSON.stringify(error.message)}`);
    const extra = { ...error };
    delete extra.__isAuthError;
    console.log(`  raw keys: ${Object.keys(error).join(',')}  reasons=${JSON.stringify(error.reasons ?? null)}`);
  } else {
    console.log(`${label}: OK session=${data?.session ? 'yes' : 'no'} user=${data?.user?.id ?? '(none)'} identities=${JSON.stringify(data?.user?.identities?.length ?? null)} confirmed_at=${data?.user?.confirmed_at ?? null} created_at=${data?.user?.created_at ?? null}`);
  }
}

const step = process.argv[2];

if (step === 'signup-existing') {
  // Does signup reveal that an address is taken? (dev: confirmations OFF)
  const t0 = Date.now();
  const r = await mk().auth.signUp({ email: env.SUPABASE_AUDIT_EMAIL, password: 'not-the-real-one-9x', options: { data: { display_name: 'Enumeration Probe' } } });
  show(`signUp(existing address) [${Date.now() - t0}ms]`, r);
}

if (step === 'signup-weak') {
  const r = await mk().auth.signUp({ email: `r9-weak-${Date.now()}@trippy.local`, password: 'short7' });
  show('signUp(6-char password)', r);
  console.log('  full error JSON:', JSON.stringify(r.error, Object.getOwnPropertyNames(r.error ?? {})));
}

if (step === 'signup-throwaway') {
  const email = process.argv[3];
  const pw = process.argv[4];
  const c = mk();
  const r = await c.auth.signUp({ email, password: pw, options: { data: { display_name: 'Round Nine Throwaway' } } });
  show('signUp(new address)', r);
  if (r.data?.session) {
    const { data: prof, error: pe } = await c.from('profiles').select('id, display_name, avatar_url').eq('id', r.data.user.id).single();
    console.log('  profiles row:', JSON.stringify(prof), pe?.message ?? '');
    console.log('  user.email:', r.data.user.email, ' user_metadata:', JSON.stringify(r.data.user.user_metadata));
  }
}

if (step === 'reset-unknown') {
  const t0 = Date.now();
  const r = await mk().auth.resetPasswordForEmail(`r9-nobody-${Date.now()}@trippy.local`, { redirectTo: 'http://localhost:4200/reset-password' });
  show(`resetPasswordForEmail(unknown) [${Date.now() - t0}ms]`, r);
}

if (step === 'reset-known') {
  const t0 = Date.now();
  const r = await mk().auth.resetPasswordForEmail(process.argv[3], { redirectTo: 'http://localhost:4200/reset-password' });
  show(`resetPasswordForEmail(known) [${Date.now() - t0}ms]`, r);
}

if (step === 'update-password-no-current') {
  // Signed in normally (not via a recovery link): can the password be changed
  // with no proof of the current one, and is device B revoked?
  const [, , , email, oldPw, newPw] = process.argv;
  const a = mk();
  const b = mk();
  const ra = await a.auth.signInWithPassword({ email, password: oldPw });
  const rb = await b.auth.signInWithPassword({ email, password: oldPw });
  console.log('device A signed in:', !!ra.data.session, ' device B signed in:', !!rb.data.session);
  const up = await a.auth.updateUser({ password: newPw });
  show('A: updateUser({password}) with NO current password', up);
  // Is B still usable? Try an authenticated read, then a refresh.
  const readB = await b.from('profiles').select('id').eq('id', rb.data.user.id);
  console.log('B read after A changed the password:', readB.error ? `DENIED ${readB.error.message}` : `OK rows=${readB.data.length}`);
  const refB = await b.auth.refreshSession();
  console.log('B refreshSession after A changed the password:', refB.error ? `REVOKED: ${refB.error.message}` : 'STILL VALID');
  // Old password still work?
  const old = await mk().auth.signInWithPassword({ email, password: oldPw });
  console.log('sign-in with OLD password:', old.error ? `refused (${old.error.code})` : 'ACCEPTED — password did not change');
}

if (step === 'same-password') {
  const [, , , email, pw] = process.argv;
  const c = mk();
  await c.auth.signInWithPassword({ email, password: pw });
  show('updateUser to the SAME password', await c.auth.updateUser({ password: pw }));
}

if (step === 'signout-scope') {
  const [, , , email, pw] = process.argv;
  const a = mk();
  const b = mk();
  await a.auth.signInWithPassword({ email, password: pw });
  const rb = await b.auth.signInWithPassword({ email, password: pw });
  await a.auth.signOut();
  const refB = await b.auth.refreshSession();
  console.log('after A signOut() with no args, B refresh:', refB.error ? `REVOKED: ${refB.error.message}` : 'still valid');
  const readB = await b.from('profiles').select('id').eq('id', rb.data.user.id);
  console.log('  B rest read with its cached access token:', readB.error ? `denied ${readB.error.message}` : `OK rows=${readB.data.length} (access token still valid until exp)`);
}

if (step === 'stuffing') {
  // How many wrong-password attempts does GoTrue accept before throttling?
  const email = process.argv[3];
  let n = 0;
  for (; n < 40; n++) {
    const r = await mk().auth.signInWithPassword({ email, password: `wrong-${n}` });
    if (!r.error) { console.log(`attempt ${n}: UNEXPECTED SUCCESS`); break; }
    if (r.error.code !== 'invalid_credentials') {
      console.log(`attempt ${n}: throttled/other -> status=${r.error.status} code=${r.error.code} msg=${r.error.message}`);
      break;
    }
  }
  if (n === 40) console.log('40 consecutive wrong-password attempts, all answered invalid_credentials — no throttle hit');
}

if (step === 'unmapped-codes') {
  // Hunt for real error codes describeAuthError does not map.
  const c = mk();
  show('signInWithPassword(malformed email)', await c.auth.signInWithPassword({ email: 'not-an-email', password: 'whatever12' }));
  show('signUp(malformed email)', await c.auth.signUp({ email: 'nope@nope', password: 'whatever12' }));
  show('signUp(empty password)', await c.auth.signUp({ email: `r9-x-${Date.now()}@trippy.local`, password: '' }));
  show('updateUser(no session)', await c.auth.updateUser({ password: 'brand-new-pass-9' }));
  show('resetPasswordForEmail(malformed)', await c.auth.resetPasswordForEmail('not-an-email'));
  const stale = createClient(SB_URL, KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  show('refreshSession(bogus refresh token)', await stale.auth.refreshSession({ refresh_token: 'bogus-refresh-token' }));
}

if (step === 'verify-redirect') {
  // Read-only: where does GoTrue send a bogus token for each candidate redirect?
  const candidates = process.argv.slice(3);
  for (const cand of candidates) {
    const u = `${SB_URL}/auth/v1/verify?token=r9-bogus&type=recovery&redirect_to=${encodeURIComponent(cand)}`;
    const res = await fetch(u, { redirect: 'manual' });
    console.log(`${cand}\n   -> ${res.status} ${res.headers.get('location')}`);
  }
}
