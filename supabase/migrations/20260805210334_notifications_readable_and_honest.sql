-- F-143: notifications were half-built. Rows accumulated that nobody could
-- read, dismiss, or even know existed — and the one place the UI *claimed* a
-- notification had been sent, none was ever written.
--
-- Three changes, in increasing order of how wrong the previous state was.

-- ---------------------------------------------------------------- F-054
-- The UPDATE policy is named "recipients can mark their own notifications
-- read" and permits considerably more than that: with a USING clause and no
-- WITH CHECK, the check falls back to USING, so a recipient may rewrite the
-- `body` of their own notification, or move it to another experience. The blast
-- radius is one's own row, which is why this stayed LOW — but a policy whose
-- name is a lie is a policy nobody reads carefully the next time.
--
-- Pinned the way media.caption and comments.body are pinned: RLS decides *who*,
-- the column grant decides *what*. WITH CHECK cannot do the second job — it
-- sees only the new row and cannot tell which columns moved.
revoke update on table public.notifications from anon, authenticated;
grant update (read_at) on table public.notifications to authenticated;

drop policy "recipients can mark their own notifications read" on notifications;
create policy "recipients can mark their own notifications read" on notifications for update to authenticated
  using (recipient_id = auth.uid())
  -- Stated explicitly rather than inherited from USING: re-pinning
  -- recipient_id here is what stops a row being handed to someone else, and
  -- the default is exactly the kind of thing that reads as deliberate when it
  -- is not.
  with check (recipient_id = auth.uid());

-- ---------------------------------------------------------------- F-143 (a)
-- No DELETE policy existed, so a notification could never be dismissed — it
-- would sit in the list forever, read or not. Deleting rather than a
-- `dismissed_at` column: a dismissed notification has no second life, nothing
-- reports on them, and the alternative is a table that only ever grows.
create policy "recipients can dismiss their own notifications" on notifications for delete to authenticated
  using (recipient_id = auth.uid());

-- ---------------------------------------------------------------- F-143 (b)
-- Deleting an itinerary item told the deleter "AB, CD were notified" and
-- notified nobody. The only trigger on itinerary_items delete tombstones the
-- chat message; no notification row was ever written, by this path or any
-- other. The table's own comment uses this exact scenario as its example.
--
-- BEFORE DELETE so the attendee rows are still present — they cascade with the
-- item, so an AFTER trigger has nobody left to notify.
create function public.notify_attendees_of_itinerary_item_deletion()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  v_experience_name text;
begin
  -- A private item has no attendees but its creator, so there is nobody to
  -- tell. Checked rather than relied upon: the insert below would simply
  -- select no rows, but saying so is cheaper to read than working it out.
  if old.is_private then
    return old;
  end if;

  -- **The cascade guard, and the reason this trigger is not a flood.**
  -- Deleting an experience cascades to its itinerary items, which would fire
  -- this trigger once per item — on top of the single "the experience was
  -- deleted" notification that on_experience_deleted already writes. A member
  -- of a trip with twenty events would get twenty-one notifications for one
  -- action. During that cascade the parent row is already gone from this
  -- transaction's view, which is exactly what distinguishes "this item was
  -- removed" from "all of this is being removed".
  select name into v_experience_name from experiences where id = old.experience_id;
  if not found then
    return old;
  end if;

  -- Self-contained text, per the table's design note: experience_id is
  -- ON DELETE SET NULL, so a body that leaned on the join would become
  -- meaningless the moment the experience went away.
  insert into public.notifications (experience_id, recipient_id, body)
  select
    old.experience_id,
    a.user_id,
    '"' || old.title || '" on ' || to_char(old.item_date, 'FMDy, FMMon FMDD') ||
      ' was removed from ' || v_experience_name || '.'
  from public.itinerary_item_attendees a
  where a.itinerary_item_id = old.id
    -- Everyone but whoever is doing the deleting. Pending invitees are
    -- included deliberately: their invitation is disappearing too, and an
    -- invite that silently evaporates is the same defect in a smaller form.
    and a.user_id <> auth.uid();

  return old;
end;
$$;

create trigger on_itinerary_item_deleted_notify_attendees
  before delete on public.itinerary_items
  for each row execute procedure public.notify_attendees_of_itinerary_item_deletion();
