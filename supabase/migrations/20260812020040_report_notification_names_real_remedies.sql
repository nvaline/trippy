-- The report notification promised a power the organiser did not have.
--
-- F-271 shipped this body on 2026-08-11:
--
--   '. You can remove content or members from the trip.'
--
-- The members half is true (remove_experience_member). **The content half was
-- false for everything the organiser did not write.** There is no organiser
-- moderation right anywhere in this schema: "creator can delete their own idea"
-- means the row's author, not the trip's, and the one migration whose filename
-- suggests otherwise (creator_can_delete_experience_media) grants delete on
-- storage.objects for the sweep that runs when an experience is deleted.
--
-- F-146 has just made it true for ONE kind: delete_chat_message() authorises
-- the experience creator, so a reported message really can be removed now. It
-- is still false for media, comments and ideas — filed as its own finding
-- rather than quietly widened into app-wide moderation here.
--
-- So the body becomes kind-aware and claims only what the caller can actually
-- do. The alternative — one sentence hedged enough to be true of every kind —
-- would leave the organiser of a reported message not knowing they can act.
create or replace function public.notify_creator_of_report()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  v_creator uuid;
  v_experience_name text;
  v_what text;
  v_remedy text;
begin
  select created_by, name into v_creator, v_experience_name
  from experiences where id = new.experience_id;

  if v_creator is null then
    return new;
  end if;

  -- Do not route a complaint to the person it is about. Without this branch,
  -- "report the organiser" notifies the organiser that they have been reported
  -- — which is worse than silence, because it identifies the reporter by
  -- elimination in a small group.
  if new.target_kind = 'member' and new.target_id = v_creator then
    return new;
  end if;

  -- Nor tell someone they reported something.
  if new.reporter_id = v_creator then
    return new;
  end if;

  v_what := case new.target_kind
    when 'media' then 'a photo or video'
    when 'comment' then 'a comment'
    when 'message' then 'a chat message'
    when 'idea' then 'an idea'
    when 'member' then 'a member'
    else 'something'
  end;

  -- Only what this organiser can actually do about this kind of thing.
  v_remedy := case new.target_kind
    when 'message' then 'You can delete the message, or remove members from the trip.'
    else 'You can remove members from the trip.'
  end;

  insert into public.notifications (experience_id, recipient_id, body)
  values (
    new.experience_id,
    v_creator,
    'Someone reported ' || v_what || ' in ' || coalesce(v_experience_name, 'your trip')
      || '. ' || v_remedy
  );

  return new;
end;
$$;
