-- Make reactions usable (F-141). MVP item 2 promises "comments/reactions";
-- the table, its SELECT policy and its INSERT policy have existed since the
-- baseline, with zero client code and two gaps that made it unusable as
-- designed even if a client had existed.

-- ---------------------------------------------------------------------------
-- 1. A reaction was irrevocable.
--
-- reactions had SELECT and INSERT policies and no DELETE policy, so RLS denied
-- every delete: probed as insert-allowed, delete-impossible. Adding a reaction
-- was a one-way door.
--
-- Keyed on current membership as well as authorship, mirroring "uploader can
-- delete their media": authorship is not permanent here, and a removed member
-- must not reach back into an experience's content (F-064).
-- ---------------------------------------------------------------------------
create policy "user can remove their own reaction" on reactions for delete to authenticated
  using (
    user_id = auth.uid()
    and exists (
      select 1 from media
      where media.id = reactions.media_id
        and is_experience_member(media.experience_id)
    )
  );

-- ---------------------------------------------------------------------------
-- 2. `emoji` was unbounded text.
--
-- The column had no length limit and no value restriction — the text-limits
-- migration never covered it, because nothing wrote to the table. A member
-- could store a megabyte of anything and the timeline would render it.
--
-- A fixed set rather than a length cap: it bounds the column absolutely, makes
-- the UI a row of six buttons instead of an emoji-picker dependency, and turns
-- "add another reaction" into an explicit migration rather than a silent data
-- change. The client's copy of this list lives in src/app/core/db-enums.ts,
-- per the convention for `check (x in (...))` columns.
--
-- Note U+FE0F: the heart is '❤️' (U+2764 U+FE0F), not '❤' (U+2764). The two
-- are different strings to Postgres, so the client must send the same bytes —
-- the reaction probe inserts all six from the client's own list to prove it.
-- ---------------------------------------------------------------------------
alter table reactions
  add constraint reactions_emoji_allowed
  check (emoji in ('👍', '❤️', '😂', '😮', '😢', '🎉'));

-- ---------------------------------------------------------------------------
-- 3. No index.
--
-- F-151 added fifteen indexes and skipped this table, correctly: nothing
-- queried it. The photo page now reads reactions by media_id on every open.
-- ---------------------------------------------------------------------------
create index reactions_media_idx on reactions (media_id);
