-- Reactions for chat messages (design 11a/11b).
--
-- Mirrors `reactions` (photos) exactly rather than widening that table to a
-- polymorphic FK: this schema already keeps one archive/policy set per
-- content kind (deleted_comments vs. deleted_chat_messages), and a second
-- nullable FK column on `reactions` would let a row point at neither or both.
-- `summarizeReactions()` (src/app/experiences/reaction-summary.ts) already
-- takes a bare `{emoji, user_id}[]`, so the client side needs no new helper —
-- only a new query source.

create table chat_message_reactions (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references chat_messages (id) on delete cascade,
  user_id uuid not null references profiles (id),
  -- Same fixed set as `reactions.emoji`, and the same reason: it bounds the
  -- column absolutely and makes the picker six buttons, not an emoji
  -- keyboard. Kept identical to the photo picker rather than a subset, so
  -- src/app/core/db-enums.ts's REACTION_EMOJI stays the one client-side list
  -- both surfaces read.
  emoji text not null,
  created_at timestamptz not null default now(),
  -- One of each emoji per person per message, so toggling is delete-or-insert
  -- — same shape as `reactions`' own unique constraint.
  unique (message_id, user_id, emoji),
  constraint chat_message_reactions_emoji_allowed check (emoji in ('👍', '❤️', '😂', '😮', '😢', '🎉'))
);

-- message_id is the only column ever filtered on (one experience's chat at a
-- time), so it is the one worth indexing — same reasoning as
-- user_blocks_blocked_idx: a foreign key does not index itself.
create index chat_message_reactions_message_idx on chat_message_reactions (message_id);

alter table chat_message_reactions enable row level security;

-- Membership is checked through chat_messages.experience_id rather than a
-- second join to experience_members, mirroring `reactions`' own policies
-- (which go through media.experience_id) exactly.
create policy "members can view chat reactions" on chat_message_reactions for select to authenticated
  using (exists (
    select 1 from chat_messages
    where chat_messages.id = chat_message_reactions.message_id
      and is_experience_member(chat_messages.experience_id)
  ));
create policy "members can add chat reactions" on chat_message_reactions for insert to authenticated
  with check (user_id = auth.uid() and exists (
    select 1 from chat_messages
    where chat_messages.id = chat_message_reactions.message_id
      and is_experience_member(chat_messages.experience_id)
  ));
-- Authorship is not permanent, and a removed member must not reach back into
-- content (F-064) — the same reasoning `reactions`' own DELETE policy states,
-- reused verbatim: membership is required as well as authorship.
create policy "user can remove their own chat reaction" on chat_message_reactions for delete to authenticated
  using (
    user_id = auth.uid()
    and exists (
      select 1 from chat_messages
      where chat_messages.id = chat_message_reactions.message_id
        and is_experience_member(chat_messages.experience_id)
    )
  );

-- Bound onto chat's EXISTING realtime channel (chat:${experienceId}), which
-- already carries chat_messages. F-286: one postgres_changes binding on a
-- table outside this publication silences the entire channel it's added to,
-- not just its own events — so this table must join the publication in the
-- same migration that adds any binding for it, never after.
alter publication supabase_realtime add table chat_message_reactions;
