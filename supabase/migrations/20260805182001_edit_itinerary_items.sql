-- F-145: itinerary items could not be edited, and the workaround was worse
-- than the typo. Delete-and-recreate cascades away every attendee row and
-- every pending invite, and leaves two permanent system messages in chat (a
-- tombstoned "added" for the old item, a fresh "added" for the new one) — so
-- correcting a start time cost the host their whole guest list.
--
-- Done with column grants rather than an RPC, the opposite choice from
-- update_experience next door, because the two problems differ. An experience
-- edit has to be *creator-only* and re-derive state (clearing the geocode
-- cache), which is procedural; an item edit is a plain UPDATE whose only rule
-- is "the creator, and only these four columns". RLS WITH CHECK sees just the
-- new row and cannot tell which columns moved, so pinning columns is the
-- privilege system's job — the same pattern media.caption and comments.body
-- already use.
revoke update on table public.itinerary_items from anon, authenticated;
grant update (title, item_date, start_time, end_time) on table public.itinerary_items to authenticated;

-- is_private is deliberately NOT editable. Flipping a public item private
-- would strand its existing attendees and any pending invites behind a select
-- policy that only shows the item to its creator — invitations their
-- recipients could no longer see, which is exactly the state the invite policy
-- refuses to create in the first place. Flipping the other way would publish a
-- private item's guest list. Both need a real decision about what happens to
-- the attendee rows; neither is "edit the title".
--
-- experience_id, created_by and source_idea_id are likewise unwritable: an
-- item that could change experience would escape the membership check that
-- authorised it.
create policy "creator can edit their itinerary item" on itinerary_items for update to authenticated
  using (created_by = auth.uid())
  with check (created_by = auth.uid());

-- The existing check (end_time > start_time) applies to UPDATE unchanged, so
-- an edit cannot invert an item's times.

-- Keeps the system chat message truthful after an edit, by rewriting the
-- existing one in place rather than posting a second.
--
-- Posting a new message was the alternative and is what delete-and-recreate
-- effectively did: it is the behaviour F-145 called out as worse collateral
-- than the mistake being fixed. The wording is unchanged from
-- notify_chat_of_new_itinerary_item because it stays accurate — the event *is*
-- now at the new time — and two formats would make an edited event look like a
-- different kind of thing in the transcript.
--
-- security definer for the same reason as the insert-time notifier: these rows
-- carry author_id = null, which the "post as yourself" chat policy would never
-- permit.
create function public.sync_chat_with_itinerary_item()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  update public.chat_messages
  set body = new.title || ' added to the itinerary for ' ||
    to_char(new.item_date, 'FMDy, FMMon FMDD') || ', ' ||
    to_char(new.start_time, 'FMHH12:MI AM') || ' – ' ||
    to_char(new.end_time, 'FMHH12:MI AM')
  where itinerary_item_id = new.id
    -- Only the system announcement: a member's own message that happens to
    -- link to the item is theirs, not ours to rewrite.
    and author_id is null
    -- A tombstoned message records that the item was deleted; rewriting it
    -- would erase that history. Unreachable today (the row is gone by then)
    -- and cheap insurance against a future soft delete.
    and itinerary_item_deleted_at is null;
  return new;
end;
$$;

create trigger on_itinerary_item_updated_chat_message
  after update on public.itinerary_items
  for each row
  when (
    -- A private item never got an announcement to keep in sync. is_private
    -- cannot change (no column grant), so new and old always agree here.
    not new.is_private
    and (
      old.title is distinct from new.title
      or old.item_date is distinct from new.item_date
      or old.start_time is distinct from new.start_time
      or old.end_time is distinct from new.end_time
    )
  )
  execute procedure public.sync_chat_with_itinerary_item();
