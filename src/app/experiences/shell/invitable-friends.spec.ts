import { invitableFriends } from './invitable-friends';
import { FriendUser } from '../../friends/friends';

function friend(id: string): FriendUser {
  return { id, displayName: id, initials: id.slice(0, 2).toUpperCase(), color: 'bg-indigo-500' };
}

describe('invitableFriends', () => {
  const friends = [friend('ana'), friend('bo'), friend('cy')];

  it('offers every friend when none is a member or invited', () => {
    expect(invitableFriends(friends, [], []).map((f) => f.id)).toEqual(['ana', 'bo', 'cy']);
  });

  it('excludes friends who are already members', () => {
    // Offering them would fail at the insert policy, which requires the
    // invitee not to be a member — a dead button rather than a no-op.
    expect(invitableFriends(friends, ['bo'], []).map((f) => f.id)).toEqual(['ana', 'cy']);
  });

  it('excludes friends who already have a pending invite', () => {
    // The unique (experience_id, invitee_id) constraint rejects a duplicate,
    // which would surface as "couldn't send" for an invite already sent.
    expect(invitableFriends(friends, [], ['ana']).map((f) => f.id)).toEqual(['bo', 'cy']);
  });

  it('excludes a friend counted on both lists exactly once, leaving the rest', () => {
    expect(invitableFriends(friends, ['cy'], ['cy']).map((f) => f.id)).toEqual(['ana', 'bo']);
  });

  it('returns nothing when every friend is already in or invited', () => {
    expect(invitableFriends(friends, ['ana', 'bo'], ['cy'])).toEqual([]);
  });

  it('preserves the friends list order rather than re-sorting', () => {
    const reversed = [friend('cy'), friend('bo'), friend('ana')];
    expect(invitableFriends(reversed, [], []).map((f) => f.id)).toEqual(['cy', 'bo', 'ana']);
  });

  it('handles an empty friends list', () => {
    expect(invitableFriends([], ['ana'], ['bo'])).toEqual([]);
  });
});
