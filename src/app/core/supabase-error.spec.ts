import { describeRpcWriteError, describeWriteError } from './supabase-error';

const FALLBACK = "Couldn't save. Try again.";
const TOO_LONG = "That's too long — please shorten it and try again.";

/** The shape Supabase returns for a Postgres error. */
function pgError(code: string, message: string) {
  return { code, message, details: null, hint: null };
}

describe('describeRpcWriteError', () => {
  it("surfaces a P0001 verbatim — it is one of OUR functions speaking", () => {
    // create_expense and mark_split_paid raise messages written for a person
    // to read; discarding them for "Try again" was F-155's expense half.
    const error = pgError('P0001', 'No unsettled share to mark paid');
    expect(describeRpcWriteError(error, FALLBACK)).toBe('No unsettled share to mark paid');
  });

  it('falls back when a P0001 arrives with no message', () => {
    expect(describeRpcWriteError(pgError('P0001', ''), FALLBACK)).toBe(FALLBACK);
  });

  it('defers everything else to describeWriteError, keeping its specific answers', () => {
    // A length violation through an RPC still gets the length explanation…
    const tooLong = pgError('23514', 'violates check constraint "expenses_description_length"');
    expect(describeRpcWriteError(tooLong, FALLBACK)).toBe(TOO_LONG);

    // …and Postgres talking about its own constraints never reaches the user.
    expect(describeRpcWriteError(pgError('22003', 'numeric field overflow'), FALLBACK)).toBe(FALLBACK);
  });
});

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
    // 23505 unique violation — genuinely retryable-ish, and the caller's own
    // message is the better one.
    expect(describeWriteError(pgError('23505', 'duplicate key value'), FALLBACK)).toBe(FALLBACK);
  });

  it('overrides the fallback for a write that cannot ever succeed', () => {
    // 42501 used to fall back, and this spec used to assert that. It was
    // wrong in the one way that matters: every caller's fallback ends in "Try
    // again", and an RLS denial does not become allowed by retrying. F-115
    // measured a member pressing send into a deleted experience for 22
    // seconds, told each time that the problem was transient — the membership
    // rows go with the experience, so every policy on the page refuses at
    // once and this is the code they refuse with.
    //
    // The wording covers both readings of a 42501 — the row is gone, or access
    // to it is — because from the client the two are indistinguishable without
    // the re-read that ExperienceContext performs separately.
    const rls = describeWriteError(pgError('42501', 'new row violates row-level security policy'), FALLBACK);
    expect(rls).not.toContain('Try again');
    expect(rls).toContain('no longer available');

    // 23503: a child row whose parent has been deleted — a comment posted on a
    // photo that is no longer there.
    expect(describeWriteError(pgError('23503', 'violates foreign key constraint'), FALLBACK)).toBe(rls);
  });

  it('falls back for anything that is not a Postgres error', () => {
    expect(describeWriteError(new Error('network down'), FALLBACK)).toBe(FALLBACK);
    expect(describeWriteError(null, FALLBACK)).toBe(FALLBACK);
    expect(describeWriteError(undefined, FALLBACK)).toBe(FALLBACK);
    expect(describeWriteError('a string', FALLBACK)).toBe(FALLBACK);
    expect(describeWriteError({ code: 23514 }, FALLBACK)).toBe(FALLBACK); // numeric code, not Supabase's shape
  });
});
