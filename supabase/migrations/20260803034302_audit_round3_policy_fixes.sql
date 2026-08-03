-- Audit round 3 policy fixes (F-048, F-049).

-- F-048: expenses had a direct INSERT policy left over from before
-- create_expense existed. Any member could bypass the RPC's shares-sum-to-total
-- invariant and insert an expense with no splits — a total owed by nobody that
-- only its creator could delete. create_expense is SECURITY DEFINER, so it
-- needs no policy; expenses now matches expense_splits (RPC-only writes).
drop policy "members can add expenses" on expenses;

-- F-049: the FOR ALL management policy had USING and no WITH CHECK, so it
-- pinned no column: an owner could add arbitrary users at any role with no
-- invite, rewrite or delete any member row, and irreversibly demote themselves
-- out of admin. Split into per-operation policies with pinned columns, the
-- same shape experience_invites uses.
--
-- Deliberately no UPDATE policy: "change the role and nothing else" is not
-- expressible row-wise. Role changes belong in a definer RPC that refuses to
-- move the last owner, written alongside the member-management UI that needs it.
drop policy "owners/admins can manage members" on experience_members;

create policy "admins can add members" on experience_members for insert to authenticated
  with check (is_experience_admin(experience_id) and role = 'member');

create policy "admins can remove non-owners" on experience_members for delete to authenticated
  using (is_experience_admin(experience_id) and role <> 'owner');
