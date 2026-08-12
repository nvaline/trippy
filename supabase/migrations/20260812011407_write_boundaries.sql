-- The write boundaries: F-237 and F-193.
--
-- Two findings, one principle — the one F-064's own migration stated and then
-- did not apply to these objects:
--
--   "relying on the shape of someone else's query planner is not a security
--    boundary."

-- ============================================================
-- F-237 — itinerary_item_attendees was the one updatable table
--         with no column-level UPDATE grant
-- ============================================================
--
-- The invitee's UPDATE policy pins user_id and status, and requires
-- `invited_by <> auth.uid()` — which ANYONE but the caller satisfies. So an
-- invitee accepting an invitation could rewrite invited_by to any third party,
-- and joined_at and id were equally unpinned. Measured before this migration:
-- the forge succeeded with no error and the row's invited_by moved to a member
-- who had done nothing.
--
-- LOW only because nothing reads the column today. It ships forgeable the day
-- an "invited by X" line ships — and F-002 was filed against this same table
-- for this same reason.
--
-- Five tables already carry this idiom (shopping_items, media, comments,
-- itinerary_items, notifications), which schema.sql's own comments call the
-- thing that makes a row-level policy safe. This is the sixth updatable table
-- and the one that skipped it.
--
-- The policy is untouched: `invited_by <> auth.uid()` still means "you cannot
-- accept an invitation you issued yourself", which is a real rule and not the
-- thing being fixed here.
--
-- TRAP, already paid for once on shopping_items: a column added AFTER a revoke
-- inherits the revoke and gets no grant of its own. A later migration adding a
-- writable column to this table must add its own `grant update (…)`, or every
-- edit fails with a permission error that reads exactly like an RLS bug.
revoke update on table public.itinerary_item_attendees from anon, authenticated;
grant update (status) on table public.itinerary_item_attendees to authenticated;

-- ============================================================
-- F-193 — five DELETE policies keyed on authorship alone
-- ============================================================
--
-- ideas, itinerary_items, expenses, idea_votes, itinerary_item_attendees. A
-- removed member's delete was refused, and round 20 proved it by attempting all
-- five with three real accounts — but the refusal came from the SELECT policy,
-- which Postgres consults only because PostgREST's generated statement carries
-- RETURNING. That is a fact about a dependency's query shape, not a boundary.
--
-- Two consequences that make this worth closing while it is cheap:
--
--   * dev runs PostgREST 14.15 and production 14.5, so the measurement never
--     transferred to the database that actually has users.
--   * any future widening of a SELECT policy — a public trip, a guest role, a
--     shareable recap — silently re-opens all five at once, with nothing in
--     the diff to show it.
--
-- DELIBERATE CONSEQUENCE, and it is F-064's: a removed member can no longer
-- delete their own idea, vote, expense or itinerary item, nor leave an
-- itinerary item, in that experience. "Removed" means removed for writes in
-- both directions. Recorded in audit/ACCEPTED.md alongside F-064's entry.

-- Two tables reach their experience through a parent, and a plain subquery is
-- the WRONG fix for them: a subquery inside a policy is itself subject to the
-- referenced table's RLS, which rebuilds the very dependency this migration
-- removes, one level down. So they get security-definer helpers in the shape
-- of is_list_experience_member(), which solved exactly this for shopping lists.
create function public.is_idea_experience_member(target_idea_id uuid, target_user_id uuid)
returns boolean
language sql
security definer set search_path = public
stable
as $$
  select exists (
    select 1
    from ideas i
    join experience_members em on em.experience_id = i.experience_id
    where i.id = target_idea_id
      and em.user_id = target_user_id
  );
$$;

revoke execute on function public.is_idea_experience_member(uuid, uuid) from public, anon;
grant execute on function public.is_idea_experience_member(uuid, uuid) to authenticated;

create function public.is_itinerary_item_experience_member(target_item_id uuid, target_user_id uuid)
returns boolean
language sql
security definer set search_path = public
stable
as $$
  select exists (
    select 1
    from itinerary_items it
    join experience_members em on em.experience_id = it.experience_id
    where it.id = target_item_id
      and em.user_id = target_user_id
  );
$$;

revoke execute on function public.is_itinerary_item_experience_member(uuid, uuid) from public, anon;
grant execute on function public.is_itinerary_item_experience_member(uuid, uuid) to authenticated;

-- The three that carry experience_id directly.
drop policy "creator can delete their own idea" on public.ideas;
create policy "creator can delete their own idea" on public.ideas
  for delete to authenticated
  using (suggested_by = auth.uid() and is_experience_member(experience_id));

drop policy "payer can delete their expense" on public.expenses;
create policy "payer can delete their expense" on public.expenses
  for delete to authenticated
  using (paid_by = auth.uid() and is_experience_member(experience_id));

drop policy "creator can delete their itinerary item" on public.itinerary_items;
create policy "creator can delete their itinerary item" on public.itinerary_items
  for delete to authenticated
  using (created_by = auth.uid() and is_experience_member(experience_id));

-- The two that reach it through a parent.
drop policy "members can remove their own vote" on public.idea_votes;
create policy "members can remove their own vote" on public.idea_votes
  for delete to authenticated
  using (user_id = auth.uid() and is_idea_experience_member(idea_id, auth.uid()));

drop policy "members can leave itinerary items" on public.itinerary_item_attendees;
create policy "members can leave itinerary items" on public.itinerary_item_attendees
  for delete to authenticated
  using (user_id = auth.uid() and is_itinerary_item_experience_member(itinerary_item_id, auth.uid()));
