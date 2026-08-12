-- A chat message can be taken back (F-146).
--
-- chat_messages had no UPDATE policy and no DELETE policy at all — the only
-- permanent-by-accident content in the app. `comments`, the other text surface,
-- has had an edit policy, a soft-delete RPC, an archive and a tombstone since
-- 2026-08-03. This closes the asymmetry for deletion.
--
-- **Editing is deliberately NOT built.** The finding's complaint is permanence
-- — a message sent to the wrong trip, or one regretted immediately — and delete
-- answers that completely. Edit would add a column, a policy, a column grant, a
-- realtime field and a decision about whether edits expire, for a different
-- problem nobody has reported.
--
-- F-271 is why this became urgent rather than merely old: the report sheet was
-- wired into the chat tab this morning, so a member can report someone else's
-- message while the author cannot remove their own.

-- ============================================================
-- The columns
-- ============================================================
--
-- body becomes NULLABLE rather than being blanked to ''. That is deliberate and
-- it is a testing decision as much as a modelling one: db:gen-types turns the
-- column into `string | null`, so every render site that assumed a string
-- becomes a COMPILE ERROR. Blanking to '' would have compiled everywhere and
-- shipped an empty bubble wherever a site forgot to check. F-152 is the whole
-- argument for generated types and this is it being used.
alter table chat_messages
  alter column body drop not null,
  add column deleted_at timestamptz,
  add column deleted_by uuid references profiles (id);

-- ============================================================
-- The archive
-- ============================================================
--
-- Shaped exactly like deleted_comments: INSERT-ONLY for clients, with **no
-- select/update/delete policy AND no privilege**. The double spelling is
-- F-215's lesson — a restore re-CREATEs objects, Supabase's default privileges
-- grant ALL on them, and pg_dump's ACL output is purely additive, so only a
-- *declared* revoke gets re-applied.
--
-- Why archive at all, since this is a privacy cost and was a decision rather
-- than a default: F-271 gave it a purpose it did not have before. A member
-- reports a message, the organiser is notified — and if the author deletes it
-- first, the organiser opens the trip and finds nothing. The archive is what
-- makes the report survive the deletion.
--
-- The privacy policy discloses this, and promised-capabilities.test.mjs holds
-- the two together: the table exists iff the policy says so.
create table deleted_chat_messages (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null,
  -- Nullable for the same reason deleted_comments' is: notifications and
  -- archives outlive the experience they came from.
  experience_id uuid,
  author_id uuid not null,
  body text not null,
  message_created_at timestamptz not null,
  deleted_by uuid not null,
  deleted_at timestamptz not null default now(),
  constraint deleted_chat_messages_author_id_fkey
    foreign key (author_id) references profiles (id) on delete cascade,
  constraint deleted_chat_messages_deleted_by_fkey
    foreign key (deleted_by) references profiles (id) on delete cascade
);

alter table deleted_chat_messages enable row level security;

revoke select, insert, update, delete on table public.deleted_chat_messages from anon, authenticated;

-- ============================================================
-- delete_chat_message
-- ============================================================
--
-- The ONLY write path. No UPDATE policy is added to chat_messages, matching how
-- delete_comment() owns comment deletion: a definer function can do the archive
-- insert and the blanking as one operation, where a policy could only authorise
-- half of it.
--
-- Two people may delete a message, and the second clause is the one worth
-- explaining. The author, obviously. And the **experience creator**, because
-- F-271's notification tells them a message was reported and invites them to
-- act — and until this function existed there was nothing they could do about
-- a message they did not write. That clause is what makes the report flow's
-- remedy real on the surface where reporting is most likely to matter.
--
-- SYSTEM MESSAGES RESIST BOTH. `author_id is null` marks a message posted by a
-- trigger (an itinerary item added, changed or removed), and those are the
-- itinerary's own record rather than anyone's speech: they already tombstone
-- themselves when their item is deleted, and nobody authored them to take back.
--
-- Membership is required in both branches — authorship does not outlive
-- membership (F-064), and a definer function never passes through the SELECT
-- policy, so this is the one place that has to say so out loud (F-193).
create function public.delete_chat_message(p_message_id uuid)
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  v_message chat_messages%rowtype;
  v_is_creator boolean;
begin
  select * into v_message
  from chat_messages
  where id = p_message_id
    and deleted_at is null
    -- Never a system message, whoever is asking.
    and author_id is not null
  for update;

  if not found then
    raise exception 'No such message to delete';
  end if;

  if not is_experience_member(v_message.experience_id) then
    raise exception 'No such message to delete';
  end if;

  select created_by = auth.uid() into v_is_creator
  from experiences
  where id = v_message.experience_id;

  if v_message.author_id <> auth.uid() and not coalesce(v_is_creator, false) then
    raise exception 'No such message to delete';
  end if;

  insert into deleted_chat_messages (
    message_id, experience_id, author_id, body, message_created_at, deleted_by
  )
  values (
    v_message.id, v_message.experience_id, v_message.author_id,
    v_message.body, v_message.created_at, auth.uid()
  );

  update chat_messages
  set body = null,
      deleted_at = now(),
      deleted_by = auth.uid()
  where id = p_message_id;
end;
$$;

revoke execute on function public.delete_chat_message(uuid) from public, anon;
grant execute on function public.delete_chat_message(uuid) to authenticated;
