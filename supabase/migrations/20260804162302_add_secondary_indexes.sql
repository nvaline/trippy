-- F-151: the schema had zero secondary indexes.
--
-- Every experience-scoped client query was a sequential scan, and Postgres does
-- not index foreign keys automatically. The gap stayed invisible because the
-- hottest policy path is covered by accident: is_experience_member() reads
-- experience_members, whose unique (experience_id, user_id) happens to index
-- the lookup column. Nothing else was so lucky.
--
-- Two kinds of index here, and they are not the same argument:
--
--   1. Read paths — one index per measured client query shape, column order
--      matching the filter-then-sort the query actually issues.
--   2. Foreign keys with cascade or set null — an unindexed child FK makes the
--      *parent* delete scan the child table. These cost nothing to read and
--      everything the first time someone deletes an experience with a year of
--      chat in it.
--
-- Plain CREATE INDEX, not CONCURRENTLY: the Supabase CLI runs a migration
-- inside a transaction and CONCURRENTLY cannot. That is fine at present
-- volumes. If a future index targets a large hot table, it needs to go out
-- as its own migration outside a transaction.

-- ---------------------------------------------------------------- read paths

-- .eq('experience_id').order('created_at') — and the realtime publication's
-- filter experience_id=eq.<id>, which is evaluated per change. chat_messages is
-- the fastest-growing table in the schema.
create index chat_messages_experience_created_idx
  on chat_messages (experience_id, created_at);

-- .eq('experience_id').eq('media_type','photo').order('created_at')
create index media_experience_type_created_idx
  on media (experience_id, media_type, created_at);

-- .eq('media_id').order('created_at') — photo detail. Also covers the
-- comments.media_id cascade.
create index comments_media_created_idx
  on comments (media_id, created_at);

-- .eq('experience_id').order('expense_date')
create index expenses_experience_date_idx
  on expenses (experience_id, expense_date);

-- .eq('experience_id') — list loads, no sort applied by the client.
create index itinerary_items_experience_idx on itinerary_items (experience_id);
create index ideas_experience_idx           on ideas (experience_id);
create index experience_invites_experience_idx on experience_invites (experience_id);

-- friendships is read as .or(user_id_1.eq.<me>, user_id_2.eq.<me>). The
-- unique (user_id_1, user_id_2) indexes the left column only, so half of every
-- friend lookup was a scan.
create index friendships_user2_idx on friendships (user_id_2);

-- ------------------------------------------------- foreign keys, delete paths

-- on delete cascade from experiences. comments carries experience_id as well as
-- media_id, and only the latter is covered by a read-path index above.
create index comments_experience_idx on comments (experience_id);

-- on delete set null from ideas. Deleting an idea is a live user action, so
-- this is present cost rather than anticipated cost.
create index itinerary_items_source_idea_idx on itinerary_items (source_idea_id);

-- on delete set null from experiences. The deletion trigger already writes
-- notifications rows, so experience deletion touches this table today.
create index notifications_experience_idx on notifications (experience_id);

-- on delete cascade from profiles, both of them. Without these an account
-- deletion would sequentially scan the comment archive.
create index deleted_comments_author_idx     on deleted_comments (author_id);
create index deleted_comments_deleted_by_idx on deleted_comments (deleted_by);

-- Forward-looking, and deliberately so: nothing reads notifications yet
-- (F-143), but recipient_id is the only column any future query would filter
-- on. Recorded here so the gap does not silently return when that UI lands.
create index notifications_recipient_idx on notifications (recipient_id);

-- Deliberately NOT indexed: the ~18 no-action FKs to profiles (created_by,
-- author_id, paid_by, uploaded_by, suggested_by, invited_by, …). They are
-- restrict-by-omission (F-162) and would only matter for account deletion,
-- which does not exist (F-129). Eighteen indexes carrying write cost for an
-- unbuilt delete path is speculative; whoever builds account deletion should
-- add them then, and this comment is where that decision is recorded.
