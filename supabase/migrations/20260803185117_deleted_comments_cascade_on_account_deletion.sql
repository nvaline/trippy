-- F-060: give the deleted-comments archive a retention story.
--
-- deleted_comments is written only by delete_comment() and readable by no
-- client role, which meant its rows could be removed by nobody — and its
-- profile FKs (restrictive by default) turned the future "delete my account"
-- path from blocked-by-rows-the-user-could-clear into blocked-by-rows-nobody-
-- can-touch.
--
-- Decision (2026-08-03): archived text lives until the author's account is
-- deleted, then cascades away with it (auth.users -> profiles ->
-- deleted_comments). A time-based TTL was considered and deliberately not
-- adopted — the archive exists for debugging and future detail, and pruning it
-- on a clock would undercut that without a privacy requirement asking for it.
-- Revisit if a privacy policy ever sets one.

alter table public.deleted_comments
  drop constraint deleted_comments_author_id_fkey,
  add constraint deleted_comments_author_id_fkey
    foreign key (author_id) references public.profiles (id) on delete cascade,
  drop constraint deleted_comments_deleted_by_fkey,
  add constraint deleted_comments_deleted_by_fkey
    foreign key (deleted_by) references public.profiles (id) on delete cascade;
