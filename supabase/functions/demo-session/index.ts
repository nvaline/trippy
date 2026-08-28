// Mint a demo session: a magic-link token_hash for the ONE shared, read-only
// demo account (MZ-41), so a portfolio visitor can be signed in as a fictional
// person without a password existing anywhere.
//
// THE THIRD CALLER SHAPE. storage-sweep and push-sender admit only the service
// role; receipt-scan admits any signed-in user. This one admits a STRANGER —
// there is no user yet; making one is the point — so it has no caller check
// at all, and what bounds it is elsewhere:
//
//   - the meter: record_demo_start() counts every attempt in funnel_counters
//     (day + event, no identifiers — the accepted shape) and returns 'limited'
//     above a project-wide daily ceiling. We fail CLOSED on any verdict but
//     'ok', including "the meter could not be reached". A start is one
//     generateLink and no email, so the ceiling is about abuse volume, not
//     money; the number it produces is also the only view of how much egress
//     the portfolio is buying.
//   - the account is inert: deny_demo_writes fires on every public table for
//     its uid, storage policies refuse it, the receipt meter refuses it. A
//     session for it grants reads and nothing else, whoever holds it.
//   - the token is one-shot and short-lived (GoTrue's magic-link OTP expiry),
//     and this function returns ONLY the hash — never a session, never a
//     refresh token, never for any other user.
//
// Looked up by ID, not by a hard-coded email: a visitor who managed to change
// the account's email through GoTrue must not be able to break the demo for
// everyone after them. (With secure email change on, that change cannot even
// complete — the old inbox does not exist — but the lookup does not rely on it.)
//
// Deployed with the gateway's default JWT verification, which admits the
// publishable key the signed-out client sends; there is no JWT to verify and
// nothing here reads one. If a deploy ever shows the publishable key refused
// at the gateway, the fix is `verify_jwt = false` in config.toml, as for
// itinerary-feed — not a caller check, which would have nothing to check.

import { createClient } from 'jsr:@supabase/supabase-js@2';

// CORS, because the caller is a BROWSER with no session: supabase-js sends a
// preflight OPTIONS, the gateway forwards it here untouched (measured: my own
// 405 came back on it), and a preflight answered without these headers fails
// the whole call before any request body is sent. The other functions never
// needed this — cron and webhooks do not preflight — which is why the first
// browser walk of /demo died with "Couldn't start the demo" while the node
// probe was green. Origins are the two the app is served from; a stranger
// from elsewhere gets the request refused by the browser, not by us.
const ALLOWED_ORIGINS = new Set(['https://itrippy.net', 'https://www.itrippy.net', 'http://localhost:4200']);

function corsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get('Origin') ?? '';
  return {
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.has(origin) ? origin : 'https://itrippy.net',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

Deno.serve(async (request) => {
  const cors = corsHeaders(request);
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: cors });
  }
  if (request.method !== 'POST') {
    return json({ error: 'method_not_allowed' }, 405);
  }

  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  });

  // --- the meter, first: a refused start does no auth work at all ---
  const { data: verdict, error: meterError } = await supabase.rpc('record_demo_start');
  if (meterError) {
    return json({ error: 'meter_unavailable' }, 503);
  }
  if (verdict !== 'ok') {
    return json({ error: 'rate_limited', retryable: true }, 429);
  }

  // --- the one account, by id ---
  const { data: row, error: rowError } = await supabase
    .from('demo_accounts')
    .select('user_id')
    .eq('role', 'protagonist')
    .maybeSingle();
  if (rowError || !row) {
    return json({ error: 'demo_unavailable' }, 503);
  }

  const { data: userData, error: userError } = await supabase.auth.admin.getUserById(row.user_id);
  const user = userData?.user;
  if (userError || !user?.email) {
    return json({ error: 'demo_unavailable' }, 503);
  }
  // A banned protagonist is a demo somebody switched off on purpose; say so
  // rather than minting a token GoTrue will refuse.
  if (user.banned_until && new Date(user.banned_until) > new Date()) {
    return json({ error: 'demo_unavailable' }, 503);
  }

  // --- the token: the same hashed_token an email template would embed ---
  const { data: link, error: linkError } = await supabase.auth.admin.generateLink({
    type: 'magiclink',
    email: user.email,
  });
  const tokenHash = link?.properties?.hashed_token;
  if (linkError || !tokenHash) {
    return json({ error: 'demo_unavailable' }, 503);
  }

  return json({ token_hash: tokenHash });
});
