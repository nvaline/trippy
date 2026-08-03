-- Audit M2: invite expiry was enforced by a column default, not by RLS.
--
-- The previous round set expires_at NOT NULL with a 7-day DEFAULT and claimed,
-- in a comment, that this held against a raw PostgREST insert. It does not. A
-- default only applies when the client omits the column; it says nothing about
-- a client that supplies one.
--
-- The only policy on the table was:
--
--   create policy "members manage invites" on experience_invites
--     for all to authenticated using (is_experience_member(experience_id));
--
-- FOR ALL with no WITH CHECK makes Postgres reuse USING for the write side,
-- and USING pins no column. So an ordinary member could run
--
--   insert({ experience_id: X, created_by: <anyone>, expires_at: '2999-01-01' })
--
-- and mint a link valid for ~973 years, attributed to someone else. The
-- practical damage is bounded — they already read everything in X — but it
-- voids the guarantee the fix was supposed to buy (a leaked link stops working
-- within seven days) and makes created_by useless for telling who invited whom.
--
-- Split into three policies so the insert can be constrained without changing
-- who is allowed to do what: creating and revoking stay open to any member,
-- matching how the Invite button is presented today.
--
-- Deliberately NO update policy. Nothing updates invites, and an update policy
-- would let expiry be extended after the fact — reopening the same hole from
-- the other side.

drop policy if exists "members manage invites" on experience_invites;

create policy "members can view invites" on experience_invites for select to authenticated
  using (is_experience_member(experience_id));

-- expires_at <= now() + 7 days: the column default produces exactly this value,
-- and now() is transaction-stable, so an insert that omits the column passes on
-- equality. The client omits it deliberately — computing it browser-side made
-- the check fail on any machine whose clock ran fast.
create policy "members can create bounded invites" on experience_invites for insert to authenticated
  with check (
    is_experience_member(experience_id)
    and created_by = auth.uid()
    and expires_at <= now() + interval '7 days'
  );

create policy "members can revoke invites" on experience_invites for delete to authenticated
  using (is_experience_member(experience_id));
