-- F-324 + F-283: authorship stops conferring writes when membership ends, and
-- the last policy helper gets the revoke its siblings carry.
--
-- ## F-324 — five write policies keyed on authorship alone
--
-- F-193 fixed exactly this in 2026-08-12, for five named policies, and left
-- behind a `db:check-live` check that names those five. A guard that enumerates
-- KNOWN instances cannot see one that did not exist when it was written, so
-- every table added afterwards reintroduced the hazard silently:
--
--   shopping_lists / shopping_items  2026-08-10
--   travel_plans                     2026-08-21
--   itinerary_items UPDATE           never covered — F-193 fixed its DELETE
--
-- The security lane proved (2026-08-24) that none of this is reachable through
-- the client today, and proved that the reason is NOT the policy. Two incidental
-- layers do the work: a filtered `.delete().eq(id)` references a column, which
-- trips the SELECT policy a removed member now fails; and a filterless delete is
-- refused by PostgREST with "DELETE requires a WHERE clause". Under `set role
-- authenticated` with a forged `request.jwt.claims`, the policies themselves let
-- the write through — a filterless `delete from shopping_lists` returns DELETE 1
-- and CASCADES AWAY AN OWNER-AUTHORED shopping_item, a blast radius none of
-- F-193's original five tables had.
--
-- Depending on a PostgREST default and on a sibling policy to enforce an
-- authorization rule is not a boundary; it is a coincidence that currently
-- holds. `scripts/authored-write-policies.test.mjs` replaces the named-list
-- check with one that DERIVES the required predicate, so the next table cannot
-- reintroduce this quietly.
--
-- ## F-283 — is_list_experience_member is anon-executable
--
-- Its two siblings written for the same purpose, is_idea_experience_member and
-- is_itinerary_item_experience_member, both carry the revoke/grant pair. This one
-- carries neither.
--
-- ACCEPTED.md accepts the missing pair for is_experience_member and
-- is_experience_admin ONLY, and the distinction is the whole reason it does not
-- extend here: those two answer solely about auth.uid(), so as `anon` they are
-- inert. This one takes an explicit target_user_id, so as `anon` it is a live
-- membership oracle — given a list id and a user id it discloses that user's
-- membership of the list's experience, bypassing the roster-read policy.
--
-- Grants only; no behaviour change for signed-in callers.

-- travel_plans: a removed member may no longer delete the plan they filed.
drop policy "owners delete their own plan" on travel_plans;
create policy "owners delete their own plan"
  on travel_plans for delete to authenticated
  using (user_id = auth.uid() and is_experience_member(experience_id));

-- shopping_lists: the cascade to shopping_items is why this one is first among
-- equals — deleting a list you no longer belong to takes other members' items.
drop policy "creator can delete their shopping list" on shopping_lists;
create policy "creator can delete their shopping list"
  on shopping_lists for delete to authenticated
  using (created_by = auth.uid() and is_experience_member(experience_id));

drop policy "creator can rename their shopping list" on shopping_lists;
create policy "creator can rename their shopping list"
  on shopping_lists for update to authenticated
  using (created_by = auth.uid() and is_experience_member(experience_id))
  with check (created_by = auth.uid() and is_experience_member(experience_id));

-- shopping_items is list-scoped, not experience-scoped, so it takes the same
-- helper its own SELECT/INSERT/UPDATE policies already use.
drop policy "adder can delete their shopping item" on shopping_items;
create policy "adder can delete their shopping item"
  on shopping_items for delete to authenticated
  using (added_by = auth.uid() and is_list_experience_member(list_id, auth.uid()));

-- itinerary_items UPDATE: the same table whose DELETE F-193 fixed. The column
-- grant below it already narrows WHICH columns; this narrows WHO.
drop policy "creator can edit their itinerary item" on itinerary_items;
create policy "creator can edit their itinerary item" on itinerary_items for update to authenticated
  using (created_by = auth.uid() and is_experience_member(experience_id))
  with check (created_by = auth.uid() and is_experience_member(experience_id));

-- F-283.
revoke execute on function public.is_list_experience_member(uuid, uuid) from public, anon;
grant execute on function public.is_list_experience_member(uuid, uuid) to authenticated;
