import { describeAuthError } from './auth-error';
import { DEMO_READ_ONLY_CODE, DEMO_REFUSAL } from './demo-requests';
import { describeRpcWriteError, describeWriteError, isDemoRefusal, isStaleStateError } from './supabase-error';

/**
 * The demo refusal reaches the user as one sentence from whichever layer
 * answered — the client interceptor (a 423 with `code: demo_read_only`), the
 * database trigger (a P0001 whose message is `demo_read_only`), or auth-js
 * (the same code on a refused `PUT /auth/v1/user`) — and is never mistaken
 * for staleness, which would make a store re-read instead of speaking.
 */
describe('the demo refusal', () => {
  const fromInterceptor = { code: DEMO_READ_ONLY_CODE, message: DEMO_REFUSAL, details: null, hint: null };
  const fromTrigger = { code: 'P0001', message: 'demo_read_only', details: null, hint: 'The demo account cannot change anything.' };

  it('is recognised from the interceptor and from the trigger', () => {
    expect(isDemoRefusal(fromInterceptor)).toBeTrue();
    expect(isDemoRefusal(fromTrigger)).toBeTrue();
    expect(isDemoRefusal({ code: 'P0001', message: 'Not a member of this experience' })).toBeFalse();
    expect(isDemoRefusal({ code: '42501', message: 'permission denied' })).toBeFalse();
    expect(isDemoRefusal(null)).toBeFalse();
  });

  it('is the one sentence from every describer', () => {
    expect(describeWriteError(fromInterceptor, 'Try again.')).toBe(DEMO_REFUSAL);
    expect(describeWriteError(fromTrigger, 'Try again.')).toBe(DEMO_REFUSAL);
    expect(describeRpcWriteError(fromInterceptor, 'Try again.')).toBe(DEMO_REFUSAL);
    // A raised exception normally surfaces verbatim; the demo one must not
    // hand the user the literal token `demo_read_only`.
    expect(describeRpcWriteError(fromTrigger, 'Try again.')).toBe(DEMO_REFUSAL);
    expect(describeAuthError({ code: DEMO_READ_ONLY_CODE, message: DEMO_REFUSAL }, 'Try again.')).toBe(DEMO_REFUSAL);
  });

  it('is never a staleness signal — a P0001 usually is, this one is not', () => {
    expect(isStaleStateError({ code: 'P0001', message: 'You have already joined' })).toBeTrue();
    expect(isStaleStateError(fromTrigger)).toBeFalse();
    expect(isStaleStateError(fromInterceptor)).toBeFalse();
  });
});
