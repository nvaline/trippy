// Round-8 auth-lane probes. DEV ONLY (the harness enforces it).
//
// These cover identity questions that reading the schema cannot answer:
//  - what `handle_new_user` actually defaults `display_name` to
//  - whether `normalize_search_email`'s punctuation-insensitivity, which the
//    friend search relies on, is matched anywhere on the *sign-in* side
//  - what scope `auth.signOut()` uses when called with no arguments, which is
//    how `AuthService.signOut()` calls it
//
// No probe here sends a magic-link email. The identity probe uses
// `shouldCreateUser: false`, which makes GoTrue refuse an unknown address
// before it queues anything, so nothing reaches Supabase's shared sender and
// no rate limit is consumed.
//
// The signOut probe is deliberately LAST: it revokes the audit user's refresh
// tokens project-wide, including the harness's own session.

import { createClient } from '@supabase/supabase-js';
import { readFileSync, existsSync } from 'node:fs';

const DEV_URL = 'https://iyajwrexifaeqqnkepvy.supabase.co';
const DEV_PUBLISHABLE_KEY = 'sb_publishable_rEN6iJin-cezdCfn705_8A_Z5iXShzT';

function creds() {
  const env = { ...process.env };
  if (existsSync('.env.audit')) {
    for (const line of readFileSync('.env.audit', 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
      if (m && !(m[1] in process.env)) env[m[1]] = m[2];
    }
  }
  return { email: env.SUPABASE_AUDIT_EMAIL, password: env.SUPABASE_AUDIT_PASSWORD };
}

/** "a.b+c@x.com" -> "abc@x.com": the same transform normalize_search_email applies. */
function normalizeLikeDb(email) {
  const [local, domain] = email.toLowerCase().split('@');
  return local.replace(/[^a-z0-9]/g, '') + '@' + domain;
}

export default [
  {
    name: 'auth-own-profile-row-exists',
    expect: 'allow',
    async run({ authed, userId, state }) {
      const res = await authed.from('profiles').select('id, display_name, avatar_url').eq('id', userId).single();
      state.myProfile = res.data;
      return {
        verdict: res.data ? 'allow' : 'deny',
        detail: res.data ? `display_name=${JSON.stringify(res.data.display_name)}` : res.error?.message,
      };
    },
  },
  {
    name: 'auth-display-name-defaults-to-raw-email',
    expect: 'allow',
    async run({ state }) {
      const { email } = creds();
      const dn = state.myProfile?.display_name ?? '';
      // handle_new_user: coalesce(raw_user_meta_data->>'display_name', new.email)
      // and nothing in the app ever sets raw_user_meta_data.
      return {
        verdict: 'allow',
        detail:
          dn === email
            ? `display_name IS the raw email (${dn}) — rendered to every co-member`
            : `display_name was edited to ${JSON.stringify(dn)}; the DEFAULT is still the raw email`,
      };
    },
  },
  {
    name: 'auth-other-members-display-names',
    expect: 'allow',
    async run({ authed, experienceId }) {
      const res = await authed
        .from('experience_members')
        .select('user_id, profiles ( display_name )')
        .eq('experience_id', experienceId);
      if (res.error) return { verdict: 'deny', detail: res.error.message };
      const names = res.data.map((r) => r.profiles?.display_name);
      const emailShaped = names.filter((n) => typeof n === 'string' && /@/.test(n));
      return {
        verdict: 'allow',
        detail: `${emailShaped.length}/${names.length} member display_names are email addresses: ${JSON.stringify(names)}`,
      };
    },
  },
  {
    name: 'auth-every-display-name-is-readable-by-any-signed-in-user',
    expect: 'allow',
    async run({ authed }) {
      // `profiles` is readable by every authenticated user (an ACCEPTED tradeoff
      // scoped to "display-facing columns"). This probe measures what that means
      // once display_name defaults to the raw email.
      const res = await authed.from('profiles').select('display_name');
      if (res.error) return { verdict: 'deny', detail: res.error.message };
      const all = res.data.map((r) => r.display_name);
      const emails = all.filter((n) => typeof n === 'string' && /^[^@\s]+@[^@\s]+$/.test(n));
      return {
        verdict: 'allow',
        detail: `${emails.length} of ${all.length} rows in the whole profiles table are bare email addresses, readable by any signed-in user`,
      };
    },
  },
  {
    name: 'auth-search-normalization-collapses-distinct-addresses',
    expect: 'allow',
    async run({ state }) {
      const { email } = creds();
      // A punctuation variant of the same local part: search treats it as the
      // same person, GoTrue does not.
      const [local, domain] = email.split('@');
      const variant = local.split('').join('.') + '@' + domain;
      state.variant = variant;
      return {
        verdict: 'allow',
        detail: `${email} and ${variant} both normalize to ${normalizeLikeDb(email)} — search_users cannot tell them apart (limit 1, no order by)`,
      };
    },
  },
  {
    name: 'auth-punctuation-variant-is-a-different-auth-identity',
    expect: 'deny',
    async run({ state }) {
      // shouldCreateUser:false => GoTrue refuses an unknown address without
      // sending anything. A refusal proves the variant is NOT the same identity
      // as the real account, i.e. normalize_search_email has no counterpart on
      // the sign-in side.
      const client = createClient(DEV_URL, DEV_PUBLISHABLE_KEY, { auth: { persistSession: false } });
      const res = await client.auth.signInWithOtp({
        email: state.variant,
        options: { shouldCreateUser: false },
      });
      return {
        verdict: res.error ? 'deny' : 'allow',
        detail: res.error
          ? `GoTrue refused the punctuation variant: ${res.error.message} (status ${res.error.status})`
          : 'GoTrue accepted it as an existing identity',
      };
    },
  },
  {
    name: 'auth-signout-with-no-args-is-global-scope',
    expect: 'allow',
    async run() {
      const { email, password } = creds();
      const deviceA = createClient(DEV_URL, DEV_PUBLISHABLE_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const deviceB = createClient(DEV_URL, DEV_PUBLISHABLE_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
      });

      const a = await deviceA.auth.signInWithPassword({ email, password });
      const b = await deviceB.auth.signInWithPassword({ email, password });
      if (a.error || b.error) return { verdict: 'skip', detail: `sign-in failed: ${(a.error || b.error).message}` };

      const bRefreshToken = b.data.session.refresh_token;

      // Exactly how AuthService.signOut() calls it: no options.
      const out = await deviceA.auth.signOut();
      if (out.error) return { verdict: 'skip', detail: `signOut failed: ${out.error.message}` };

      // Device B never signed out. Can it still refresh?
      const refreshed = await deviceB.auth.refreshSession({ refresh_token: bRefreshToken });
      const bStillAlive = !refreshed.error && !!refreshed.data.session;

      return {
        verdict: 'allow',
        detail: bStillAlive
          ? 'device B survived — signOut() is LOCAL scope'
          : `device B was revoked by device A's sign-out — signOut() defaults to GLOBAL scope (${refreshed.error?.message})`,
      };
    },
  },
];
