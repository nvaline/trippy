-- Expenses: the write path. MVP item 3.
--
-- expenses and expense_splits have existed since the first schema with select
-- policies and nothing able to write to them — an earlier audit finding (M8)
-- recorded that the missing INSERT policy on expense_splits was deliberate,
-- since write policies for an unbuilt feature are attack surface with no user
-- behind them. This is the feature, so here is the write path.

-- ---------------------------------------------------------------
-- create_expense: an expense and its splits, atomically.
--
-- A security-definer function rather than the INSERT policy that finding
-- sketched, for two reasons.
--
-- Atomicity: inserting the expense and then its splits as two client calls can
-- fail between them, leaving an expense whose shares don't exist — a debt owed
-- by nobody. This app has been bitten twice by exactly that shape (a storage
-- upload whose media row never landed, and an experience delete that stranded
-- every file), so a second write that must not happen alone belongs in one
-- transaction.
--
-- Enforcement: the invariant that matters is "the shares sum to the amount",
-- and no row-level policy can express it — every individual split row looks
-- perfectly valid in isolation. It has to be checked where the whole set is
-- visible at once.
--
-- Consequently expense_splits still has no INSERT policy, and doesn't need one.
-- ---------------------------------------------------------------
create function public.create_expense(
  p_experience_id uuid,
  p_description text,
  p_amount numeric,
  p_expense_date date,
  p_split_method text,
  p_shares jsonb
)
returns uuid
language plpgsql
security definer set search_path = public
as $$
declare
  v_expense_id uuid;
  v_share_total numeric;
  v_share_count int;
  v_member_count int;
begin
  if not is_experience_member(p_experience_id) then
    raise exception 'Not a member of this experience';
  end if;

  if p_amount is null or p_amount <= 0 then
    raise exception 'Amount must be greater than zero';
  end if;

  select count(*), coalesce(sum((value ->> 'share_amount')::numeric), 0)
    into v_share_count, v_share_total
  from jsonb_array_elements(p_shares);

  if v_share_count = 0 then
    raise exception 'An expense needs at least one participant';
  end if;

  -- Rounded to cents on both sides: the column is numeric(10,2), so a share of
  -- 3.333 would be silently rounded on insert and the total would stop matching.
  if round(v_share_total, 2) <> round(p_amount, 2) then
    raise exception 'Shares total %, but the expense is % — they must match', round(v_share_total, 2), round(p_amount, 2);
  end if;

  -- Every participant must be a member of this experience. Without this a
  -- caller could attach a debt to an arbitrary user id.
  select count(*) into v_member_count
  from jsonb_array_elements(p_shares) s
  join experience_members em
    on em.user_id = (s.value ->> 'user_id')::uuid
   and em.experience_id = p_experience_id;

  if v_member_count <> v_share_count then
    raise exception 'Every participant must be a member of this experience';
  end if;

  insert into expenses (experience_id, paid_by, description, amount, expense_date, split_method)
  values (p_experience_id, auth.uid(), p_description, round(p_amount, 2), coalesce(p_expense_date, current_date), p_split_method)
  returning id into v_expense_id;

  insert into expense_splits (expense_id, user_id, share_amount)
  select v_expense_id, (value ->> 'user_id')::uuid, round((value ->> 'share_amount')::numeric, 2)
  from jsonb_array_elements(p_shares);

  return v_expense_id;
end;
$$;

revoke execute on function public.create_expense(uuid, text, numeric, date, text, jsonb) from public;
grant execute on function public.create_expense(uuid, text, numeric, date, text, jsonb) to authenticated;

-- ---------------------------------------------------------------
-- mark_split_paid: settles one share, and touches nothing else.
--
-- Restricted to the expense's paid_by — the person owed is the one who can
-- confirm the money arrived. Letting the debtor clear their own share would be
-- friendlier and self-serving in equal measure; if that trade is wanted later,
-- widen the check here rather than adding an UPDATE policy.
--
-- Deliberately still no UPDATE policy on expense_splits. The one this replaces
-- had USING and no WITH CHECK, so it pinned no columns at all and let anyone
-- who owed money set their own share_amount to zero.
-- ---------------------------------------------------------------
create function public.mark_split_paid(p_split_id uuid)
returns void
language plpgsql
security definer set search_path = public
as $$
begin
  update expense_splits s
  set is_paid = true, paid_at = now()
  where s.id = p_split_id
    and not s.is_paid
    and exists (
      select 1 from expenses e
      where e.id = s.expense_id
        and e.paid_by = auth.uid()
    );

  if not found then
    raise exception 'No unsettled share to mark paid';
  end if;
end;
$$;

revoke execute on function public.mark_split_paid(uuid) from public;
grant execute on function public.mark_split_paid(uuid) to authenticated;

-- ---------------------------------------------------------------
-- Deleting an expense, so a mistake can be corrected. Splits cascade.
--
-- No update policy, deliberately, matching itinerary_items: correcting an
-- expense is delete-and-re-add. A row-level update on the money table is what
-- the earlier finding was about, and it would also let share_amount drift out
-- of agreement with the total that create_expense just enforced.
-- ---------------------------------------------------------------
create policy "payer can delete their expense" on expenses for delete to authenticated
  using (paid_by = auth.uid());
