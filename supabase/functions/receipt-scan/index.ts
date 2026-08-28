// Read a receipt photo into a draft expense (AI receipt scanning).
//
// UNLIKE storage-sweep and push-sender, this function is called by USERS, not
// by the service role — so its caller check is the opposite shape: it must
// admit any signed-in member and NOBODY else. The gateway's verify_jwt admits
// any credential it recognises (user JWTs AND the publishable key), so the
// publishable key alone would reach this body; `auth.getUser(token)` is what
// separates a real user from a bare API key, and it hands back the user id the
// rate limit needs.
//
// The rate limit is not optional. Every call is a PAID OpenAI vision request,
// so an unbounded user-reachable endpoint is a cost-DoS on the owner's bill
// (F-296/F-173). The metering is ONE atomic call — record_receipt_scan() — that
// prunes, checks a per-user AND a project-wide ceiling, and records the attempt
// under an advisory lock, so it holds under concurrency (F-301). We do nothing
// but obey its verdict; if it can't be reached we fail CLOSED (no spend).
//
// It FAILS to a manual entry, never a wall: a missing key, an OpenAI error, or
// an unparseable receipt all return a shape the client treats as "couldn't
// read it — type it in". The result is only ever a SUGGESTION the user edits.
//
// The API key is a function secret (OPENAI_API_KEY), never in git or a bundle
// — the storage-sweep custody rule.

import { createClient } from 'jsr:@supabase/supabase-js@2';

// Defensive body cap. The client downscales to ~1600px/0.8 (~a couple hundred
// KB, ~300 KB base64); anything far larger is not a receipt this feature took.
const MAX_IMAGE_CHARS = 8_000_000;

// CORS, and this function shipped without it — so it has never once worked
// from a browser (2026-08-28, F-334). The client calls it through
// `functions.invoke`, which sends an `Authorization` header; that header is not
// CORS-safelisted, so the browser MUST preflight, and a preflight carries no
// credentials by design. The gateway FORWARDS OPTIONS to the function (it
// blocks unauthenticated POSTs itself, but not this), so the preflight reached
// the caller check below, `auth.getUser('')` found no user, and the function
// returned its own 401 — which the browser reads as "preflight refused" and
// never sends the real request.
//
// Hence the OPTIONS branch sits BEFORE the caller check: that ordering is the
// entire fix. And the headers go on EVERY response, not just the preflight —
// otherwise the preflight passes and the browser then refuses to read the
// reply, which is the same failure one step later.
//
// Duplicated from demo-session rather than shared: Deno functions cannot
// import across directories (the ics.ts precedent copies and guards the copy),
// and `scripts/function-cors.test.mjs` asserts both copies exist by deriving
// the browser-called set from `functions.invoke(` in src/app.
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

  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, serviceKey, { auth: { persistSession: false } });

  // --- who is calling ---
  const token = (request.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data: userData } = await supabase.auth.getUser(token);
  const user = userData?.user;
  if (!user) {
    return json({ error: 'unauthorized' }, 401);
  }

  // --- the image (validated BEFORE metering, so a malformed request costs no
  //     meter slot and no money) ---
  let image: string | undefined;
  try {
    const body = await request.json();
    image = typeof body?.image === 'string' ? body.image : undefined;
  } catch {
    // fall through
  }
  if (!image || !image.startsWith('data:image/') || image.length > MAX_IMAGE_CHARS) {
    return json({ error: 'bad_image' }, 400);
  }

  // --- the meter: one atomic call that prunes, checks BOTH ceilings, and (on
  //     'ok') records the attempt before the paid call below ---
  const { data: verdict, error: meterError } = await supabase.rpc('record_receipt_scan', {
    p_user_id: user.id,
  });
  if (meterError) {
    // The cost gate can't measure, so it must not spend. The client treats any
    // non-2xx as null and falls open to manual entry — protected bill, graceful UX.
    return json({ error: 'meter_unavailable' }, 503);
  }
  if (verdict === 'user_limited' || verdict === 'global_limited') {
    return json({ error: 'rate_limited', retryable: false, scope: verdict }, 429);
  }
  // Demo mode (2026-08-27): the shared read-only account. The meter refused it
  // before the lock and recorded nothing; the client shows its one-line
  // refusal for this code, and pre-checks so the picker never opens in demo.
  if (verdict === 'demo') {
    return json({ error: 'demo_read_only', retryable: false }, 403);
  }

  const openaiKey = Deno.env.get('OPENAI_API_KEY');
  if (!openaiKey) {
    // Not configured yet — the client falls open to manual entry.
    return json({ error: 'not_configured' }, 503);
  }

  // --- gpt-4o-mini, structured output ---
  let completion: Response;
  try {
    completion = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${openaiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        max_tokens: 200,
        messages: [
          {
            role: 'system',
            content:
              'You extract structured data from a photo of a purchase receipt. Return the merchant ' +
              'name, the TOTAL amount actually paid (the grand total including tax and tip, not the ' +
              'subtotal), the date as YYYY-MM-DD, and the ISO 4217 currency code. If a field is not ' +
              'clearly legible, return null for it — never guess.',
          },
          {
            role: 'user',
            content: [
              { type: 'text', text: 'Extract the receipt fields.' },
              // 'high', not 'low': receipt text is small, and 'low' downscales
              // the image to 512px where the totals and date become illegible
              // and the model hallucinates. High detail tiles the image so the
              // small print is actually readable — worth the extra tokens on
              // gpt-4o-mini, which is cheap either way. (Found the hard way: a
              // low-detail test read a made-up merchant and total.)
              { type: 'image_url', image_url: { url: image, detail: 'high' } },
            ],
          },
        ],
        response_format: {
          type: 'json_schema',
          json_schema: {
            name: 'receipt',
            strict: true,
            schema: {
              type: 'object',
              additionalProperties: false,
              required: ['merchant', 'total', 'date', 'currency'],
              properties: {
                merchant: { type: ['string', 'null'] },
                total: { type: ['number', 'null'] },
                date: { type: ['string', 'null'] },
                currency: { type: ['string', 'null'] },
              },
            },
          },
        },
      }),
    });
  } catch (error) {
    return json({ error: 'ai_unreachable', detail: (error as Error).message }, 502);
  }

  if (!completion.ok) {
    return json({ error: 'ai_error', status: completion.status }, 502);
  }

  let parsed: { merchant: string | null; total: number | null; date: string | null; currency: string | null };
  try {
    const data = await completion.json();
    parsed = JSON.parse(data.choices[0].message.content);
  } catch {
    return json({ error: 'unparseable' }, 502);
  }

  // Shape it for the form: a draft the user reviews. amountCents rounds the
  // total; a null/negative total yields null (the field stays empty).
  return json({
    description: parsed.merchant?.trim() || null,
    amountCents:
      typeof parsed.total === 'number' && parsed.total > 0 ? Math.round(parsed.total * 100) : null,
    date: parsed.date && /^\d{4}-\d{2}-\d{2}$/.test(parsed.date) ? parsed.date : null,
    currency: parsed.currency?.trim() || null,
  });
});
