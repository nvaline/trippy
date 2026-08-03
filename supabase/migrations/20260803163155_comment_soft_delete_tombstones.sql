-- Deleting a comment now leaves a tombstone in the thread ("Comment deleted")
-- instead of the row vanishing, and archives the original text where no client
-- can read it. Same shape as the chat_messages itinerary tombstone: record who
-- and when so "removed" can be told apart from "never existed".

-- The archive. Written only by delete_comment() below; RLS is enabled with
-- deliberately zero policies, which denies every client read and write —
-- the body is reachable only via the dashboard or a service-role key.
--
-- comment_id / experience_id / media_id are plain uuids with no foreign key,
-- for the reason already documented for chat_messages.itinerary_item_id: the
-- archive has to outlive the rows it points at, including a deleted photo or
-- a deleted experience.
create table public.deleted_comments (
  id uuid primary key default gen_random_uuid(),
  comment_id uuid not null,
  experience_id uuid,
  media_id uuid,
  author_id uuid not null references public.profiles (id),
  body text not null,
  comment_created_at timestamptz not null,
  deleted_by uuid not null references public.profiles (id),
  deleted_at timestamptz not null default now()
);

alter table public.deleted_comments enable row level security;

-- Tombstone columns on the comment itself. deleted_by is stored separately
-- from author_id even though they are always equal today, so a later
-- moderation path (an owner removing someone else's comment) needs no schema
-- change.
alter table public.comments
  add column deleted_at timestamptz,
  add column deleted_by uuid references public.profiles (id);

-- body is cleared on delete, so it can no longer be NOT NULL — but a *live*
-- comment must still have one.
alter table public.comments alter column body drop not null;

alter table public.comments
  add constraint comments_body_present_unless_deleted
  check (deleted_at is not null or body is not null);

-- The hard-delete policy from the previous change is dropped: leaving it would
-- let a client call .delete() and bypass the tombstone entirely.
drop policy "author can delete their comment" on public.comments;

-- An author may still edit, but only a comment that is not deleted. Without
-- the deleted_at guard an author could edit a tombstoned comment's body back
-- to life, since body is a granted column.
drop policy "author can edit their comment" on public.comments;

create policy "author can edit their comment" on public.comments
  for update to authenticated
  using (author_id = auth.uid() and deleted_at is null)
  with check (author_id = auth.uid() and deleted_at is null);

-- A soft delete is an UPDATE, so without the deleted_at guard here the delete
-- would stamp edited_at and the tombstone would read as an edit.
create or replace function public.set_comment_edited_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.deleted_at is null and new.body is distinct from old.body then
    new.edited_at := now();
  end if;
  return new;
end;
$$;

-- Archive the text, then clear it and stamp the tombstone. security definer
-- because it writes deleted_comments, which no client role may touch, and
-- because "clear the body, stamp who and when, only your own comment, only
-- once" cannot be expressed as a row-wise policy.
create function public.delete_comment(p_comment_id uuid)
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  v_comment comments%rowtype;
begin
  select * into v_comment
  from comments
  where id = p_comment_id
    and author_id = auth.uid()
    and deleted_at is null
  for update;

  if not found then
    raise exception 'No comment of yours to delete';
  end if;

  insert into deleted_comments (
    comment_id, experience_id, media_id, author_id, body, comment_created_at, deleted_by
  )
  values (
    v_comment.id, v_comment.experience_id, v_comment.media_id, v_comment.author_id,
    v_comment.body, v_comment.created_at, auth.uid()
  );

  update comments
  set body = null,
      deleted_at = now(),
      deleted_by = auth.uid()
  where id = p_comment_id;
end;
$$;

revoke execute on function public.delete_comment(uuid) from public;
grant execute on function public.delete_comment(uuid) to authenticated;
