import { TestBed } from '@angular/core/testing';
import { ReceiptScanService, isNotConfigured } from './receipt-scan.service';
import { SupabaseService } from './supabase.service';
import { tinyJpegFile } from '../../testing/tiny-jpeg';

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

/**
 * The service end to end, through a real downscale of a real JPEG, with only
 * the function call faked — the form specs stub the whole service, so without
 * this the 'unavailable' answer could vanish and every spec stay green.
 */
describe('ReceiptScanService.scan', () => {
  function serviceAnswering(answer: { data: unknown; error: unknown }): ReceiptScanService {
    TestBed.configureTestingModule({
      providers: [{ provide: SupabaseService, useValue: { client: { functions: { invoke: () => Promise.resolve(answer) } } } }],
    });
    return TestBed.inject(ReceiptScanService);
  }

  it('answers unavailable when the function has no AI configured', async () => {
    const service = serviceAnswering({
      data: null,
      error: { name: 'FunctionsHttpError', context: new Response(JSON.stringify({ error: 'not_configured' }), { status: 503 }) },
    });
    expect(await service.scan(tinyJpegFile())).toBe('unavailable');
  });

  it('answers null for any other failure', async () => {
    const service = serviceAnswering({
      data: null,
      error: { name: 'FunctionsHttpError', context: new Response(JSON.stringify({ error: 'rate_limited' }), { status: 429 }) },
    });
    expect(await service.scan(tinyJpegFile())).toBeNull();
  });
});
