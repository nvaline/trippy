import { createInterceptingFetch } from './supabase-fetch';

/**
 * The fetch wrapper, without a Supabase client. The three things it does —
 * refuse demo writes before the network, flag a dead session, hint at a
 * gone row — each has a case whose deletion goes red, and the demo refusal
 * is asserted to happen BEFORE the real fetch is called at all.
 */
describe('createInterceptingFetch', () => {
  const BASE = 'https://iyajwrexifaeqqnkepvy.supabase.co';
  let calls: { url: string; method: string }[];
  let status: number;
  let isDemo: boolean;
  let sessionLosses: number;
  let rowsGone: number;

  function build(): typeof fetch {
    calls = [];
    sessionLosses = 0;
    rowsGone = 0;
    return createInterceptingFetch({
      isDemo: () => isDemo,
      onSessionLoss: () => sessionLosses++,
      onRowGone: () => rowsGone++,
      fetchImpl: async (input, init) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        calls.push({ url, method: init?.method ?? 'GET' });
        return new Response('{}', { status });
      },
    });
  }

  beforeEach(() => {
    status = 200;
    isDemo = false;
  });

  it('passes everything through when the session is not the demo', async () => {
    const f = build();
    const response = await f(`${BASE}/rest/v1/chat_messages`, { method: 'POST' });
    expect(response.status).toBe(200);
    expect(calls.length).toBe(1);
  });

  it('in demo, refuses a write before the network with the demo refusal', async () => {
    isDemo = true;
    const f = build();
    const response = await f(`${BASE}/rest/v1/chat_messages`, { method: 'POST' });
    expect(response.status).toBe(423);
    expect((await response.json()).code).toBe('demo_read_only');
    expect(calls).toEqual([]);
  });

  it('in demo, still sends reads — and a Request object is read for its method', async () => {
    isDemo = true;
    const f = build();
    await f(`${BASE}/rest/v1/experiences?select=*`);
    await f(new Request(`${BASE}/rest/v1/rpc/is_demo_user`, { method: 'POST' }));
    expect(calls.map((c) => c.url)).toEqual([`${BASE}/rest/v1/experiences?select=*`, `${BASE}/rest/v1/rpc/is_demo_user`]);
  });

  it('flags a dead session on a 401 outside auth-js traffic', async () => {
    status = 401;
    const f = build();
    await f(`${BASE}/rest/v1/experiences`);
    await f(`${BASE}/auth/v1/token?grant_type=refresh_token`, { method: 'POST' });
    expect(sessionLosses).toBe(1);
  });

  it('hints at a gone row on 403 and 409, never on a demo refusal', async () => {
    status = 403;
    const f = build();
    await f(`${BASE}/rest/v1/comments`, { method: 'POST' });
    status = 409;
    await f(`${BASE}/rest/v1/comments`, { method: 'POST' });
    expect(rowsGone).toBe(2);

    isDemo = true;
    const g = build();
    await g(`${BASE}/rest/v1/comments`, { method: 'POST' });
    expect(rowsGone).toBe(0);
  });
});
