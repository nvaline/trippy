import { DEMO_READ_ONLY_CODE, DEMO_REFUSAL, demoRefusalResponse, isDemoBlockedRequest } from './demo-requests';

/**
 * The demo interceptor's rule, both directions.
 *
 * Blocking too little wastes a request on a server refusal; blocking too much
 * breaks a read the demo needs to render — and the second failure is the
 * silent one, because a blocked read looks like an empty screen. So the reads
 * the app actually makes are asserted allowed by name, not just "GET is fine".
 */
describe('isDemoBlockedRequest', () => {
  const BASE = 'https://iyajwrexifaeqqnkepvy.supabase.co';

  it('allows every safe method wherever it goes', () => {
    expect(isDemoBlockedRequest(`${BASE}/rest/v1/experiences?select=*`, 'GET')).toBeFalse();
    expect(isDemoBlockedRequest(`${BASE}/rest/v1/chat_messages?select=*`, 'HEAD')).toBeFalse();
    expect(isDemoBlockedRequest(`${BASE}/storage/v1/object/media/x`, 'get')).toBeFalse();
    expect(isDemoBlockedRequest(`${BASE}/rest/v1/notifications`, undefined)).toBeFalse();
  });

  it('allows the read-only RPCs the app renders with', () => {
    for (const name of ['is_demo_user', 'experience_storage_bytes', 'payment_handles_for', 'own_profile_names', 'list_my_experience_invites', 'search_users', 'preview_experience_invite']) {
      expect(isDemoBlockedRequest(`${BASE}/rest/v1/rpc/${name}`, 'POST')).withContext(name).toBeFalse();
    }
  });

  it('blocks every write RPC, the definer ones included', () => {
    for (const name of ['create_expense', 'update_experience', 'delete_my_account', 'register_push_token', 'itinerary_feed_token', 'set_shopping_item_checked', 'transfer_experience_ownership']) {
      expect(isDemoBlockedRequest(`${BASE}/rest/v1/rpc/${name}`, 'POST')).withContext(name).toBeTrue();
    }
  });

  it('blocks table writes of every mutating method', () => {
    expect(isDemoBlockedRequest(`${BASE}/rest/v1/chat_messages`, 'POST')).toBeTrue();
    expect(isDemoBlockedRequest(`${BASE}/rest/v1/profiles?id=eq.x`, 'PATCH')).toBeTrue();
    expect(isDemoBlockedRequest(`${BASE}/rest/v1/notifications?id=eq.x`, 'DELETE')).toBeTrue();
    expect(isDemoBlockedRequest(`${BASE}/rest/v1/media`, 'PUT')).toBeTrue();
  });

  it('lets signed URLs mint, but blocks uploads and deletes', () => {
    expect(isDemoBlockedRequest(`${BASE}/storage/v1/object/sign/media`, 'POST')).toBeFalse();
    expect(isDemoBlockedRequest(`${BASE}/storage/v1/object/sign/media/exp/photo.jpg`, 'POST')).toBeFalse();
    expect(isDemoBlockedRequest(`${BASE}/storage/v1/object/media/exp/photo.jpg`, 'POST')).toBeTrue();
    expect(isDemoBlockedRequest(`${BASE}/storage/v1/object/avatars/me/avatar`, 'PUT')).toBeTrue();
    expect(isDemoBlockedRequest(`${BASE}/storage/v1/object/media`, 'DELETE')).toBeTrue();
  });

  it('lets auth-js keep the session alive, but not change the account', () => {
    expect(isDemoBlockedRequest(`${BASE}/auth/v1/token?grant_type=refresh_token`, 'POST')).toBeFalse();
    expect(isDemoBlockedRequest(`${BASE}/auth/v1/logout?scope=local`, 'POST')).toBeFalse();
    expect(isDemoBlockedRequest(`${BASE}/auth/v1/verify`, 'POST')).toBeFalse();
    expect(isDemoBlockedRequest(`${BASE}/auth/v1/user`, 'PUT')).toBeTrue();
    expect(isDemoBlockedRequest(`${BASE}/auth/v1/factors`, 'POST')).toBeTrue();
    expect(isDemoBlockedRequest(`${BASE}/auth/v1/user`, 'GET')).toBeFalse();
  });

  it('lets browser error reports through, and the demo-session function, and nothing else paid', () => {
    expect(isDemoBlockedRequest(`${BASE}/rest/v1/client_reports`, 'POST')).toBeFalse();
    expect(isDemoBlockedRequest(`${BASE}/functions/v1/demo-session`, 'POST')).toBeFalse();
    expect(isDemoBlockedRequest(`${BASE}/functions/v1/receipt-scan`, 'POST')).toBeTrue();
  });

  it('refuses what it cannot parse', () => {
    expect(isDemoBlockedRequest('not a url', 'POST')).toBeTrue();
  });
});

describe('demoRefusalResponse', () => {
  it('is a 423 carrying the code under every key the clients read', async () => {
    const response = demoRefusalResponse();
    expect(response.status).toBe(423);
    const body = await response.json();
    expect(body.code).toBe(DEMO_READ_ONLY_CODE);
    expect(body.error_code).toBe(DEMO_READ_ONLY_CODE);
    expect(body.error).toBe(DEMO_READ_ONLY_CODE);
    expect(body.message).toBe(DEMO_REFUSAL);
  });
});
