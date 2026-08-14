import { describeRpcWriteError, describeWriteError, isStaleStateError } from './supabase-error';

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
    // message is the better one. Still true after F-287 added a rule for two
    // NAMED unique constraints: an unrecognised one must keep falling back,
    // because a duplicate friend request and a duplicate invite are both
    // reachable and both want the caller's wording.
    expect(describeWriteError(pgError('23505', 'duplicate key value'), FALLBACK)).toBe(FALLBACK);
  });

  it('says you already did it, for the constraints where the row IS the action', () => {
    // Reachable without any race (F-287): somebody invites you to an event
    // while your page still shows Join, and the insert collides on
    // (itinerary_item_id, user_id). "Try again" is the one thing that cannot
    // work — the second attempt fails identically.
    for (const constraint of [
      'itinerary_item_attendees_itinerary_item_id_user_id_key',
      'idea_votes_idea_id_user_id_key',
    ]) {
      const already = describeWriteError(
        pgError('23505', `duplicate key value violates unique constraint "${constraint}"`),
        FALLBACK,
      );
      expect(already).not.toContain('Try again');
      expect(already).toContain('already');
    }
  });

  it('still answers a taken username with the username message, not the new one', () => {
    // Both rules are 23505 keyed on a constraint name, so their order is a real
    // decision rather than an accident: the username rule is checked first
    // because "you've already done that" would be nonsense for a handle that
    // belongs to somebody else.
    const taken = describeWriteError(
      pgError('23505', 'duplicate key value violates unique constraint "profiles_username_key"'),
      FALLBACK,
    );
    expect(taken).toContain('taken');
    expect(taken).not.toContain('already done');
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

/**
 * The other half of describing a write failure (F-287).
 *
 * Twenty handlers set a message and returned, so the screen went on
 * contradicting the sentence beside it — a member pressed Join, was told to try
 * again, and kept looking at a Join button while the database read 'pending'.
 * This predicate is what decides whether the handler re-reads.
 *
 * The interesting assertions are the negatives: re-reading on a dead session or
 * a dropped connection buys nothing and fires a request that fails the same way.
 */
describe('isStaleStateError', () => {
  it('is true when the row already exists — we are behind', () => {
    expect(isStaleStateError(pgError('23505', 'duplicate key value'))).toBeTrue();
  });

  it('is true when the row is gone — we are ahead', () => {
    expect(isStaleStateError(pgError('23503', 'violates foreign key constraint'))).toBeTrue();
    expect(isStaleStateError(pgError('42501', 'violates row-level security policy'))).toBeTrue();
  });

  it('is true when one of our own RPCs refused on current state', () => {
    // mark_split_paid's "No unsettled share to mark paid" is a share this
    // client is still rendering as unsettled — F-116's cross-session half,
    // which its in-flight guard cannot reach.
    expect(isStaleStateError(pgError('P0001', 'No unsettled share to mark paid'))).toBeTrue();
  });

  it('is false for a dead session, which a re-read cannot fix', () => {
    // The fetch wrapper redirects to /login; a re-read would 401 identically.
    expect(isStaleStateError(pgError('PGRST301', 'JWT expired'))).toBeFalse();
    expect(isStaleStateError({ status: 401, message: 'Unauthorized' })).toBeFalse();
  });

  it('is false for a check violation, because our state was never wrong', () => {
    // The input was rejected. Nothing about the rows we hold has changed, so a
    // re-read is a wasted round trip on every over-long caption.
    expect(isStaleStateError(pgError('23514', 'violates check constraint "x_length"'))).toBeFalse();
  });

  it('is false for a network failure and for anything that is not a Postgres error', () => {
    expect(isStaleStateError(pgError('08006', 'connection failure'))).toBeFalse();
    expect(isStaleStateError(new Error('network down'))).toBeFalse();
    expect(isStaleStateError(null)).toBeFalse();
    expect(isStaleStateError(undefined)).toBeFalse();
    expect(isStaleStateError({ code: 23505 })).toBeFalse(); // numeric code, not Supabase's shape
  });
});
