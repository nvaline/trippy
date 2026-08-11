-- A way to report content and people (F-271).
--
-- Play's UGC policy requires apps serving "a specified set of users" — an
-- invite-only trip is that — to provide in-app functionality to report content
-- and users. Blocking is required only for PUBLIC user-generated content, which
-- trippy is not, so it is deliberately not built here: leaving an experience
-- (F-236) is the member's own escape hatch and takes effect immediately.
--
-- The store is not the reason to build it, though. A member being harassed
-- inside a private trip has no recourse today beyond leaving, and that is true
-- whether or not trippy ever reaches a store.

-- ============================================================
-- content_reports
-- ============================================================
--
-- INSERT-ONLY for clients, in `client_reports`' mould: no select/update/delete
-- policy AND no privilege. The double spelling is F-215's lesson — a restore
-- re-CREATEs objects, Supabase's default privileges grant ALL on them, and
-- pg_dump's ACL output is purely additive, so only a *declared* revoke gets
-- re-applied.
--
-- Unreadable by design rather than by omission: a report names another member,
-- so a readable table would be a way to enumerate who has been complained
-- about. Reports are read in the SQL editor, like client_reports.
create table content_reports (
  id uuid primary key default gen_random_uuid(),

  -- Defaulted AND pinned by the insert policy. The default alone would let a
  -- caller name someone else as the reporter.
  reporter_id uuid not null default auth.uid() references profiles (id) on delete cascade,

  experience_id uuid not null references experiences (id) on delete cascade,

  target_kind text not null,
  -- Deliberately NOT a foreign key: it points into one of five tables depending
  -- on target_kind, and there is no constraint that can express that. The
  -- insert policy does the work a FK would, and does more of it — see below.
  target_id uuid not null,

  reason text not null,
  note text,
  created_at timestamptz not null default now(),

  constraint content_reports_target_kind_check
    check (target_kind in ('media', 'comment', 'message', 'idea', 'member')),
  constraint content_reports_reason_check
    check (reason in ('harassment', 'sexual', 'violence', 'spam', 'other')),
  constraint content_reports_note_length
    check (note is null or char_length(note) <= 1000)
);

create index content_reports_experience_created_idx
  on content_reports (experience_id, created_at desc);

alter table content_reports enable row level security;

-- Does the reported thing actually live in the experience being reported?
--
-- **This is the clause that matters, and it is not about tidiness.** An insert
-- policy that checked membership alone would turn this table into a
-- cross-experience oracle: pair your own experience_id with a media id from a
-- trip you are not in, and the accept/reject tells you whether that row exists.
-- Nothing in the client would ever attempt it, which is exactly why it is
-- enforced here and proved by probe rather than left to the UI — the same shape
-- as set_experience_cover()'s second check (F-086), and F-002 before that.
--
-- security definer so the lookup is not itself filtered by the RLS of the table
-- being looked at: the question is "does this row belong to that experience",
-- not "may the caller read this row".
create function public.report_target_belongs_to(
  p_experience_id uuid,
  p_target_kind text,
  p_target_id uuid
)
returns boolean
language sql
security definer set search_path = public
stable
as $$
  select case p_target_kind
    when 'media' then exists (
      select 1 from media where id = p_target_id and experience_id = p_experience_id)
    when 'comment' then exists (
      select 1 from comments where id = p_target_id and experience_id = p_experience_id)
    when 'message' then exists (
      select 1 from chat_messages where id = p_target_id and experience_id = p_experience_id)
    when 'idea' then exists (
      select 1 from ideas where id = p_target_id and experience_id = p_experience_id)
    -- A reported *person* is a member of the experience, not a row in it.
    when 'member' then exists (
      select 1 from experience_members
      where user_id = p_target_id and experience_id = p_experience_id)
    else false
  end;
$$;

revoke execute on function public.report_target_belongs_to(uuid, text, uuid) from public, anon;
grant execute on function public.report_target_belongs_to(uuid, text, uuid) to authenticated;

create policy "members can report content in their own experience"
  on content_reports for insert to authenticated
  with check (
    reporter_id = auth.uid()
    and is_experience_member(experience_id)
    and report_target_belongs_to(experience_id, target_kind, target_id)
  );

-- No select/update/delete policy, and the privileges revoked to match.
revoke select, update, delete on table public.content_reports from anon, authenticated;
grant delete on table public.content_reports to service_role;

-- ============================================================
-- Telling someone, without telling them who
-- ============================================================
--
-- There is no moderation team, so the group polices itself: the creator can
-- already delete content and remove members. This gives them the signal.
--
-- Two things the body deliberately does NOT contain:
--
--   1. **The reporter.** In a group of friends, attribution is what stops
--      people reporting at all — the feature would be decorative. The row keeps
--      reporter_id; the notification does not surface it.
--   2. **The note.** Free text written by one member, delivered verbatim to
--      another, is a way to send a message while appearing to file a report.
--
-- Self-contained text, like the deletion triggers: notifications.experience_id
-- is ON DELETE SET NULL, so the body cannot lean on a join that may vanish.
create function public.notify_creator_of_report()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  v_creator uuid;
  v_experience_name text;
  v_what text;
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

  insert into public.notifications (experience_id, recipient_id, body)
  values (
    new.experience_id,
    v_creator,
    'Someone reported ' || v_what || ' in ' || coalesce(v_experience_name, 'your trip')
      || '. You can remove content or members from the trip.'
  );

  return new;
end;
$$;

create trigger content_reports_notify_creator
  after insert on content_reports
  for each row execute function public.notify_creator_of_report();
