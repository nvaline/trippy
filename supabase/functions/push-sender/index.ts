// Sends one notification's push messages (WP-A2 phase 1: web push only).
//
// Invoked by the on_notification_push trigger through pg_net, with the
// notification id in the body and a project secret key as the bearer — the
// gateway (verify_jwt on) only forwards credentials it recognises, so the
// vault's push_sender_key must be a REAL project secret key, not an invented
// shared secret (storage-sweep's wrong turn #2).
//
// Every run records a push_send_runs row: a process that sends to third
// parties while nobody can audit it is a process nobody should trust. The
// payload is end-to-end encrypted (aes128gcm) — the browser vendors' push
// services relay ciphertext and never see the text, which is what the
// privacy policy's push disclosure says.
//
// The AS-10 pre-commitment lives here: a blocked author's activity never
// pushes to their blocker. Suppression is recorded as its own outcome, not an
// error — the system worked.
//
// Caller check copied from storage-sweep verbatim — see its comment block for
// the four wrong turns that shaped it.

import { createClient } from 'jsr:@supabase/supabase-js@2';
// PINNED WITH REVIEW (F-299): this Deno `npm:` import is NOT in package.json,
// so `npm audit` — the repo's only supply-chain signal — cannot see it, and it
// does crypto + outbound HTTP. Pin the exact version, bump only after reading
// the changelog, and re-check for advisories when touching this file.
import webpush from 'npm:web-push@3.6.7';

// The web-push vendor hosts every push-capable browser subscribes through.
// This is the SAME allowlist register_push_token enforces (F-295); duplicated
// here as defense-in-depth so a row that predates the RPC validation, or any
// future write path, still cannot make the service role POST to an arbitrary
// host. Kept deliberately in sync with the SQL — change both together.
function isAllowedPushEndpoint(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  // No userinfo, no explicit port, https only — the host-spoofing vectors the
  // RPC also refuses.
  if (url.protocol !== 'https:' || url.username || url.password || url.port) {
    return false;
  }
  const host = url.hostname.toLowerCase();
  return (
    host === 'fcm.googleapis.com' ||
    host.endsWith('.push.services.mozilla.com') ||
    host.endsWith('.push.apple.com') ||
    host.endsWith('.notify.windows.com')
  );
}

function isServiceRole(authorization: string | null): boolean {
  const token = (authorization ?? '').replace(/^Bearer\s+/i, '');
  if (!token) {
    return false;
  }

  let secrets: unknown;
  try {
    secrets = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}');
  } catch {
    // Fail closed. A malformed or absent var means we cannot tell who this
    // is, and "cannot tell" must never mean "let them send".
    return false;
  }
  if (typeof secrets !== 'object' || secrets === null) {
    return false;
  }

  return Object.values(secrets as Record<string, unknown>).some(
    (value) => typeof value === 'string' && constantTimeEquals(value, token),
  );
}

function constantTimeEquals(a: string, b: string): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

Deno.serve(async (request) => {
  if (!isServiceRole(request.headers.get('Authorization'))) {
    return new Response(JSON.stringify({ error: 'forbidden' }), {
      status: 403,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  });

  const record = async (
    notificationId: string | null,
    outcome: string,
    counts: { attempted?: number; delivered?: number; pruned?: number } = {},
    detail: string | null = null,
  ) => {
    await supabase.from('push_send_runs').insert({
      notification_id: notificationId,
      outcome,
      tokens_attempted: counts.attempted ?? 0,
      delivered: counts.delivered ?? 0,
      pruned: counts.pruned ?? 0,
      detail,
    });
    return new Response(JSON.stringify({ outcome, ...counts }), {
      headers: { 'Content-Type': 'application/json' },
      status: 200,
    });
  };

  let notificationId: string | null = null;
  try {
    const body = await request.json();
    notificationId = typeof body?.notification_id === 'string' ? body.notification_id : null;
  } catch {
    // fall through to the null check
  }
  if (!notificationId) {
    return await record(null, 'error', {}, 'no notification_id in request body');
  }

  const { data: notification, error: loadError } = await supabase
    .from('notifications')
    .select('id, recipient_id, actor_id, experience_id, body')
    .eq('id', notificationId)
    .maybeSingle();

  if (loadError || !notification) {
    return await record(notificationId, 'error', {}, `notification not found: ${loadError?.message ?? 'no row'}`);
  }

  // AS-10: the blocker's not-seeing extends to their lock screen. Directed —
  // only the recipient's own block suppresses; being blocked BY the actor
  // changes nothing about what the recipient receives.
  if (notification.actor_id) {
    const { data: block } = await supabase
      .from('user_blocks')
      .select('blocked_id')
      .eq('blocker_id', notification.recipient_id)
      .eq('blocked_id', notification.actor_id)
      .maybeSingle();
    if (block) {
      return await record(notificationId, 'suppressed_block');
    }
  }

  const { data: tokens } = await supabase
    .from('device_push_tokens')
    .select('token, platform, keys')
    .eq('user_id', notification.recipient_id);

  const webTokens = (tokens ?? []).filter(
    (row): row is { token: string; platform: string; keys: { p256dh: string; auth: string } } =>
      row.platform === 'web' && !!row.keys,
  );

  // Defense-in-depth against SSRF (F-295): never send to a non-vendor host,
  // whatever is in the row. A blocked token is not pruned — its presence is a
  // signal worth keeping, not tidying away.
  const blocked = webTokens.filter((row) => !isAllowedPushEndpoint(row.token));
  const sendable = webTokens.filter((row) => isAllowedPushEndpoint(row.token));

  if (sendable.length === 0) {
    return await record(
      notificationId,
      blocked.length > 0 ? 'error' : 'no_tokens',
      { attempted: webTokens.length },
      blocked.length > 0 ? `${blocked.length} token(s) refused: endpoint host not a push vendor` : null,
    );
  }

  const vapidDetails = {
    subject: Deno.env.get('VAPID_SUBJECT') ?? 'mailto:privacy@itrippy.net',
    publicKey: Deno.env.get('VAPID_PUBLIC_KEY') ?? '',
    privateKey: Deno.env.get('VAPID_PRIVATE_KEY') ?? '',
  };
  if (!vapidDetails.publicKey || !vapidDetails.privateKey) {
    return await record(notificationId, 'error', { attempted: webTokens.length }, 'VAPID keys not configured');
  }

  const payload = JSON.stringify({
    title: 'trippy',
    body: notification.body,
    experienceId: notification.experience_id,
    notificationId: notification.id,
  });

  let delivered = 0;
  let pruned = 0;
  const failures: string[] = [];
  if (blocked.length > 0) {
    failures.push(`${blocked.length} token(s) refused: endpoint host not a push vendor`);
  }

  for (const row of sendable) {
    try {
      await webpush.sendNotification(
        { endpoint: row.token, keys: row.keys },
        payload,
        { vapidDetails, contentEncoding: 'aes128gcm', TTL: 24 * 60 * 60 },
      );
      delivered++;
    } catch (error) {
      const statusCode = (error as { statusCode?: number }).statusCode;
      if (statusCode === 404 || statusCode === 410) {
        // The subscription is gone (browser reset, permission revoked at the
        // vendor). Prune it so the registry stays honest by itself; the
        // client's boot reconciliation re-registers a live one.
        await supabase.from('device_push_tokens').delete().eq('token', row.token);
        pruned++;
      } else {
        failures.push(`${statusCode ?? 'unknown'}: ${(error as Error).message ?? 'send failed'}`);
      }
    }
  }

  return await record(
    notificationId,
    failures.length === webTokens.length - pruned && delivered === 0 && failures.length > 0 ? 'error' : 'sent',
    { attempted: webTokens.length, delivered, pruned },
    failures.length > 0 ? failures.slice(0, 3).join('; ') : null,
  );
});
