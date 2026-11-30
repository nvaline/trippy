import { isNotConfigured } from './receipt-scan.service';

/**
 * Portfolio mode removes OPENAI_API_KEY, and the receipt-scan function then
 * answers 503 `{ error: 'not_configured' }`. Only that exact answer may read as
 * "scanning is switched off"; every other failure keeps the generic "couldn't
 * read that receipt" (a rate limit or an AI error is not the feature being off).
 */
describe('isNotConfigured', () => {
  const httpError = (status: number, body: string) => ({
    name: 'FunctionsHttpError',
    context: new Response(body, { status }),
  });

  it('recognises the function’s not_configured answer', async () => {
    expect(await isNotConfigured(httpError(503, JSON.stringify({ error: 'not_configured' })))).toBeTrue();
  });

  it('does not mistake other failures for it', async () => {
    expect(await isNotConfigured(httpError(503, JSON.stringify({ error: 'something_else' }))))
      .withContext('another 503')
      .toBeFalse();
    expect(await isNotConfigured(httpError(429, JSON.stringify({ error: 'not_configured' }))))
      .withContext('right body, wrong status')
      .toBeFalse();
    expect(await isNotConfigured(httpError(502, JSON.stringify({ error: 'ai_error' })))).withContext('ai_error').toBeFalse();
    expect(await isNotConfigured(httpError(503, 'not json'))).withContext('unparseable').toBeFalse();
    expect(await isNotConfigured(new Error('network'))).withContext('no Response context').toBeFalse();
    expect(await isNotConfigured(null)).withContext('null').toBeFalse();
  });
});
