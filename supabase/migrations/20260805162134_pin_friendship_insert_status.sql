-- F-214: "users can send a friend request" pinned requested_by and the pair,
-- but NOT status — so a client could insert a row already marked 'accepted'
-- and become someone's friend without that person ever seeing a request.
-- Measured on dev 2026-08-05: the insert succeeded and returned
-- status = 'accepted'.
--
-- Two consequences, both reachable by any signed-in user against any user id
-- they can see (profiles are readable app-wide):
--   1. The victim's friends list shows the attacker as an accepted friend.
--   2. Anything that trusts an accepted friendship inherits the forgery —
--      including "members can invite their friends" on
--      experience_member_invites, whose friends-only rule this defeats.
--
-- accept_friend_request() is the only legitimate path to 'accepted', and it
-- already refuses to let the requester accept their own request. This makes
-- the insert policy agree with that: a new row is always 'pending'. The
-- client never sends status (friends.service.ts inserts the pair and
-- requested_by only), so nothing legitimate changes.

drop policy "users can send a friend request" on public.friendships;

create policy "users can send a friend request"
  on public.friendships for insert to authenticated
  with check (
    requested_by = auth.uid()
    and (user_id_1 = auth.uid() or user_id_2 = auth.uid())
    and status = 'pending'
  );
