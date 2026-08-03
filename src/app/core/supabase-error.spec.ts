import { describeWriteError } from './supabase-error';

const FALLBACK = "Couldn't save. Try again.";
const TOO_LONG = "That's too long — please shorten it and try again.";

/** The shape Supabase returns for a Postgres error. */
function pgError(code: string, message: string) {
  return { code, message, details: null, hint: null };
}

describe('describeWriteError', () => {
  it('explains a length-constraint violation', () => {
    const error = pgError(
      '23514',
      'new row for relation "profiles" violates check constraint "profiles_venmo_handle_length"',
    );
    expect(describeWriteError(error, FALLBACK)).toBe(TOO_LONG);
  });

  it('recognises length constraints on any table', () => {
    for (const constraint of ['experiences_location_length', 'chat_messages_body_length', 'ideas_body_length']) {
      const error = pgError('23514', `violates check constraint "${constraint}"`);
      expect(describeWriteError(error, FALLBACK)).toBe(TOO_LONG);
    }
  });

  it('does NOT claim "too long" for other check violations', () => {
    // The schema has several checks that aren't about length. Answering these
    // with "that's too long" would be confidently wrong, which is worse than
    // the generic message.
    for (const constraint of ['itinerary_items_check', 'expenses_amount_check', 'profiles_theme_preference_check']) {
      const error = pgError('23514', `violates check constraint "${constraint}"`);
      expect(describeWriteError(error, FALLBACK)).toBe(FALLBACK);
    }
  });

  it('falls back for a check violation with no parseable constraint name', () => {
    expect(describeWriteError(pgError('23514', 'something unexpected'), FALLBACK)).toBe(FALLBACK);
  });

  it('falls back for other Postgres error codes', () => {
    // 23505 unique violation, 42501 RLS denial — both real in this app.
    expect(describeWriteError(pgError('23505', 'duplicate key value'), FALLBACK)).toBe(FALLBACK);
    expect(describeWriteError(pgError('42501', 'new row violates row-level security policy'), FALLBACK)).toBe(FALLBACK);
  });

  it('falls back for anything that is not a Postgres error', () => {
    expect(describeWriteError(new Error('network down'), FALLBACK)).toBe(FALLBACK);
    expect(describeWriteError(null, FALLBACK)).toBe(FALLBACK);
    expect(describeWriteError(undefined, FALLBACK)).toBe(FALLBACK);
    expect(describeWriteError('a string', FALLBACK)).toBe(FALLBACK);
    expect(describeWriteError({ code: 23514 }, FALLBACK)).toBe(FALLBACK); // numeric code, not Supabase's shape
  });
});
