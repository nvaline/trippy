// Serves one member's attended itinerary as a live iCalendar feed.
//
// THE FIRST PUBLIC FUNCTION IN THIS PROJECT, and the inversion is the whole
// design: storage-sweep and push-sender admit only the service role, and
// receipt-scan admits any signed-in user — this one is deployed with JWT
// verification OFF (`--no-verify-jwt`), because its caller is Google's or
// Apple's calendar poller, which cannot sign in to anything. The ?token= in
// the URL is the entire credential: a per-user, per-experience 128-bit value
// minted by `itinerary_feed_token()`, i.e. a bearer capability exactly like an
// invite link. audit/ACCEPTED.md records the tradeoff.
//
// Three rules keep that boundary honest:
//
//   1. **Membership is re-checked on EVERY fetch.** The token row surviving is
//      not authorization — someone who left the trip, or was removed, holds a
//      token to nothing, and their calendar goes quiet on its next poll.
//   2. **Unknown token, malformed token, and lost membership all answer the
//      same 404**, so the endpoint cannot be used to probe which is which — a
//      token that stops working reveals nothing about why.
//   3. **The feed contains only what its owner ATTENDS** (accepted attendee
//      rows), which is also what makes private items safe: attending one is
//      the only way it appears, and its own creator-or-attendee visibility
//      already admits that.
//
// ics.ts here is a byte-for-byte COPY of src/app/experiences/itinerary-ics.ts
// — Deno cannot import across the repo into src/ — and
// scripts/ics-copy-sync.test.mjs fails the moment the two drift.

import { createClient } from 'jsr:@supabase/supabase-js@2';
import { icsCalendar, type IcsEvent } from './ics.ts';

const TOKEN_SHAPE = /^[0-9a-f]{32}$/;

/** The one refusal, shared by every path that does not end in a calendar. */
function notFound(): Response {
  return new Response('Not found', { status: 404 });
}

Deno.serve(async (request) => {
  if (request.method !== 'GET') {
    return new Response('Method not allowed', { status: 405 });
  }

  const token = new URL(request.url).searchParams.get('token') ?? '';
  // Shape-checked before any query: a malformed token cannot be a real one,
  // and refusing it here keeps arbitrary strings out of the lookup entirely.
  if (!TOKEN_SHAPE.test(token)) {
    return notFound();
  }

  const admin = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  );

  const { data: feed, error: feedError } = await admin
    .from('itinerary_feed_tokens')
    .select('user_id, experience_id')
    .eq('token', token)
    .maybeSingle();
  if (feedError || !feed) {
    return notFound();
  }

  // Rule 1. The service role sees everything, so this check is the
  // authorization the platform is no longer doing for us.
  const { data: membership, error: memberError } = await admin
    .from('experience_members')
    .select('user_id')
    .eq('experience_id', feed.experience_id)
    .eq('user_id', feed.user_id)
    .maybeSingle();
  if (memberError || !membership) {
    return notFound();
  }

  const { data: experience, error: experienceError } = await admin
    .from('experiences')
    .select('name, location')
    .eq('id', feed.experience_id)
    .single();
  if (experienceError || !experience) {
    return notFound();
  }

  const { data: items, error: itemsError } = await admin
    .from('itinerary_items')
    .select('id, title, item_date, start_time, end_time, itinerary_item_attendees ( user_id, status )')
    .eq('experience_id', feed.experience_id)
    .order('item_date', { ascending: true })
    .order('start_time', { ascending: true });
  if (itemsError) {
    // A read failure is the one case that is OUR fault, not the caller's.
    return new Response('Temporarily unavailable', { status: 503 });
  }

  // Rule 3: attended only — the same predicate the app renders as "Going ✓".
  const events: IcsEvent[] = (items ?? [])
    .filter((item) =>
      item.itinerary_item_attendees.some(
        (attendee) => attendee.user_id === feed.user_id && attendee.status === 'accepted',
      ),
    )
    .map((item) => ({
      id: item.id,
      title: item.title,
      date: item.item_date,
      startTime: item.start_time,
      endTime: item.end_time,
    }));

  const ics = icsCalendar(events, { name: experience.name, location: experience.location }, new Date());

  return new Response(ics, {
    status: 200,
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      // Pollers may cache for an hour; nothing else should store a
      // credentialed URL's response.
      'Cache-Control': 'private, max-age=3600',
    },
  });
});
