-- Private shopping lists: a list only its creator can see.
--
-- Owner decision 2026-08-25, asked plainly: "private means private". There is
-- NO owner/admin exception. An experience admin cannot see another member's
-- private list, because a privacy control that quietly does not apply to
-- somebody is worse than no control — the user believes something false.
--
-- ## Why this is not just a column
--
-- Hiding the shopping_lists row would leave its ITEMS readable by every member:
-- the four shopping_items policies gate on the list's experience membership,
-- not on the list row being visible. So the enforcement point is the helper
-- those policies share, and the column alone would be a half-fix that looks
-- finished.
--
-- `can_access_list` replaces `is_list_experience_member` at all eight call
-- sites — seven policies plus set_shopping_item_checked's own guard, which is
-- load-bearing because a definer function never passes through a policy
-- (F-193): the check inside it IS the boundary.
--
-- ## The consequence worth knowing
--
-- The assignment checks route through the same helper, so on a private list you
-- can only assign the creator (i.e. yourself). That falls out rather than being
-- special-cased, and it is the behaviour we want: notify_shopping_assignment
-- would otherwise ping somebody about an item they cannot open.
--
-- ## Shape
--
-- Additive for data (default false, so every existing list stays shared) but
-- NOT additive for the schema: the old helper is dropped once nothing
-- references it. That is safe here because no client calls it — it is
-- policy-internal — and the drop fails loudly if a reference is missed, which
-- is the direction a mistake should fail in. Revisit if a native build ever
-- ships (the version-lever doctrine).

alter table shopping_lists
  add column is_private boolean not null default false;

comment on column shopping_lists.is_private is
  'When true, only created_by can see the list or its items. No admin exception (2026-08-25).';

-- The successor to is_list_experience_member: membership AND visibility.
--
-- Same F-283 treatment as the helper it replaces, and for a widened reason: it
-- takes an explicit target_user_id, so it answers "is this user a member of
-- this list's experience" — and now also "can this user see this list" — which
-- makes it a live oracle for anyone allowed to execute it. anon is not.
create function public.can_access_list(target_list_id uuid, target_user_id uuid)
returns boolean
language sql
security definer set search_path = public
stable
as $$
  select exists (
    select 1
    from shopping_lists sl
    join experience_members em on em.experience_id = sl.experience_id
    where sl.id = target_list_id
      and em.user_id = target_user_id
      and (sl.is_private is false or sl.created_by = target_user_id)
  );
$$;

revoke execute on function public.can_access_list(uuid, uuid) from public, anon;
grant execute on function public.can_access_list(uuid, uuid) to authenticated;

-- The list row itself. Membership still gates the experience; privacy gates the
-- row inside it.
drop policy "members can view shopping lists" on shopping_lists;
create policy "members can view shopping lists"
  on shopping_lists for select to authenticated
  using (
    is_experience_member(experience_id)
    and (is_private is false or created_by = auth.uid())
  );

-- The items. Every one of these swaps the helper and changes nothing else; the
-- F-324 membership reasoning in each is unchanged and still carried by the
-- helper, which still joins experience_members.
drop policy "members can view shopping items" on shopping_items;
create policy "members can view shopping items"
  on shopping_items for select to authenticated
  using (can_access_list(list_id, auth.uid()));

drop policy "members can add shopping items" on shopping_items;
create policy "members can add shopping items"
  on shopping_items for insert to authenticated
  with check (
    can_access_list(list_id, auth.uid())
    and added_by = auth.uid()
    and (assigned_to is null or can_access_list(list_id, assigned_to))
  );

drop policy "members can update shopping items" on shopping_items;
create policy "members can update shopping items"
  on shopping_items for update to authenticated
  using (can_access_list(list_id, auth.uid()))
  with check (
    can_access_list(list_id, auth.uid())
    and (assigned_to is null or can_access_list(list_id, assigned_to))
  );

drop policy "adder can delete their shopping item" on shopping_items;
create policy "adder can delete their shopping item"
  on shopping_items for delete to authenticated
  using (added_by = auth.uid() and can_access_list(list_id, auth.uid()));

-- The RPC's guard. A definer function never passes through a policy, so this
-- line is the whole boundary for checking an item off (F-193) — leaving it on
-- the old helper would let a member check off an item on a private list they
-- cannot even read.
create or replace function public.set_shopping_item_checked(p_item_id uuid, p_checked boolean)
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  v_item shopping_items%rowtype;
begin
  select * into v_item from shopping_items where id = p_item_id;
  if not found then
    raise exception 'Item not found';
  end if;

  if not can_access_list(v_item.list_id, auth.uid()) then
    raise exception 'Not a member of this experience';
  end if;

  if v_item.assigned_to is distinct from auth.uid()
     and not (v_item.assigned_to is null and v_item.added_by = auth.uid()) then
    raise exception 'Only the person an item is assigned to can check it off';
  end if;

  update shopping_items
  set checked_at = case when p_checked then now() else null end,
      checked_by = case when p_checked then auth.uid() else null end
  where id = p_item_id;
end;
$$;

revoke execute on function public.set_shopping_item_checked(uuid, boolean) from public, anon;
grant execute on function public.set_shopping_item_checked(uuid, boolean) to authenticated;

-- Nothing references it now. Dropped rather than left behind: an unused
-- security-definer function that still carries an EXECUTE grant is surface with
-- no purpose, and its whole point was the check this migration widened.
drop function public.is_list_experience_member(uuid, uuid);
