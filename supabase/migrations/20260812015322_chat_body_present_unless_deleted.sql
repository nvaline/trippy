-- The invariant that makes chat_messages.body's nullability mean one thing.
--
-- The previous migration dropped NOT NULL so a tombstone can have no body. On
-- its own that says "body is optional", which is not the intent and is not what
-- `comments` does: it carries
-- `comments_body_present_unless_deleted check (deleted_at is not null or body is not null)`,
-- and this is the same rule for the same reason.
--
-- Two things it buys, and the second is why the client can be simple:
--
--   * A live message cannot be bodyless. Nothing in the insert policy looks at
--     body, so without this a future write path could post an empty bubble that
--     renders as nothing and cannot be told from a bug.
--   * `body is null` becomes exactly equivalent to "deleted", so the thread can
--     render the tombstone off the body alone rather than having to consult two
--     columns and hope they agree.
--
-- Applies cleanly to existing rows: every one has a body and no deleted_at, so
-- the check reads `false or true`.
--
-- A separate migration rather than an edit to the one before it: that one is
-- already applied to dev, and this repo's history is forward-only.
alter table chat_messages
  add constraint chat_messages_body_present_unless_deleted
    check (deleted_at is not null or body is not null);
