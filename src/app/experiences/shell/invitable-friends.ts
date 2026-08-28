import { FriendUser } from '../../friends/friends';

/**
 * Which of my friends can still be invited to an experience: everyone who is
 * neither already a member nor already invited.
 *
 * Pure, and separate from the store, because the two exclusions are the whole
 * behaviour and each has a failure mode worth pinning. Omitting current
 * members offers to invite someone who is already in the room — and the insert
 * policy refuses it, so the button would fail rather than no-op. Omitting
 * pending invitees offers a duplicate the unique (experience_id, invitee_id)
 * constraint rejects, which surfaces as "couldn't send" for an invite that was
 * in fact already sent.
 *
 * Order follows the friends list, which is the order the user already knows.
 */
export function invitableFriends(
  friends: readonly FriendUser[],
  memberIds: Iterable<string>,
  invitedIds: Iterable<string>,
): FriendUser[] {
  const excluded = new Set<string>([...memberIds, ...invitedIds]);
  return friends.filter((friend) => !excluded.has(friend.id));
}
