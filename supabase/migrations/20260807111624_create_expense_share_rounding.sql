-- F-217: create_expense admitted share sets that do not sum to the expense.
--
-- The check compared round(sum(shares)) against round(amount), then rounded
-- each share INDIVIDUALLY on insert. Sum-then-round is not round-then-sum:
-- measured on dev, shares [3.334, 6.664] against 10.00 passed the check
-- (raw sum 9.998 → rounds to 10.00) and were stored as [3.33, 6.66] — splits
-- totalling 999¢ on an expense recording 1000¢. The invariant this function
-- exists to enforce, "the shares sum to the amount", held only because the
-- shipped client happens to send integer cents / 100.
--
-- The fix: round each share once, up front, and make that rounded set the
-- thing both compared and stored. The sum of already-rounded shares needs no
-- second round, so the equality now holds over exactly the values that land
-- in expense_splits (share_amount is numeric(10,2); inserting the same
-- round(x, 2) is a no-op adjustment).
--
-- Signature unchanged, so existing grants survive the replace and
-- database.types.ts is untouched.

create or replace function public.create_expense(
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

  -- Each share rounded to cents BEFORE summing, so the total compared below
  -- is the total of the values actually inserted. Rounding the raw sum
  -- instead let sub-cent share sets through as splits that did not add up to
  -- the expense (F-217).
  select count(*), coalesce(sum(round((value ->> 'share_amount')::numeric, 2)), 0)
    into v_share_count, v_share_total
  from jsonb_array_elements(p_shares);

  if v_share_count = 0 then
    raise exception 'An expense needs at least one participant';
  end if;

  if v_share_total <> round(p_amount, 2) then
    raise exception 'Shares total %, but the expense is % — they must match', v_share_total, round(p_amount, 2);
  end if;

  -- Without this a caller could attach a debt to an arbitrary user id.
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
