// The GoTrue half of the /auth/confirm contract, proven without sending mail.
//
// Since 2026-08-27 the Confirm-signup email template links to
//   {{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email&next={{ .RedirectTo }}
// and the client exchanges that hash with `verifyOtp({ token_hash, type })`.
// Every assumption in that sentence is GoTrue's behaviour, not ours, and the
// one this suite exists to settle is the least obvious: that `type: 'email'`
// accepts a SIGNUP confirmation token (Supabase's docs rely on it; the
// auth-js type union merely permits it).
//
// No email is involved. The service role's `generateLink` hands back the same
// `hashed_token` the template would have embedded, so the whole exchange runs
// against dev with nothing in any inbox — which is also why it can assert the
// failure cases a real inbox would make expensive: a corrupted hash, the wrong
// type, and a second use.
//
// Dev only: the throwaway account it creates is destroyed at the end. The
// service-role key is on the desktop's .env.audit and not (last recorded) on
// the Mac's — see `node scripts/whereami.mjs`.
//
// Run: npm run audit:e2e:email-confirm
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const DEV_PROJECT_REF = 'iyajwrexifaeqqnkepvy';
const DEV_URL = `https://${DEV_PROJECT_REF}.supabase.co`;
const DEV_PUBLISHABLE_KEY = 'sb_publishable_rEN6iJin-cezdCfn705_8A_Z5iXShzT';

if (process.env.SUPABASE_URL && !process.env.SUPABASE_URL.includes(DEV_PROJECT_REF)) {
  console.error('email-confirm-e2e: SUPABASE_URL points somewhere that is not dev. Refusing to run.');
  process.exit(1);
}

const env = {};
for (const line of readFileSync('.env.audit', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z_0-9]+)\s*=\s*(.*?)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
}
if (!env.SUPABASE_SERVICE_ROLE_DEV) {
  console.error('email-confirm-e2e: SUPABASE_SERVICE_ROLE_DEV missing from .env.audit (generateLink needs it).');
  process.exit(1);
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

/** What the browser has: the publishable key and no session. */
function fresh() {
  return createClient(DEV_URL, DEV_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

const admin = createClient(DEV_URL, env.SUPABASE_SERVICE_ROLE_DEV, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const email = `probe-confirm-${randomUUID().slice(0, 8)}@trippy.local`;
const password = `Probe!${randomUUID().slice(0, 12)}`;
const redirectTo = 'https://itrippy.net/join/probe-token';
let userId = null;

console.log(`email-confirm-e2e · dev (${DEV_PROJECT_REF})`);
console.log(`  subject: ${email} (created for this run)\n`);

try {
  // ---- the token the template would have embedded ---------------------------
  const { data: link, error: linkError } = await admin.auth.admin.generateLink({
    type: 'signup',
    email,
    password,
    options: { redirectTo },
  });
  if (linkError || !link?.user) {
    throw new Error(`generateLink(signup): ${linkError?.message ?? 'no user returned'}`);
  }
  userId = link.user.id;
  const hashedToken = link.properties?.hashed_token;
  check('generateLink(signup) returns a hashed_token', typeof hashedToken === 'string' && hashedToken.length > 0);

  // Informative, not a gate: this is the URL the OLD template put in the mail —
  // GoTrue's own origin, with the redirect riding on it. The template no
  // longer uses it, which is the whole change.
  const actionLink = link.properties?.action_link ?? '';
  check(
    'the ConfirmationURL GoTrue would have emailed is on supabase.co, not ours',
    actionLink.startsWith(`${DEV_URL}/auth/v1/verify`),
    actionLink.slice(0, 60) + '…',
  );

  const { data: before } = await admin.auth.admin.getUserById(userId);
  console.log(`  email_confirmed_at before the exchange: ${before?.user?.email_confirmed_at ?? 'null'}`);
  const wasUnconfirmed = !before?.user?.email_confirmed_at;
  check(
    'the throwaway starts unconfirmed (so the exchange below has something to prove)',
    wasUnconfirmed,
    wasUnconfirmed ? '' : 'dev auto-confirmed it — the email_confirmed_at assertion below is weakened',
  );

  // ---- fail first ------------------------------------------------------------
  {
    const client = fresh();
    const corrupted = `${hashedToken.slice(0, -4)}dead`;
    const { data, error } = await client.auth.verifyOtp({ token_hash: corrupted, type: 'email' });
    check('fail-first: a corrupted token_hash is refused', !!error && !data?.session, error?.message ?? '');
  }
  {
    const client = fresh();
    const { data, error } = await client.auth.verifyOtp({ token_hash: hashedToken, type: 'recovery' });
    check(
      'a signup hash presented as type=recovery is refused (the client whitelist is not the only thing keeping types apart)',
      !!error && !data?.session,
      error?.message ?? '',
    );
  }

  // ---- the exchange the component makes -----------------------------------
  const client = fresh();
  const { data: exchanged, error: exchangeError } = await client.auth.verifyOtp({
    token_hash: hashedToken,
    type: 'email',
  });
  check(
    'verifyOtp(type=email) exchanges a signup token_hash for a session',
    !exchangeError && !!exchanged?.session,
    exchangeError?.message ?? '',
  );
  check('the session belongs to the throwaway account', exchanged?.session?.user?.email === email);

  const { data: after } = await admin.auth.admin.getUserById(userId);
  check(
    'email_confirmed_at is set after the exchange',
    !!after?.user?.email_confirmed_at,
    after?.user?.email_confirmed_at ?? 'null',
  );

  // The session is a real one: it can read its own profile through RLS.
  const { data: profile, error: profileError } = await client.from('profiles').select('id').eq('id', userId).maybeSingle();
  check('the session reads its own profile row', !profileError && profile?.id === userId, profileError?.message ?? '');

  // ---- once only -------------------------------------------------------------
  {
    const again = fresh();
    const { data, error } = await again.auth.verifyOtp({ token_hash: hashedToken, type: 'email' });
    check('the same token_hash cannot be exchanged twice', !!error && !data?.session, error?.message ?? '');
  }

  await client.auth.signOut();
} catch (err) {
  failed++;
  console.log(`FAIL  ${err.message}`);
} finally {
  // ---- cleanup, verified by re-read -----------------------------------------
  //
  // profiles carries no FK to auth.users (F-243), so deleting the auth user
  // leaves the profile row; the service role removes it directly. Both
  // removals are re-read rather than trusted.
  if (userId) {
    const { error: deleteError } = await admin.auth.admin.deleteUser(userId);
    const { data: gone, error: goneError } = await admin.auth.admin.getUserById(userId);
    check(
      'cleanup: throwaway auth user deleted (re-read)',
      !deleteError && (!!goneError || !gone?.user),
      deleteError?.message ?? '',
    );

    await admin.from('profiles').delete().eq('id', userId);
    const { data: leftover } = await admin.from('profiles').select('id').eq('id', userId);
    check('cleanup: throwaway profile row removed (re-read)', (leftover ?? []).length === 0);
  }

  console.log(`\n${passed} passed, ${failed} failed of ${passed + failed}`);
  process.exit(failed > 0 ? 1 : 0);
}
