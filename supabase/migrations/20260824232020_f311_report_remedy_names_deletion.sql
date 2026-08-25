-- F-311: the organiser is told what they can actually do about a report.
--
-- `notify_creator_of_report` has said "You can remove members from the trip."
-- for every reported photo, comment and idea since it was written, and the
-- comment above the CASE asserted in as many words that "there is no organiser
-- moderation right in this schema".
--
-- That stopped being true on 2026-08-12. `20260812185457_organiser_moderation`
-- (F-275) gave the organiser a DELETE branch on media, ideas and comments — it
-- landed hours AFTER `20260812020040_report_notification_names_real_remedies`
-- wrote this copy, and overtook it. The report sheet, which tells the REPORTER
-- the same thing, was updated in that PR and is correct and spec-covered; only
-- this trigger was missed, in both projects.
--
-- The cost was not cosmetic. An organiser told a photo was reported read that
-- their only remedy was removing the person who posted it — "a sledgehammer
-- for one bad photo", in the words of the migration that built the alternative.
-- The remedy the group actually had was the one nobody offered.
--
-- Body-only change: no table, policy, grant or trigger is touched, so there is
-- no client half and no deploy ordering constraint. The revoke (F-277) survives
-- `create or replace`, which preserves grants.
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

  -- Only what this organiser can actually do about this kind of thing, and the
  -- history is why it is worded per kind rather than once. The first version
  -- said "You can remove content or members from the trip", and the content
  -- half was false for everything they did not write: there was no organiser
  -- moderation right in this schema at all. F-146 made it true for chat by
  -- authorising the creator in delete_chat_message(), and F-275
  -- (20260812185457_organiser_moderation) made it true for media, comments and
  -- ideas. So it is now true for every kind EXCEPT member, where the remedy is
  -- removal because there is no content to delete.
  --
  -- This comment denied the privilege existed for twelve days after it shipped
  -- (F-311). The capability migration landed the SAME DAY as the copy migration
  -- that wrote this text, hours later, and overtook it. The report sheet was
  -- updated in that PR; this function was not, so an organiser was told their
  -- only remedy was removing a member — a sledgehammer for one bad photo, which
  -- is the exact outcome F-275 set out to remove. A comment DENYING a privilege
  -- exists is how a privilege surface goes unaudited; keep this one true.
  v_remedy := case new.target_kind
    when 'member' then 'You can remove members from the trip.'
    else 'You can delete it, or remove members from the trip.'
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
