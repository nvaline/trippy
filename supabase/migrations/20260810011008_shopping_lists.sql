-- Shopping lists: shared lists per experience, items assignable to members,
-- and a checked state only the right person can set.
--
-- The access rule that shaped this schema: any member may rename or reassign
-- an item, but only its ASSIGNEE may check it off (or its adder, while it is
-- unassigned). One RLS row policy cannot say that — UPDATE policies cannot
-- distinguish columns — so the split is done the way F-186/F-059 already do
-- it in this schema: a column-level UPDATE grant for what members may touch
-- directly, and a SECURITY DEFINER function owning the columns they may not.
-- The F-002 lesson applied in advance: pin columns by grant, never by hoping
-- a policy pins them.

-- 1. Tables. Mirrors ideas/idea_votes: the item reaches its experience
--    through the list join.
create table public.shopping_lists (
  id uuid primary key default gen_random_uuid(),
  experience_id uuid not null references experiences (id) on delete cascade,
  created_by uuid not null references profiles (id),
  name text not null,
  created_at timestamptz not null default now(),
  constraint shopping_lists_name_length check (char_length(name) <= 80),
  constraint shopping_lists_name_not_blank check (btrim(name) <> '')
);

-- checked_at is a timestamp rather than a boolean: "checked, when, by whom"
-- is the record worth keeping, and null is unchecked. checked_by is kept
-- even though today's rule means it usually equals assigned_to — the rule
-- may loosen later, and the record should not have been throwing the
-- information away.
create table public.shopping_items (
  id uuid primary key default gen_random_uuid(),
  list_id uuid not null references shopping_lists (id) on delete cascade,
  added_by uuid not null references profiles (id),
  assigned_to uuid references profiles (id),
  name text not null,
  checked_at timestamptz,
  checked_by uuid references profiles (id),
  created_at timestamptz not null default now(),
  constraint shopping_items_name_length check (char_length(name) <= 120),
  constraint shopping_items_name_not_blank check (btrim(name) <> '')
);

alter table public.shopping_lists enable row level security;
alter table public.shopping_items enable row level security;

create index shopping_lists_experience_idx on public.shopping_lists (experience_id);
create index shopping_items_list_idx on public.shopping_items (list_id);
-- The Shop view's query: everything assigned to me.
create index shopping_items_assigned_idx on public.shopping_items (assigned_to);

-- 2. Is this user a member of the experience this list belongs to?
--    `is_experience_member` answers only for auth.uid(); assignment needs the
--    same question about an arbitrary user — an item must not be assignable
--    to a stranger, because assignment triggers a notification and would
--    otherwise be a spam vector into any profile id.
create function public.is_list_experience_member(target_list_id uuid, target_user_id uuid)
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
  );
$$;

-- 3. Policies.
create policy "members can view shopping lists"
  on shopping_lists for select to authenticated
  using (is_experience_member(experience_id));
create policy "members can create shopping lists"
  on shopping_lists for insert to authenticated
  with check (is_experience_member(experience_id) and created_by = auth.uid());
create policy "creator can rename their shopping list"
  on shopping_lists for update to authenticated
  using (created_by = auth.uid())
  with check (created_by = auth.uid());
create policy "creator can delete their shopping list"
  on shopping_lists for delete to authenticated
  using (created_by = auth.uid());

create policy "members can view shopping items"
  on shopping_items for select to authenticated
  using (is_list_experience_member(list_id, auth.uid()));
create policy "members can add shopping items"
  on shopping_items for insert to authenticated
  with check (
    is_list_experience_member(list_id, auth.uid())
    and added_by = auth.uid()
    -- The anti-spam check described above.
    and (assigned_to is null or is_list_experience_member(list_id, assigned_to))
  );
-- "Members can update" reads broad; the UPDATE column grant below narrows it
-- to name and assigned_to. checked_at/checked_by move only through the RPC.
create policy "members can update shopping items"
  on shopping_items for update to authenticated
  using (is_list_experience_member(list_id, auth.uid()))
  with check (
    is_list_experience_member(list_id, auth.uid())
    and (assigned_to is null or is_list_experience_member(list_id, assigned_to))
  );
create policy "adder can delete their shopping item"
  on shopping_items for delete to authenticated
  using (added_by = auth.uid());

-- 4. The column pin. Direct UPDATE may touch name and assignment, nothing
--    else — list_id and added_by stay immutable to the client role, and the
--    checked pair belongs to the RPC.
revoke update on table public.shopping_items from anon, authenticated;
grant update (name, assigned_to) on table public.shopping_items to authenticated;

-- 5. Checking off. The rule in one place: the assignee, or the adder while
--    the item is unassigned. Definer, because the caller's role has no UPDATE
--    grant on these columns at all.
create function public.set_shopping_item_checked(p_item_id uuid, p_checked boolean)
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

  if not is_list_experience_member(v_item.list_id, auth.uid()) then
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

-- 6. Assignment notifies the assignee — the F-143 pattern, into the existing
--    notifications table. Only when the assignee is someone else, and only
--    when assigned_to actually changed: renaming an item must not re-notify.
--    Reassignment AWAY notifies nobody, deliberately — "you no longer have to
--    buy charcoal" is noise, and the Shop view already reflects it.
create function public.notify_shopping_assignment()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  v_experience_id uuid;
  v_experience_name text;
  v_actor_name text;
begin
  if new.assigned_to is null or new.assigned_to = auth.uid() then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.assigned_to is not distinct from old.assigned_to then
    return new;
  end if;

  select sl.experience_id, e.name into v_experience_id, v_experience_name
  from shopping_lists sl join experiences e on e.id = sl.experience_id
  where sl.id = new.list_id;

  select display_name into v_actor_name from profiles where id = auth.uid();

  -- Self-contained text, like the deletion triggers: experience_id on the
  -- notification is ON DELETE SET NULL, so the body cannot lean on the join.
  insert into public.notifications (experience_id, recipient_id, body)
  values (
    v_experience_id,
    new.assigned_to,
    coalesce(v_actor_name, 'Someone') || ' assigned you "' || new.name || '" in ' || v_experience_name || '.'
  );
  return new;
end;
$$;

create trigger on_shopping_item_assigned
  after insert or update on public.shopping_items
  for each row execute procedure public.notify_shopping_assignment();
