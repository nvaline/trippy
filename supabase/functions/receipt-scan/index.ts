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
// (F-296/F-173). receipt_scans is the meter: prune the caller's rows past the
// window, refuse past the limit, record otherwise.
//
// It FAILS to a manual entry, never a wall: a missing key, an OpenAI error, or
// an unparseable receipt all return a shape the client treats as "couldn't
// read it — type it in". The result is only ever a SUGGESTION the user edits.
//
// The API key is a function secret (OPENAI_API_KEY), never in git or a bundle
// — the storage-sweep custody rule.

import { createClient } from 'jsr:@supabase/supabase-js@2';

// Per-user, per-hour. gpt-4o-mini vision is ~a fraction of a cent per receipt,
// so this is an abuse ceiling, not a usage cap a real trip would ever meet.
const MAX_SCANS_PER_HOUR = 20;

// Defensive body cap. The client downscales to ~1600px/0.8 (~a couple hundred
// KB, ~300 KB base64); anything far larger is not a receipt this feature took.
const MAX_IMAGE_CHARS = 8_000_000;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

Deno.serve(async (request) => {
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, serviceKey, { auth: { persistSession: false } });

  // --- who is calling ---
  const token = (request.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data: userData } = await supabase.auth.getUser(token);
  const user = userData?.user;
  if (!user) {
    return json({ error: 'unauthorized' }, 401);
  }

  // --- rate limit (prune the caller's window, then count) ---
  await supabase
    .from('receipt_scans')
    .delete()
    .eq('user_id', user.id)
    .lt('scanned_at', new Date(Date.now() - 60 * 60 * 1000).toISOString());
  const { count } = await supabase
    .from('receipt_scans')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', user.id);
  if ((count ?? 0) >= MAX_SCANS_PER_HOUR) {
    return json({ error: 'rate_limited', retryable: false }, 429);
  }

  // --- the image ---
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

  // Record the scan BEFORE the paid call — an attempt counts against the
  // ceiling whether or not OpenAI succeeds, so a loop of failing calls still
  // burns down the limit rather than the bill.
  await supabase.from('receipt_scans').insert({ user_id: user.id });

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
