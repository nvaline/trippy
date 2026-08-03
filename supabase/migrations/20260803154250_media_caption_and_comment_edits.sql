-- F-046 build-out: let the uploader write media.caption, and let a comment's
-- author edit and delete it. Both were stranded by having no UPDATE (and for
-- comments, no DELETE) policy at all.
--
-- Column pinning: RLS WITH CHECK sees only the new row, so a plain UPDATE
-- policy cannot stop the uploader from rewriting storage_path or re-pointing
-- experience_id — the same class of gap as F-049/F-054. Instead of a definer
-- RPC, these two use column-level privileges, which PostgREST respects: an
-- update naming any non-granted column fails with "permission denied" before
-- RLS is consulted, so the policy only has to answer *whose rows*.
--
-- NOTE: db:check-sync compares policies/functions/constraints/extensions/
-- tables, not grants — the grant lines below are kept in sync with
-- supabase/schema.sql by same-commit discipline only.

revoke update on table public.media from anon, authenticated;
grant update (caption) on table public.media to authenticated;

create policy "uploader can edit their media caption" on public.media
  for update to authenticated
  using (uploaded_by = auth.uid())
  with check (uploaded_by = auth.uid());

revoke update on table public.comments from anon, authenticated;
grant update (body) on table public.comments to authenticated;

create policy "author can edit their comment" on public.comments
  for update to authenticated
  using (author_id = auth.uid())
  with check (author_id = auth.uid());

-- Author-only, matching "uploader can delete their media". Moderation
-- (owner/admin removing others' comments) is a separate decision, not made.
create policy "author can delete their comment" on public.comments
  for delete to authenticated
  using (author_id = auth.uid());

-- Edited comments carry an honest "(edited)" marker. The column is stamped by
-- a BEFORE trigger, not the client: a trigger may set NEW columns the caller
-- has no privilege on (only body is granted), so the timestamp can be neither
-- faked nor suppressed.
alter table public.comments add column edited_at timestamptz;

create function public.set_comment_edited_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.body is distinct from old.body then
    new.edited_at := now();
  end if;
  return new;
end;
$$;

create trigger comments_set_edited_at
  before update on public.comments
  for each row execute function public.set_comment_edited_at();