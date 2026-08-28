-- trippy MVP schema — ANNOTATED REFERENCE, NOT THE SOURCE OF TRUTH.
--
-- The deployed schema is defined by supabase/migrations/, applied with
-- `npm run db:push`. This file exists because migrations are a pile of deltas
-- and this is one readable document with the reasoning behind every table and
-- policy — the kind of comment a generated migration would never carry.
--
-- Keep it in sync by hand when a migration changes something. When the two
-- disagree, the migrations are what's real.

-- pgcrypto supplies gen_random_bytes(), used for invite tokens below. Declared
-- explicitly because it is not enabled by default on a new project: leaving it
-- implicit is what made this file fail the first time it was run against an
-- empty database. gen_random_uuid() is core Postgres and needs nothing.
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

-- ============================================================
-- profiles (mirrors auth.users, holds app-specific profile data)
-- ============================================================
create table profiles (
  -- NO foreign key to auth.users since 2026-08-10 (F-243), and that absence is
  -- the whole account-deletion mechanism. Deleting an account destroys the auth
  -- user and leaves THIS row behind as a scrubbed shell — "Deleted user", no
  -- avatar, no handles, no real name — so every expense, split, photo, message
  -- and comment keeps resolving against the same id.
  --
  -- The alternative was repointing ~26 references at a sentinel profile, which
  -- would itself have needed a fake auth.users row to satisfy the constraint
  -- being removed here. Scrubbing in place needs none of that, and the FKs that
  -- the 2026-08-03 deleted_comments migration called "blocked-by-rows-nobody-
  -- can-touch" simply never come into play.
  --
  -- What this costs: nothing guarantees a profile has an auth user any more.
  -- `handle_new_user` still creates one per signup, and a shell without a live
  -- account is now a legal, expected state rather than corruption.
  id uuid primary key,
  display_name text not null,
  -- Real names, and NOT display-facing — which is the exact revisit condition
  -- the ACCEPTED.md `profiles` entry names. They are excluded from the select
  -- grant below, the way F-186 excluded the payment handles, so other members
  -- see `display_name` and nothing else.
  --
  -- last_name has a length bound but no non-blank check, deliberately: rows
  -- predating this column were backfilled by splitting `display_name`, and a
  -- single-token name has no surname to give. Empty is the honest value;
  -- "required" is enforced by the signup and profile forms from here on.
  first_name text not null,
  last_name text not null,
  avatar_url text,
  venmo_handle text,
  cashapp_handle text,
  paypal_handle text,
  -- Zelle: an email address or US mobile number, not a username. See
  -- 20260820201704_add_zelle_handle.sql for why it carries no deep link.
  zelle_handle text,
  theme_preference text not null default 'system'
    constraint profiles_theme_preference_check
    check (theme_preference in ('light', 'dark', 'system', 'trippy')),
  created_at timestamptz not null default now(),
  -- Bounds on user-entered text. Generous — they exist to stop a single
  -- multi-megabyte value being downloaded by every other member, not to police
  -- normal use. Mirrored by maxlength on the matching inputs.
  constraint profiles_display_name_length check (char_length(display_name) <= 80),
  -- Not merely non-null: Validators.required passes '   ', the client trimmed
  -- it to '' and this table took it (F-138). handle_new_user is written so it
  -- can never produce a blank either — a check that fires inside that trigger
  -- aborts the auth.users insert and answers 500 on signup, which is F-161.
  constraint profiles_display_name_not_blank check (btrim(display_name) <> ''),
  constraint profiles_first_name_length check (char_length(first_name) <= 80),
  constraint profiles_first_name_not_blank check (btrim(first_name) <> ''),
  constraint profiles_last_name_length check (char_length(last_name) <= 80),
  constraint profiles_venmo_handle_length check (venmo_handle is null or char_length(venmo_handle) <= 64),
  constraint profiles_cashapp_handle_length check (cashapp_handle is null or char_length(cashapp_handle) <= 64),
  constraint profiles_paypal_handle_length check (paypal_handle is null or char_length(paypal_handle) <= 64),
  constraint profiles_zelle_handle_length check (zelle_handle is null or char_length(zelle_handle) <= 64)
);

-- ============================================================
-- experiences
-- ============================================================
create table experiences (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text,
  -- Dead since 2026-08-10 (F-086): written by nothing and rendered by nothing —
  -- though ExperienceService's select list still FETCHES it, so dropping it means
  -- editing that select and regenerating types, not nothing. The
  -- client used to fall back to picsum.photos whenever it was null, which it
  -- always was — so every trip showed a stranger's stock photograph. Kept
  -- rather than dropped because dropping a column is its own decision and this
  -- one costs nothing; cover_media_id below is the real thing.
  cover_photo_url text,
  -- The trip's cover: one of its OWN photos. ON DELETE SET NULL is the design
  -- rather than housekeeping — delete the photo and the cover un-sets itself,
  -- where a dangling reference would render as a broken image nobody could
  -- clear. Set only through set_experience_cover(), which checks two things.
  --
  -- The FK itself is added by ALTER further down rather than inline, because
  -- media references experiences and the two cannot both be declared first.
  cover_media_id uuid,
  location text,
  -- Geocoded from `location` lazily (see set_experience_coordinates below)
  -- and cached here rather than re-geocoded on every page load.
  latitude double precision,
  longitude double precision,
  start_date date,
  end_date date,
  created_by uuid not null references profiles (id),
  created_at timestamptz not null default now(),
  constraint experiences_name_length check (char_length(name) <= 120),
  constraint experiences_location_length check (location is null or char_length(location) <= 200),
  constraint experiences_description_length check (description is null or char_length(description) <= 2000)
);

create table experience_members (
  id uuid primary key default gen_random_uuid(),
  experience_id uuid not null references experiences (id) on delete cascade,
  user_id uuid not null references profiles (id),
  role text not null default 'member' check (role in ('owner', 'admin', 'member')),
  joined_at timestamptz not null default now(),
  unique (experience_id, user_id)
);

-- "a name, not an address" (F-235), in one place so the signup trigger and the
-- backfill that cleaned the existing rows cannot drift apart.
--
-- `profiles` is readable by every authenticated user and display_name used to
-- fall back to the raw email, so the directory handed any signed-in account a
-- set of real addresses — 5 of 12 dev rows, measured. The fix is the data
-- rather than the policy: see the `profiles` policy comment below for why
-- row-scoping is the wrong lever, and F-186 for the column grant that already
-- took the payment handles out.
--
-- The pattern is `presentableName()`'s from src/app/dashboard/experience.ts,
-- character for character — only a value that is a whole address and nothing
-- else is reduced, so "@ada" and "Ada @ Work" survive as the names they are.
-- Postgres ARE expands \s inside a bracket expression, so [^\s@] means what it
-- means in JavaScript.
--
-- left(..., 80) lives here rather than at the call sites: display_name is
-- capped at 80, an address may be 254 characters, and a direct API signup can
-- send any metadata it likes (F-161).
create function public.display_name_from(candidate text)
returns text
language sql
immutable
set search_path = public
as $$
  select left(
    case
      when btrim(candidate) ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$'
        then split_part(btrim(candidate), '@', 1)
      else btrim(candidate)
    end,
    80
  );
$$;

-- auto-create a profiles row for every new auth user, and auto-add the
-- creator of an experience as its owner in experience_members.
create function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  resolved_display_name text;
  resolved_first_name text;
  resolved_last_name text;
begin
  -- Both candidates go through display_name_from, not just the email: a direct
  -- API signup can put an address in raw_user_meta_data.display_name, and that
  -- used to be stored verbatim (F-235).
  --
  -- nullif(..., '') on each candidate so a whitespace-only metadata value falls
  -- through rather than satisfying coalesce and landing a blank name (F-138).
  -- The literal at the end is unreachable in practice — auth.users.email is
  -- populated for every email signup — and exists so this can never be the
  -- thing that fails a signup.
  resolved_display_name := coalesce(
    nullif(public.display_name_from(new.raw_user_meta_data ->> 'display_name'), ''),
    nullif(public.display_name_from(new.email), ''),
    'trippy user'
  );

  -- Signup sends these; a direct API signup may not, so they fall back to
  -- splitting the display name — the same rule the backfill used, so a row
  -- created either way looks the same.
  resolved_first_name := nullif(btrim(new.raw_user_meta_data ->> 'first_name'), '');
  resolved_last_name := btrim(coalesce(new.raw_user_meta_data ->> 'last_name', ''));

  if resolved_first_name is null then
    resolved_first_name := split_part(resolved_display_name, ' ', 1);
    resolved_last_name := case
      when position(' ' in resolved_display_name) = 0 then ''
      else btrim(substring(resolved_display_name from position(' ' in resolved_display_name) + 1))
    end;
  end if;

  insert into public.profiles (id, display_name, first_name, last_name, avatar_url)
  values (
    new.id,
    resolved_display_name,
    left(resolved_first_name, 80),
    left(resolved_last_name, 80),
    new.raw_user_meta_data ->> 'avatar_url'
  );
  return new;
end;
$$;

revoke execute on function public.handle_new_user() from public, anon, authenticated;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

create function public.handle_new_experience()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  insert into public.experience_members (experience_id, user_id, role)
  values (new.id, new.created_by, 'owner');
  return new;
end;
$$;

revoke execute on function public.handle_new_experience() from public, anon, authenticated;

create trigger on_experience_created
  after insert on public.experiences
  for each row execute procedure public.handle_new_experience();

-- expires_at is NOT NULL with a default so an invite link can't be immortal:
-- one that never expires is permanently valid for anyone who ever sees it (a
-- forwarded message, a screenshot, a former member), with no way to take it
-- back.
--
-- The default alone does NOT enforce the 7-day bound — it only covers a client
-- that omits the column, and an earlier version of this comment wrongly claimed
-- otherwise. The bound is enforced by the WITH CHECK on "members can create
-- bounded invites" further down. The default and that check are a pair; changing
-- one without the other either breaks inserts or reopens the hole.
create table experience_invites (
  id uuid primary key default gen_random_uuid(),
  experience_id uuid not null references experiences (id) on delete cascade,
  token text not null unique default encode(extensions.gen_random_bytes(16), 'hex'),
  created_by uuid not null references profiles (id),
  expires_at timestamptz not null default (now() + interval '7 days'),
  created_at timestamptz not null default now()
);

-- ============================================================
-- media (photos/videos) + comments + reactions
-- ============================================================
create table media (
  id uuid primary key default gen_random_uuid(),
  experience_id uuid not null references experiences (id) on delete cascade,
  uploaded_by uuid not null references profiles (id),
  storage_path text not null,
  -- The ~400px variant the timeline grid serves, written alongside the full
  -- image at upload. Nullable because rows predating thumbnails have none; the
  -- client falls back to storage_path, so those photos keep working and simply
  -- keep paying full price in the grid. No backfill was run (F-164).
  thumb_path text,
  media_type text not null check (media_type in ('photo', 'video')),
  caption text,
  -- When the photo was TAKEN, read from its own EXIF before the upload
  -- re-encodes it away (image-metadata.ts). Null is ordinary and permanent for
  -- video, screenshots, HEIC and every row predating capture. Unwritten until
  -- 2026-08-26, which is why "chronological" meant upload order for as long as
  -- it did (F-056).
  taken_at timestamptz,
  -- Oriented pixel size. Free at capture: downscaleImage already decodes and
  -- returns them. Lets the VIEWER reserve its box rather than reflow; the grid
  -- is aspect-square and needs neither.
  width integer,
  height integer,
  -- What "chronological" means, as a real column rather than an expression.
  -- The timeline pages with a keyset cursor and PostgREST cannot filter on an
  -- expression, so ordering by coalesce(...) directly would order correctly and
  -- skip or repeat rows at every page boundary. Generated and stored, so it
  -- cannot drift from its inputs and needed no backfill.
  -- NOT NULL because it provably cannot be: created_at is NOT NULL, so the
  -- coalesce has no null case. Postgres does not infer that for a generated
  -- column, and without saying it every consumer carried a dead null branch.
  sort_at timestamptz generated always as (coalesce(taken_at, created_at)) stored not null,
  created_at timestamptz not null default now(),
  constraint media_caption_length check (caption is null or char_length(caption) <= 500),
  constraint media_width_positive check (width is null or width > 0),
  constraint media_height_positive check (height is null or height > 0)
);

-- Deleting a comment is a soft delete (see delete_comment() below): the row
-- survives as a tombstone the thread renders as "Comment deleted", its body is
-- cleared, and the original text moves to deleted_comments.
create table comments (
  id uuid primary key default gen_random_uuid(),
  experience_id uuid not null references experiences (id) on delete cascade,
  media_id uuid references media (id) on delete cascade,
  author_id uuid not null references profiles (id),
  -- Nullable only because a tombstone has no body; a live comment must have
  -- one, which comments_body_present_unless_deleted enforces.
  body text,
  -- Stamped by the comments_set_edited_at trigger (below, with the comments
  -- policies) whenever body changes; never written by the client, which holds
  -- an update grant on body only.
  edited_at timestamptz,
  -- deleted_by is kept separate from author_id even though they are always
  -- equal today, so a later moderation path (an owner removing someone else's
  -- comment) needs no schema change.
  deleted_at timestamptz,
  deleted_by uuid references profiles (id),
  created_at timestamptz not null default now(),
  constraint comments_body_length check (char_length(body) <= 1000),
  constraint comments_body_present_unless_deleted check (deleted_at is not null or body is not null)
);

-- Archive of deleted comment text. Written only by delete_comment(); RLS is
-- enabled with deliberately zero policies, which denies every client read and
-- write, so the body is reachable only via the dashboard or a service-role
-- key. Retaining it is a deliberate tradeoff — see audit/ACCEPTED.md.
--
-- comment_id / experience_id / media_id are plain uuids with no foreign key,
-- for the same reason as chat_messages.itinerary_item_id below: the archive
-- has to outlive the rows it points at, including a deleted photo or a
-- deleted experience.
-- The profile FKs cascade (named, so db:check-sync tracks them) — but since
-- F-243 (2026-08-10) deleting an account SCRUBS its profile row rather than
-- removing it, and only the auth.users row goes, so the cascade never fires:
-- archived text OUTLIVES the account. That is accepted knowingly (ACCEPTED.md)
-- and is what the privacy policy now says. The cascade stays declared because a
-- profile row genuinely deleted by hand should still take its archive with it. A time-based TTL was considered and
-- deliberately not adopted; revisit if a privacy policy ever sets one. Without
-- the cascade these rows, removable by no client role, would have made account
-- deletion permanently unhonourable (F-060).
create table deleted_comments (
  id uuid primary key default gen_random_uuid(),
  comment_id uuid not null,
  experience_id uuid,
  media_id uuid,
  author_id uuid not null,
  body text not null,
  comment_created_at timestamptz not null,
  deleted_by uuid not null,
  deleted_at timestamptz not null default now(),
  constraint deleted_comments_author_id_fkey
    foreign key (author_id) references profiles (id) on delete cascade,
  constraint deleted_comments_deleted_by_fkey
    foreign key (deleted_by) references profiles (id) on delete cascade
);

create table reactions (
  id uuid primary key default gen_random_uuid(),
  media_id uuid not null references media (id) on delete cascade,
  user_id uuid not null references profiles (id),
  -- A fixed set, not free text: it bounds the column absolutely and makes the
  -- picker six buttons rather than an emoji keyboard. The column had no limit
  -- at all until 2026-08-05 (F-141) — the text-limits migration skipped it
  -- because nothing wrote to the table. The client's copy is in
  -- src/app/core/db-enums.ts, per the convention for `check (x in (...))`.
  -- '❤️' carries U+FE0F; '❤' without it is a different string to Postgres.
  emoji text not null,
  created_at timestamptz not null default now(),
  -- One of each emoji per person per photo, so toggling is delete-or-insert.
  unique (media_id, user_id, emoji),
  constraint reactions_emoji_allowed check (emoji in ('👍', '❤️', '😂', '😮', '😢', '🎉'))
);

-- ============================================================
-- expenses + splits
-- ============================================================
create table expenses (
  id uuid primary key default gen_random_uuid(),
  experience_id uuid not null references experiences (id) on delete cascade,
  paid_by uuid not null references profiles (id),
  description text not null,
  amount numeric(10, 2) not null check (amount > 0),
  category text,
  expense_date date not null default current_date,
  receipt_url text,
  split_method text not null default 'even' check (split_method in ('even', 'amount', 'percentage')),
  created_at timestamptz not null default now(),
  constraint expenses_description_length check (char_length(description) <= 200)
);

create table expense_splits (
  id uuid primary key default gen_random_uuid(),
  expense_id uuid not null references expenses (id) on delete cascade,
  user_id uuid not null references profiles (id),
  share_amount numeric(10, 2) not null check (share_amount >= 0),
  is_paid boolean not null default false,
  paid_at timestamptz,
  unique (expense_id, user_id)
);

-- ============================================================
-- chat (one running thread per experience)
-- ============================================================
create table chat_messages (
  id uuid primary key default gen_random_uuid(),
  experience_id uuid not null references experiences (id) on delete cascade,
  -- null author_id means a system message (e.g. "new event added"), not
  -- attached to any user; see notify_chat_of_new_itinerary_item() below.
  author_id uuid references profiles (id),
  -- Nullable only because a tombstone has no body (F-146); a live message must
  -- have one, which chat_messages_body_present_unless_deleted enforces. That
  -- makes `body is null` exactly equivalent to "deleted", so the thread renders
  -- the tombstone off one column instead of two that could disagree.
  body text,
  -- deleted_by is kept separate from author_id because they are NOT always
  -- equal here: the experience creator may delete a member's message, which is
  -- what makes F-271's report flow have a remedy.
  deleted_at timestamptz,
  deleted_by uuid references profiles (id),
  created_at timestamptz not null default now(),
  constraint chat_messages_body_length check (char_length(body) <= 2000),
  constraint chat_messages_body_present_unless_deleted check (deleted_at is not null or body is not null)
);

-- ============================================================
-- ideas (suggestion board with voting; a promoted idea becomes an
-- itinerary_items row via source_idea_id below)
-- ============================================================
create table ideas (
  id uuid primary key default gen_random_uuid(),
  experience_id uuid not null references experiences (id) on delete cascade,
  suggested_by uuid not null references profiles (id),
  body text not null,
  created_at timestamptz not null default now(),
  constraint ideas_body_length check (char_length(body) <= 500)
);

create table idea_votes (
  id uuid primary key default gen_random_uuid(),
  idea_id uuid not null references ideas (id) on delete cascade,
  user_id uuid not null references profiles (id),
  created_at timestamptz not null default now(),
  unique (idea_id, user_id)
);

-- ============================================================
-- itinerary (per-day calendar; items can be marked private to their
-- creator, and attendance is opt-in per member rather than implied
-- by experience membership)
-- ============================================================
create table itinerary_items (
  id uuid primary key default gen_random_uuid(),
  experience_id uuid not null references experiences (id) on delete cascade,
  created_by uuid not null references profiles (id),
  source_idea_id uuid references ideas (id) on delete set null,
  title text not null,
  item_date date not null,
  start_time time not null,
  end_time time not null,
  is_private boolean not null default false,
  created_at timestamptz not null default now(),
  check (end_time > start_time),
  constraint itinerary_items_title_length check (char_length(title) <= 120)
);

-- status/invited_by support inviting a member (creator-issued, 'pending'
-- until the invitee accepts) as well as self-joining a public item
-- directly as 'accepted' — see the RLS policies below. Declining an
-- invite (or leaving an accepted item) is modeled as deleting the row,
-- matching the friendships table's precedent, so a fresh invite can
-- always be sent again with no stale-row conflict.
create table itinerary_item_attendees (
  id uuid primary key default gen_random_uuid(),
  itinerary_item_id uuid not null references itinerary_items (id) on delete cascade,
  user_id uuid not null references profiles (id),
  status text not null default 'accepted' check (status in ('pending', 'accepted')),
  -- Deliberately no default. Every insert supplies it: three client sites and
  -- handle_new_itinerary_item() below. Production carried an undeclared
  -- `default auth.uid()` here until 2026-08-04 — unreachable, but drift
  -- (F-177); the drop_invited_by_default migration removed it.
  invited_by uuid not null references profiles (id),
  joined_at timestamptz not null default now(),
  unique (itinerary_item_id, user_id)
);

-- Auto-accepts the creator as an attendee of their own itinerary item,
-- mirroring handle_new_experience()'s auto-add-owner-to-members pattern —
-- the client never needs a second insert call after creating an item.
create function public.handle_new_itinerary_item()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  insert into public.itinerary_item_attendees (itinerary_item_id, user_id, status, invited_by)
  values (new.id, new.created_by, 'accepted', new.created_by);
  return new;
end;
$$;

revoke execute on function public.handle_new_itinerary_item() from public, anon, authenticated;

create trigger on_itinerary_item_created
  after insert on public.itinerary_items
  for each row execute procedure public.handle_new_itinerary_item();

-- itinerary_item_id lets a system chat message (below) link back to the
-- item it summarizes so the client can open it on click. It's a plain
-- uuid with no foreign key: once the item is deleted the id deliberately
-- keeps pointing at a now-missing row (a tombstone) so the client can
-- still tell "this used to link somewhere" apart from "never linked to
-- anything" — see itinerary_item_deleted_by/at and the trigger below,
-- which populate those columns instead of nulling this one out.
alter table chat_messages
  add column itinerary_item_id uuid,
  add column itinerary_item_deleted_by uuid references profiles (id),
  add column itinerary_item_deleted_at timestamptz;


-- Posts a centered, author-less system message to the experience chat
-- summarizing a newly created itinerary item. Skipped for private items,
-- since those aren't visible to the rest of the experience. security
-- definer because the message is posted with author_id = null, which
-- the normal "post as yourself" chat RLS policy would never allow.
create function public.notify_chat_of_new_itinerary_item()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  if not new.is_private then
    insert into public.chat_messages (experience_id, author_id, body, itinerary_item_id)
    values (
      new.experience_id,
      null,
      new.title || ' added to the itinerary for ' ||
        to_char(new.item_date, 'FMDy, FMMon FMDD') || ', ' ||
        to_char(new.start_time, 'FMHH12:MI AM') || ' – ' ||
        to_char(new.end_time, 'FMHH12:MI AM'),
      new.id
    );
  end if;
  return new;
end;
$$;

revoke execute on function public.notify_chat_of_new_itinerary_item() from public, anon, authenticated;

create trigger on_itinerary_item_created_chat_message
  after insert on public.itinerary_items
  for each row execute procedure public.notify_chat_of_new_itinerary_item();

-- Keeps that system message truthful when the item is edited (F-145), by
-- rewriting it in place rather than posting a second one. Posting again is
-- what delete-and-recreate effectively did, and is the collateral F-145 was
-- filed about. The wording is deliberately identical to the insert-time
-- message above: it stays accurate, since the event *is* now at the new time,
-- and a second format would make an edited event read as a different kind of
-- thing in the transcript.
create function public.sync_chat_with_itinerary_item()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  update public.chat_messages
  set body = new.title || ' added to the itinerary for ' ||
    to_char(new.item_date, 'FMDy, FMMon FMDD') || ', ' ||
    to_char(new.start_time, 'FMHH12:MI AM') || ' – ' ||
    to_char(new.end_time, 'FMHH12:MI AM')
  where itinerary_item_id = new.id
    -- Only the author-less system announcement; a member's own message that
    -- links to the item is theirs, not ours to rewrite. And never a tombstoned
    -- one, which records that the item was deleted.
    and author_id is null
    and itinerary_item_deleted_at is null;
  return new;
end;
$$;

revoke execute on function public.sync_chat_with_itinerary_item() from public, anon, authenticated;

create trigger on_itinerary_item_updated_chat_message
  after update on public.itinerary_items
  for each row
  when (
    not new.is_private
    and (
      old.title is distinct from new.title
      or old.item_date is distinct from new.item_date
      or old.start_time is distinct from new.start_time
      or old.end_time is distinct from new.end_time
    )
  )
  execute procedure public.sync_chat_with_itinerary_item();

-- Tombstones any chat message(s) referencing an item right before it's
-- deleted (before insert, so old.id can still be matched), recording who
-- deleted it and when. Lets the client tell a clicked-but-since-deleted
-- event apart from one that still exists, and show who/when it was
-- removed, without needing the (now-gone) itinerary_items row.
create function public.mark_itinerary_item_deleted_in_chat()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  update public.chat_messages
  set itinerary_item_deleted_by = auth.uid(),
      itinerary_item_deleted_at = now()
  where itinerary_item_id = old.id;
  return old;
end;
$$;

revoke execute on function public.mark_itinerary_item_deleted_in_chat() from public, anon, authenticated;

create trigger on_itinerary_item_deleted_chat_message
  before delete on public.itinerary_items
  for each row execute procedure public.mark_itinerary_item_deleted_in_chat();

-- Tells the item's other attendees it is gone (F-143). Until 2026-08-05 the
-- client told the deleter "AB, CD were notified" and nothing was written
-- anywhere — the claim was simply false, and the notifications table's own
-- comment uses this exact scenario as its example.
--
-- BEFORE DELETE because the attendee rows cascade with the item: an AFTER
-- trigger would have nobody left to notify.
create function public.notify_attendees_of_itinerary_item_deletion()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  v_experience_name text;
begin
  if old.is_private then
    return old;
  end if;

  -- The cascade guard. Deleting an experience cascades to its items, which
  -- would fire this once per item on top of the single "experience deleted"
  -- notification — twenty-one messages for one action on a twenty-event trip.
  -- During that cascade the parent is already gone from this transaction's
  -- view, which is what separates "this item was removed" from "all of this
  -- is being removed".
  select name into v_experience_name from experiences where id = old.experience_id;
  if not found then
    return old;
  end if;

  -- Self-contained text: experience_id is ON DELETE SET NULL, so a body that
  -- leaned on the join would go meaningless when the experience went away.
  insert into public.notifications (experience_id, recipient_id, actor_id, body)
  select
    old.experience_id,
    a.user_id,
    auth.uid(),
    '"' || old.title || '" on ' || to_char(old.item_date, 'FMDy, FMMon FMDD') ||
      ' was removed from ' || v_experience_name || '.'
  from public.itinerary_item_attendees a
  where a.itinerary_item_id = old.id
    -- Pending invitees included deliberately: their invitation is
    -- disappearing too, and one that silently evaporates is the same defect
    -- in a smaller form.
    and a.user_id <> auth.uid();

  return old;
end;
$$;

revoke execute on function public.notify_attendees_of_itinerary_item_deletion() from public, anon, authenticated;

create trigger on_itinerary_item_deleted_notify_attendees
  before delete on public.itinerary_items
  for each row execute procedure public.notify_attendees_of_itinerary_item_deletion();

-- ============================================================
-- notifications (e.g. "an itinerary item you joined was removed").
-- Rows are written by a trusted server-side path (edge function or
-- security-definer trigger on itinerary_items delete), not directly
-- by clients — see the RLS section below.
--
-- experience_id is nullable with ON DELETE SET NULL (not CASCADE):
-- a deleted experience's notifications (e.g. "this experience was
-- deleted") need to survive the delete instead of vanishing with it.
-- The notification body is self-contained text so it stays meaningful
-- once experience_id is nulled out.
-- ============================================================
create table notifications (
  id uuid primary key default gen_random_uuid(),
  experience_id uuid references experiences (id) on delete set null,
  recipient_id uuid not null references profiles (id),
  -- WHO caused it (WP-A2). Without this the AS-10 pre-commitment — a blocked
  -- author's activity never pushes to their blocker — was impossible: rows
  -- carried only recipient and body. Nullable, and the report writer
  -- deliberately never sets it: reports are anonymous by design, and an actor
  -- on that row would deanonymize the reporter. No cascade clause: profiles
  -- are never deleted (F-243 anonymises), so the reference cannot dangle.
  actor_id uuid references profiles (id),
  body text not null,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

-- notify every other member before the experience (and its
-- experience_members rows) are gone; BEFORE DELETE so the member list
-- is still readable and the FK on the notification we're inserting can
-- still resolve to the (about to be deleted) experience row.
create function public.notify_members_of_experience_deletion()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  insert into public.notifications (experience_id, recipient_id, actor_id, body)
  select old.id, user_id, auth.uid(), 'The experience "' || old.name || '" was deleted and is no longer available.'
  from public.experience_members
  where experience_id = old.id
    and user_id <> auth.uid();
  return old;
end;
$$;

revoke execute on function public.notify_members_of_experience_deletion() from public, anon, authenticated;

create trigger on_experience_deleted
  before delete on public.experiences
  for each row execute procedure public.notify_members_of_experience_deletion();

-- ============================================================
-- push delivery (WP-A2 phase 1): device_push_tokens, the invite
-- writer, push_send_runs, and the webhook trigger.
-- ============================================================
--
-- The sender is supabase/functions/push-sender; delivery routes through the
-- browser vendors' push services with the payload end-to-end encrypted
-- (aes128gcm), which is what the privacy policy's push disclosure describes.

-- Where a browser's push subscription lives. Written ONLY through
-- register_push_token below: a token endpoint is per-browser-profile, so when
-- a second account signs in on the same browser the registration must STEAL
-- the row from the previous account — an owner-only insert policy cannot
-- cross that user boundary, and leaving the old row standing would push one
-- user's notifications to a device now used by someone else.
create table device_push_tokens (
  user_id uuid not null references profiles (id) on delete cascade,
  platform text not null,
  -- Web: the push service endpoint URL. iOS (phase 2): the APNs device token.
  token text not null,
  -- Web: {p256dh, auth} from PushSubscription.getKey(). Null for APNs.
  keys jsonb,
  created_at timestamptz not null default now(),
  primary key (token),
  constraint device_push_tokens_platform_known check (platform in ('web', 'ios', 'android')),
  constraint device_push_tokens_token_length check (char_length(token) <= 2048),
  constraint device_push_tokens_keys_shape check (keys is null or (keys ? 'p256dh' and keys ? 'auth'))
);

alter table device_push_tokens enable row level security;

create policy "owners can view their own push tokens" on device_push_tokens for select to authenticated
  using (user_id = auth.uid());

create policy "owners can delete their own push tokens" on device_push_tokens for delete to authenticated
  using (user_id = auth.uid());

-- No insert/update policy AND the verbs revoked (F-276's double spelling) —
-- a restore re-grants ALL, and only a declared revoke comes back (F-215).
revoke insert, update on table device_push_tokens from anon, authenticated;

-- The sender fans out per recipient.
create index device_push_tokens_user_idx on device_push_tokens (user_id);

-- The steal-on-conflict register. SECURITY DEFINER because the token being
-- claimed may currently belong to a DIFFERENT user (same browser, new
-- account), and no owner-scoped policy can authorize touching that row.
create function public.register_push_token(p_platform text, p_token text, p_keys jsonb)
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_authority text;
  v_host text;
begin
  if v_user is null then
    raise exception 'Not authenticated';
  end if;

  -- SSRF DEFENCE (F-295). push-sender is service-role and issues an outbound
  -- POST to whatever endpoint sits in this row, so an unvalidated URL turns
  -- any member into a blind SSRF driver — confirmed on dev before this
  -- landed. The gap was a missing VALUE check on p_token, NOT a missing grant
  -- or definer guard, which is exactly why it read as safe: search_path, the
  -- revoke/grant pair, the auth.uid() check were all present. Any future edit
  -- here must keep this validation.
  --
  -- The token must be an https web-push VENDOR endpoint. Take the authority up
  -- to the first '/', and refuse userinfo or an explicit port outright: both
  -- are host-spoofing vectors (https://fcm.googleapis.com@evil/ and
  -- https://fcm.googleapis.com:@evil/ both resolve to host `evil`). With those
  -- gone the authority IS the host, matched against the four vendor hosts every
  -- push-capable browser uses. Anything else — another host, a private or
  -- loopback literal, a non-https scheme — cannot be stored, which also closes
  -- the loopback/link-local internal-SSRF case by construction.
  v_authority := substring(p_token from '^https://([^/]+)');
  if v_authority is null or v_authority ~ '[@:]' then
    raise exception 'Unsupported push endpoint' using errcode = '22023';
  end if;
  v_host := lower(v_authority);
  if not (
    v_host = 'fcm.googleapis.com'
    or v_host like '%.push.services.mozilla.com'
    or v_host like '%.push.apple.com'
    or v_host like '%.notify.windows.com'
  ) then
    raise exception 'Unsupported push endpoint' using errcode = '22023';
  end if;

  -- One statement, so the move is atomic: the previous holder's row is
  -- replaced, never left beside the new one. The cross-user move is gated on
  -- the subscription key (F-297) — see the WHERE clause below.
  insert into device_push_tokens (user_id, platform, token, keys)
  values (v_user, p_platform, p_token, p_keys)
  on conflict (token) do update
    set user_id = excluded.user_id,
        platform = excluded.platform,
        keys = excluded.keys,
        created_at = now()
    -- PROOF-OF-POSSESSION, weak form (F-297). The move above is deliberate and
    -- load-bearing: one browser profile has ONE push subscription, so when a
    -- second account signs in on it the row must MOVE to the new account, and
    -- that legitimate mover presents the SAME endpoint AND the same subscription
    -- keys (endpoint and keys are generated together and change together).
    --
    -- An attacker who learned only the victim's endpoint URL out of band — the
    -- finding's entire precondition — cannot present its p256dh, so gate the
    -- cross-user move on it. Same user always updates their own row (a browser
    -- re-subscribe rotates both, and this is the reconcile path). A different
    -- user with a matching key is the legitimate same-browser move. A different
    -- user with a different key is the steal F-297 is about, and the update
    -- simply does not fire — no row changes, no error, no oracle for whether
    -- the endpoint even exists.
    --
    -- NOT the full challenge-response the auditor deferred as disproportionate;
    -- it binds the move to the SUBSCRIPTION KEYS rather than the endpoint alone,
    -- exactly the bar the stated threat clears. If the whole subscription object
    -- leaks, keys included, this does not help — a strictly higher bar than an
    -- endpoint URL in a log.
    where device_push_tokens.user_id = excluded.user_id
       or device_push_tokens.keys->>'p256dh' = excluded.keys->>'p256dh';
end;
$$;

revoke execute on function public.register_push_token(text, text, jsonb) from public, anon;
grant execute on function public.register_push_token(text, text, jsonb) to authenticated;

-- "You were invited to a trip" — the single highest-value notification, and
-- the one the D-A4 push pitch leans on.
create function public.notify_invitee_of_experience_invite()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  v_experience_name text;
  v_inviter_name text;
begin
  -- Belt to the friends-only policy's braces: never notify yourself.
  if new.invitee_id = new.invited_by then
    return new;
  end if;

  select name into v_experience_name from experiences where id = new.experience_id;
  select display_name into v_inviter_name from profiles where id = new.invited_by;

  insert into public.notifications (experience_id, recipient_id, actor_id, body)
  values (
    new.experience_id,
    new.invitee_id,
    new.invited_by,
    coalesce(v_inviter_name, 'Someone') || ' invited you to "' || coalesce(v_experience_name, 'a trip') || '".'
  );
  return new;
end;
$$;

revoke execute on function public.notify_invitee_of_experience_invite() from public, anon, authenticated;

create trigger on_experience_member_invite_notify
  after insert on public.experience_member_invites
  for each row execute procedure public.notify_invitee_of_experience_invite();

-- What the sender did — the storage_sweep_runs pattern exactly, for the same
-- reason: a process that sends to third parties while nobody can audit it is
-- a process nobody should trust.
create table push_send_runs (
  id uuid primary key default gen_random_uuid(),
  ran_at timestamptz not null default now(),
  notification_id uuid,
  -- 'sent' | 'suppressed_block' | 'no_tokens' | 'error'
  outcome text not null,
  tokens_attempted int not null default 0,
  delivered int not null default 0,
  pruned int not null default 0,
  detail text,
  constraint push_send_runs_counts_sane
    check (tokens_attempted >= 0 and delivered >= 0 and pruned >= 0 and delivered <= tokens_attempted)
);

-- RLS on, zero policies, declared revoke (F-276/F-215).
alter table push_send_runs enable row level security;
revoke select, insert, update, delete on table public.push_send_runs from anon, authenticated;

create index push_send_runs_ran_at_idx on push_send_runs (ran_at desc);

-- notifications insert → push-sender, through pg_net, URL and key from vault
-- (per-project state created at function deploy — a hard-coded ref would have
-- production calling dev, the storage-sweep lesson).
create function public.push_notification_webhook()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  v_url text;
  v_key text;
begin
  -- FAIL OPEN, whole body. This fires inside shopping assignment, itinerary
  -- deletion, experience deletion, report submission and invite creation —
  -- an exception here fails THOSE, and push is never worth that. Missing or
  -- rotten vault config therefore means silently-no-push, which
  -- push_send_runs going quiet makes visible on review.
  begin
    select decrypted_secret into v_url from vault.decrypted_secrets where name = 'push_sender_url';
    select decrypted_secret into v_key from vault.decrypted_secrets where name = 'push_sender_key';
    if v_url is null or v_key is null then
      return new;
    end if;

    -- Rate-throttle the PUSH, not the in-app row (F-296). A member can loop
    -- assignment/invite writes at PostgREST speed, and each notification would
    -- otherwise fire one net.http_post + one OS push + one edge invocation —
    -- lock-screen spam plus a project-wide quota drain (the egress analog of
    -- F-173). If this same actor already caused a notification for this same
    -- recipient within the window, skip the outbound send. The row is already
    -- inserted and still shows in-app, so nothing is LOST — only coalesced.
    -- A null actor (system events, anonymous reports) is never throttled: it
    -- is not member-spammable. Inside the fail-open block, so a throttle-query
    -- error also fails toward no-push rather than breaking the parent write.
    if new.actor_id is not null and exists (
      select 1 from public.notifications
      where recipient_id = new.recipient_id
        and actor_id = new.actor_id
        and id <> new.id
        and created_at > now() - interval '10 seconds'
    ) then
      return new;
    end if;

    -- pg_net queues asynchronously, so this cannot slow the parent insert
    -- even when the function is down; the fail-open block above is for
    -- configuration errors, not latency.
    perform net.http_post(
      url := v_url,
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || v_key
      ),
      body := jsonb_build_object('notification_id', new.id)
    );
  exception when others then
    null;
  end;
  return new;
end;
$$;

revoke execute on function public.push_notification_webhook() from public, anon, authenticated;

create trigger on_notification_push
  after insert on public.notifications
  for each row execute procedure public.push_notification_webhook();

-- ============================================================
-- client_requirements (WP-A5 / AS-23): the version lever — a minimum
-- native client build per store platform, read at launch.
-- ============================================================
--
-- A bundled native client lives for weeks against a forward-only schema, so
-- F-181's stale-CHUNK problem becomes a stale-CLIENT one; this is the brake.
-- Web is unaffected (it always deploys with the database) — only native
-- builds read it. Ships before build 1 so the first breaking migration has a
-- runway: raise the floor, wait out the fleet, then land the change.
create table client_requirements (
  platform text primary key,
  min_build int not null default 0,
  updated_at timestamptz not null default now(),
  constraint client_requirements_platform_known check (platform in ('ios', 'android'))
);

insert into client_requirements (platform, min_build) values ('ios', 0), ('android', 0);

-- Readable signed-in OR NOT (the upgrade screen renders before sign-in, and a
-- version floor is public by nature); writes revoked from both roles (F-276)
-- since the value changes only by migration.
alter table client_requirements enable row level security;

create policy "anyone may read the client version floor" on client_requirements for select
  to anon, authenticated using (true);

revoke insert, update, delete on table public.client_requirements from anon, authenticated;

-- ============================================================
-- receipt_scans (AI receipt scanning): the rate-limit meter.
-- ============================================================
--
-- Every scan is a paid OpenAI vision call reachable by any signed-in user, so
-- unbounded it is a cost-DoS on the owner's bill (F-296/F-173). record_receipt_scan()
-- below is the meter: it prunes past the window, checks the per-user AND global
-- ceilings, and records the attempt atomically. No image or typed text stored —
-- only that a scan happened, and when. RLS on, zero policies, client verbs
-- revoked (F-276): only the service-role function touches it.
create table receipt_scans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles (id) on delete cascade,
  scanned_at timestamptz not null default now()
);

alter table receipt_scans enable row level security;
revoke select, insert, update, delete on table public.receipt_scans from anon, authenticated;

create index receipt_scans_user_time_idx on receipt_scans (user_id, scanned_at desc);

-- The atomic meter (F-301, F-302). The first version metered across three
-- separate PostgREST calls in the Edge Function (prune, count, insert) with
-- nothing between them: a concurrent burst all read the count before any
-- inserted, so the per-user ceiling never held under concurrency, and the
-- ceiling was per-user ONLY — no project-wide bound on the paid OpenAI bill.
-- This function is the meter now: one advisory-locked, security-definer round
-- trip that prunes, checks BOTH ceilings, and records the attempt atomically.
-- Returns 'ok' | 'user_limited' | 'global_limited'.
--
-- Service-role ONLY, and the grant is load-bearing: this is also the global-cap
-- gate, so a user calling it directly could burn the shared 300/24h ceiling to
-- zero for everyone (a grief-DoS that never touches OpenAI). The Edge Function
-- authenticates the user first and is the only legitimate caller.
create or replace function public.record_receipt_scan(p_user_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  -- tunable: per-user hourly ceiling (far above any real trip's rate; caps one
  -- abusive account at ~120 scans/day).
  max_per_user_hour constant int := 5;
  -- tunable: project-wide rolling-24h ceiling — the hard backstop on the OpenAI
  -- bill. 300/day ≈ $35/month worst case at ~$0.0039/scan, ~3× honest use.
  max_global_day constant int := 300;
  v_user_count int;
  v_global_count int;
begin
  -- Demo mode (2026-08-27): the meter runs as service role on the demo user's
  -- behalf, so the deny_demo_writes trigger cannot see it. Refused before the
  -- lock and before any row — a refused demo costs nothing.
  if public.is_demo_user(p_user_id) then
    return 'demo';
  end if;

  -- Serialize the meter; held to transaction end, so count-then-insert is atomic
  -- against every concurrent caller (F-301). Contention is nil.
  perform pg_advisory_xact_lock(hashtext('receipt_scan_meter'));

  -- Prune past the WIDEST window (global 24h), not just this caller's rows —
  -- bounds the table, kills one-time rows within a day (F-302), and makes the
  -- global count below simply "the live table".
  delete from public.receipt_scans where scanned_at < now() - interval '24 hours';

  select count(*) into v_user_count
    from public.receipt_scans
    where user_id = p_user_id and scanned_at >= now() - interval '1 hour';
  if v_user_count >= max_per_user_hour then
    return 'user_limited';
  end if;

  select count(*) into v_global_count from public.receipt_scans;
  if v_global_count >= max_global_day then
    return 'global_limited';
  end if;

  -- Record BEFORE the paid call: an attempt counts against both ceilings whether
  -- or not OpenAI succeeds, so a failing loop burns the ceiling, not the bill.
  insert into public.receipt_scans (user_id) values (p_user_id);
  return 'ok';
end;
$$;

revoke execute on function public.record_receipt_scan(uuid) from public, anon, authenticated;
grant execute on function public.record_receipt_scan(uuid) to service_role;

-- ============================================================
-- shopping lists (shared per-experience lists; items assignable
-- to members, checkable only by the right person)
-- ============================================================
--
-- The access rule that shaped this schema: any member may rename or reassign
-- an item, but only its ASSIGNEE may check it off (or its adder, while it is
-- unassigned). One RLS row policy cannot say that -- UPDATE policies cannot
-- distinguish columns -- so the split is done the way F-186/F-059 already do
-- it here: a column-level UPDATE grant for what members touch directly, and a
-- SECURITY DEFINER function owning the columns they may not (the F-002 lesson
-- applied in advance: pin columns by grant, never by hoping a policy pins
-- them).
create table shopping_lists (
  id uuid primary key default gen_random_uuid(),
  experience_id uuid not null references experiences (id) on delete cascade,
  created_by uuid not null references profiles (id),
  name text not null,
  -- A list only its creator can see, items included. NO admin exception (owner
  -- decision 2026-08-25, "private means private"): a privacy control that
  -- quietly does not apply to somebody tells the user something false.
  -- Enforcement is can_access_list(), not this column — hiding the row alone
  -- would leave the ITEMS readable by every member.
  is_private boolean not null default false,
  created_at timestamptz not null default now(),
  constraint shopping_lists_name_length check (char_length(name) <= 80),
  constraint shopping_lists_name_not_blank check (btrim(name) <> '')
);

-- checked_at is a timestamp rather than a boolean: "checked, when, by whom"
-- is the record worth keeping, and null is unchecked. checked_by is kept
-- even though today's rule means it usually equals assigned_to — the rule
-- may loosen later, and the record should not have been throwing the
-- information away.
create table shopping_items (
  id uuid primary key default gen_random_uuid(),
  list_id uuid not null references shopping_lists (id) on delete cascade,
  added_by uuid not null references profiles (id),
  assigned_to uuid references profiles (id),
  name text not null,
  -- Both optional: most items are just a name, and the feature must not tax
  -- the common add. numeric rather than the cents-integer pattern expenses
  -- use, because nothing here is ever summed into a balance — Postgres
  -- numeric is exact decimal, so "2.5 lb" round trips without the precision
  -- argument that shaped `cents` applying at all.
  quantity numeric(8,2),
  unit text,
  checked_at timestamptz,
  checked_by uuid references profiles (id),
  created_at timestamptz not null default now(),
  constraint shopping_items_name_length check (char_length(name) <= 120),
  constraint shopping_items_name_not_blank check (btrim(name) <> ''),
  constraint shopping_items_quantity_positive
    check (quantity is null or (quantity > 0 and quantity <= 9999)),
  -- The unit vocabulary lives here, in the only place that can enforce it.
  -- The client's db-enums.ts narrows what it will RENDER; that is
  -- presentation, and presentation is never enforcement.
  constraint shopping_items_unit_known
    check (
      unit is null
      or unit in (
        'lb', 'oz', 'kg', 'g',
        'gal', 'qt', 'l', 'ml',
        'pack', 'box', 'bag', 'can', 'bottle', 'bunch', 'dozen'
      )
    ),
  -- One-way dependency: a bare number is meaningful ("12 eggs"), a bare unit
  -- is not ("lb of chicken"). Not expressible as NOT NULL on either column,
  -- and the reason the client must clear both together.
  constraint shopping_items_unit_needs_quantity
    check (unit is null or quantity is not null)
);

alter table shopping_lists enable row level security;
alter table shopping_items enable row level security;

create index shopping_lists_experience_idx on shopping_lists (experience_id);
create index shopping_items_list_idx on shopping_items (list_id);
-- The Shop view's query: everything assigned to me.
create index shopping_items_assigned_idx on shopping_items (assigned_to);

-- Is this user a member of the experience this list belongs to?
--    `is_experience_member` answers only for auth.uid(); assignment needs the
--    same question about an arbitrary user — an item must not be assignable
--    to a stranger, because assignment triggers a notification and would
--    otherwise be a spam vector into any profile id.
create function public.can_access_list(target_list_id uuid, target_user_id uuid)
returns boolean
language sql
security definer set search_path = public
stable
as $
  select exists (
    select 1
    from shopping_lists sl
    join experience_members em on em.experience_id = sl.experience_id
    where sl.id = target_list_id
      and em.user_id = target_user_id
      and (sl.is_private is false or sl.created_by = target_user_id)
  );
$;
-- F-283: the pair both siblings carry. NOT covered by ACCEPTED.md's helper
-- entry, which accepts the omission only for is_experience_member and
-- is_experience_admin — those answer solely about auth.uid() and are inert to
-- anon, while this one takes an explicit target_user_id and so is a live
-- oracle: a list id plus a user id discloses that user's membership of the
-- list's experience — and, since private lists, whether they can see a given
-- one — bypassing the roster-read policy.
revoke execute on function public.can_access_list(uuid, uuid) from public, anon;
grant execute on function public.can_access_list(uuid, uuid) to authenticated;

-- Policies.
create policy "members can view shopping lists"
  on shopping_lists for select to authenticated
  using (
    is_experience_member(experience_id)
    and (is_private is false or created_by = auth.uid())
  );
create policy "members can create shopping lists"
  on shopping_lists for insert to authenticated
  with check (is_experience_member(experience_id) and created_by = auth.uid());
create policy "creator can rename their shopping list"
  on shopping_lists for update to authenticated
  using (created_by = auth.uid() and is_experience_member(experience_id))
  with check (created_by = auth.uid() and is_experience_member(experience_id));
-- F-324 (2026-08-24): the membership clause is what makes authorship stop
-- conferring writes when membership ends. Without it the write is refused only
-- by PostgREST's filterless-DELETE guard and by the sibling SELECT policy —
-- incidental layers, proven to let the write through under `set role`.
-- This one first among equals: the delete cascades to shopping_items, so a
-- list deleted by a departed member takes other members' items with it.
create policy "creator can delete their shopping list"
  on shopping_lists for delete to authenticated
  using (created_by = auth.uid() and is_experience_member(experience_id));

create policy "members can view shopping items"
  on shopping_items for select to authenticated
  using (can_access_list(list_id, auth.uid()));
create policy "members can add shopping items"
  on shopping_items for insert to authenticated
  with check (
    can_access_list(list_id, auth.uid())
    and added_by = auth.uid()
    -- The anti-spam check described above.
    and (assigned_to is null or can_access_list(list_id, assigned_to))
  );
-- "Members can update" reads broad; the UPDATE column grant below narrows it
-- to name and assigned_to. checked_at/checked_by move only through the RPC.
create policy "members can update shopping items"
  on shopping_items for update to authenticated
  using (can_access_list(list_id, auth.uid()))
  with check (
    can_access_list(list_id, auth.uid())
    and (assigned_to is null or can_access_list(list_id, assigned_to))
  );
-- List-scoped, so it takes the same helper its SELECT/INSERT/UPDATE siblings
-- use rather than reaching for experience_id it does not have (F-324).
create policy "adder can delete their shopping item"
  on shopping_items for delete to authenticated
  using (added_by = auth.uid() and can_access_list(list_id, auth.uid()));

-- The column pin. Direct UPDATE may touch name and assignment, nothing
--    else — list_id and added_by stay immutable to the client role, and the
--    checked pair belongs to the RPC.
revoke update on table public.shopping_items from anon, authenticated;
grant update (name, assigned_to) on table public.shopping_items to authenticated;
-- Added with the quantity columns. A column added after the blanket revoke
-- inherits it and gets NO grant of its own, so this line is what makes a
-- quantity editable at all — its absence reads as an RLS bug at the client.
grant update (quantity, unit) on table public.shopping_items to authenticated;

-- Checking off. The rule in one place: the assignee, or the adder while
--    the item is unassigned. Definer, because the caller's role has no UPDATE
--    grant on these columns at all.
create function public.set_shopping_item_checked(p_item_id uuid, p_checked boolean)
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  v_item shopping_items%rowtype;
begin
  select * into v_item from shopping_items where id = p_item_id;
  if not found then
    raise exception 'Item not found';
  end if;

  if not can_access_list(v_item.list_id, auth.uid()) then
    raise exception 'Not a member of this experience';
  end if;

  if v_item.assigned_to is distinct from auth.uid()
     and not (v_item.assigned_to is null and v_item.added_by = auth.uid()) then
    raise exception 'Only the person an item is assigned to can check it off';
  end if;

  update shopping_items
  set checked_at = case when p_checked then now() else null end,
      checked_by = case when p_checked then auth.uid() else null end
  where id = p_item_id;
end;
$$;

revoke execute on function public.set_shopping_item_checked(uuid, boolean) from public, anon;
grant execute on function public.set_shopping_item_checked(uuid, boolean) to authenticated;

-- Assignment notifies the assignee — the F-143 pattern, into the existing
--    notifications table. Only when the assignee is someone else, and only
--    when assigned_to actually changed: renaming an item must not re-notify.
--    Reassignment AWAY notifies nobody, deliberately — "you no longer have to
--    buy charcoal" is noise, and the Shop view already reflects it.
create function public.notify_shopping_assignment()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  v_experience_id uuid;
  v_experience_name text;
  v_actor_name text;
begin
  if new.assigned_to is null or new.assigned_to = auth.uid() then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.assigned_to is not distinct from old.assigned_to then
    return new;
  end if;

  select sl.experience_id, e.name into v_experience_id, v_experience_name
  from shopping_lists sl join experiences e on e.id = sl.experience_id
  where sl.id = new.list_id;

  select display_name into v_actor_name from profiles where id = auth.uid();

  -- Self-contained text, like the deletion triggers: experience_id on the
  -- notification is ON DELETE SET NULL, so the body cannot lean on the join.
  insert into public.notifications (experience_id, recipient_id, actor_id, body)
  values (
    v_experience_id,
    new.assigned_to,
    auth.uid(),
    coalesce(v_actor_name, 'Someone') || ' assigned you "' || new.name || '" in ' || v_experience_name || '.'
  );
  return new;
end;
$$;

revoke execute on function public.notify_shopping_assignment() from public, anon, authenticated;

create trigger on_shopping_item_assigned
  after insert or update on public.shopping_items
  for each row execute procedure public.notify_shopping_assignment();

-- ============================================================
-- friendships (persistent social graph, independent of any
-- experience — distinct from experience_invites / join_experience_by_token,
-- which only grant membership in one specific experience).
--
-- Canonical ordering: user_id_1 is always the smaller of the pair's two
-- uuids. This is enforced by the check constraint below and maintained
-- by the normalize_friendship_pair trigger — NOT by the client — so
-- callers can insert (me, them) in either order and never need to
-- replicate Postgres's uuid ordering rules themselves. Combined with the
-- unique constraint, this guarantees exactly one row per pair instead of
-- risking both an A/B and a B/A row for the same two people.
--
-- status has no 'declined'/'rejected' value: declining a pending
-- request, cancelling one's own outgoing request, and unfriending an
-- accepted connection are all modeled as deleting the row (see the
-- single combined delete policy below), so a fresh request can always
-- be sent afterwards with no stale row in the way.
-- ============================================================
create table friendships (
  id uuid primary key default gen_random_uuid(),
  user_id_1 uuid not null references profiles (id),
  user_id_2 uuid not null references profiles (id),
  status text not null default 'pending' check (status in ('pending', 'accepted')),
  requested_by uuid not null references profiles (id),
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  check (user_id_1 < user_id_2),
  check (requested_by = user_id_1 or requested_by = user_id_2),
  unique (user_id_1, user_id_2)
);

-- Normalizes (user_id_1, user_id_2) into canonical order server-side, so
-- neither the client nor any policy needs to replicate Postgres's uuid
-- ordering rules. BEFORE ROW triggers run before CHECK constraints and
-- RLS's WITH CHECK are evaluated, so this is the single source of truth
-- for pair ordering. Not security definer: it only reads/writes NEW, so
-- it needs no elevated privilege (unlike the RLS-helper and RPC
-- functions elsewhere in this file).
create function public.normalize_friendship_pair()
returns trigger
language plpgsql
as $$
declare
  a uuid := new.user_id_1;
  b uuid := new.user_id_2;
begin
  if a = b then
    raise exception 'Cannot send a friend request to yourself';
  end if;
  -- Demo mode (2026-08-27): the demo uid is visible in every demo session and
  -- the insert policy pins only requested_by, so without this anyone could
  -- plant a pending request — under any display name — that every subsequent
  -- visitor sees. The seeder's own friendships pass: it has no uid.
  if auth.uid() is not null and (public.is_demo_user(a) or public.is_demo_user(b)) then
    raise exception 'demo_read_only'
      using errcode = 'P0001',
            hint = 'Demo accounts cannot be friended.';
  end if;
  new.user_id_1 := least(a, b);
  new.user_id_2 := greatest(a, b);
  return new;
end;
$$;

revoke execute on function public.normalize_friendship_pair() from public, anon, authenticated;

create trigger normalize_friendship_pair_trigger
  before insert on public.friendships
  for each row execute procedure public.normalize_friendship_pair();

-- ============================================================
-- user_blocks (store roadmap AS-10; Apple guideline 1.2). Ends the deferral
-- recorded in the content_reports migration — Apple requires blocking for any
-- UGC app, private groups included, and the web app gets a real feature: a
-- member's recourse against one bad actor is no longer limited to leaving.
--
-- DIRECTED, unlike friendships' normalized pair, on purpose: "A blocks B" and
-- "B blocks A" are different facts that can each exist alone, so there is no
-- canonical ordering to normalize and no trigger to maintain one.
--
-- Two deliberate tradeoffs, recorded where the next person will look:
--
--   NOT mutual. The blocked party's view is unchanged and nothing tells them.
--   Hiding a blocked member's expense splits would corrupt what every other
--   member owes — money stays visible by design (F-293's id-based resolution
--   is what makes that safe).
--
--   NOT enforced by RLS on content tables. Filtering happens in the client's
--   stores, fed by this table. The blocker's goal is not-seeing, the content
--   is already private-group scoped, and rewriting ten SELECT policies (each
--   needing a definer helper per F-193, each re-probed) buys cryptographic
--   non-delivery the threat model does not ask for. Revisit if trippy ever
--   grows public UGC — which flips Play's blocking clause the same day.
-- ============================================================
create table user_blocks (
  -- Defaulted AND pinned by the insert policy, the content_reports shape:
  -- the default alone would let a caller block on someone else's behalf.
  blocker_id uuid not null default auth.uid() references profiles (id) on delete cascade,
  blocked_id uuid not null references profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  constraint user_blocks_no_self_block check (blocker_id <> blocked_id)
);

-- ============================================================
-- experience_member_invites (F-150): directed in-app invites — a member
-- invites an accepted friend by name; the friend accepts via
-- accept_experience_invite() or declines by deleting the row.
--
-- Distinct from experience_invites (anonymous link tokens): this row names
-- its invitee, so it carries no token and no expiry — it cannot leak to a
-- stranger, and either side can delete it at any time. No status column:
-- declining and revoking are row deletion (the friendships precedent), so a
-- fresh invite is always possible with no stale row in the way.
-- ============================================================
create table experience_member_invites (
  id uuid primary key default gen_random_uuid(),
  experience_id uuid not null references experiences (id) on delete cascade,
  invitee_id uuid not null references profiles (id),
  invited_by uuid not null references profiles (id),
  created_at timestamptz not null default now(),
  unique (experience_id, invitee_id)
);

-- ============================================================
-- experience_member_removals (F-190): the record that an admin removed a
-- member. Before this existed, removal was undone by the invite link the
-- removed member already held — join_experience_by_token gated on token
-- validity alone, so the owner's choice was "keep them out" (revoke the link
-- for everyone) or "keep the share link working", not both.
--
-- Written only by remove_experience_member(), consulted by
-- join_experience_by_token (refuses), cleared by accept_experience_invite
-- (a directed, member-vouched invite is the deliberate re-admit path). One
-- row per (experience, user): a re-removal updates removed_by/removed_at
-- rather than stacking rows. Client roles never touch it — RLS on with zero
-- policies, the deleted_comments pattern.
-- ============================================================
create table experience_member_removals (
  experience_id uuid not null references experiences (id) on delete cascade,
  user_id uuid not null references profiles (id) on delete cascade,
  removed_by uuid not null references profiles (id) on delete cascade,
  removed_at timestamptz not null default now(),
  primary key (experience_id, user_id)
);

-- ============================================================
-- Row Level Security
-- Access model: a user can read/write experience-scoped data only if
-- they're a member of that experience (via experience_members).
-- ============================================================

alter table profiles enable row level security;
alter table experiences enable row level security;
alter table experience_members enable row level security;
alter table experience_invites enable row level security;
alter table media enable row level security;
alter table comments enable row level security;
-- deleted_comments intentionally gets no policies at all: RLS on with zero
-- policies denies every client read and write.
alter table deleted_comments enable row level security;

-- RLS with no policies is one spelling; this is the second (F-276). A restore
-- re-CREATEs the table, Supabase's default privileges grant ALL on it to the
-- client roles, and pg_dump's ACL output is purely additive — so only a
-- *declared* revoke is re-applied (F-215). Without this line the table comes
-- back from a backup readable-if-a-policy-ever-appears, and a signed-in client
-- gets an empty success where it should get 42501.
revoke select, insert, update, delete on table public.deleted_comments from anon, authenticated;
alter table reactions enable row level security;
alter table expenses enable row level security;
alter table expense_splits enable row level security;
alter table chat_messages enable row level security;
alter table ideas enable row level security;
alter table idea_votes enable row level security;
alter table itinerary_items enable row level security;
alter table itinerary_item_attendees enable row level security;
alter table notifications enable row level security;
alter table friendships enable row level security;
alter table user_blocks enable row level security;
alter table experience_member_invites enable row level security;
-- experience_member_removals: no policies, like deleted_comments — only
-- definer functions read or write it.
alter table experience_member_removals enable row level security;

-- RLS with no policies is one spelling; this is the second (F-276). A restore
-- re-CREATEs the table, Supabase's default privileges grant ALL on it to the
-- client roles, and pg_dump's ACL output is purely additive — so only a
-- *declared* revoke is re-applied (F-215). Without this line the table comes
-- back from a backup readable-if-a-policy-ever-appears, and a signed-in client
-- gets an empty success where it should get 42501.
revoke select, insert, update, delete on table public.experience_member_removals from anon, authenticated;

create function is_experience_member(target_experience_id uuid)
returns boolean
language sql
security definer set search_path = public
stable
as $$
  select exists (
    select 1 from experience_members
    where experience_id = target_experience_id
      and user_id = auth.uid()
  );
$$;

-- The same question for two tables that reach their experience through a
-- parent (F-193). security definer for the reason is_experience_member is: a
-- subquery inside a policy is itself subject to the referenced table's RLS, so
-- a plain `select ... from ideas` in a policy would rebuild the very
-- dependency F-193 removes, one level down. Shaped after
-- can_access_list() above (is_list_experience_member until private lists
-- landed) — the same membership join; that one carries a privacy clause on top,
-- which ideas have no equivalent of.
create function public.is_idea_experience_member(target_idea_id uuid, target_user_id uuid)
returns boolean
language sql
security definer set search_path = public
stable
as $$
  select exists (
    select 1
    from ideas i
    join experience_members em on em.experience_id = i.experience_id
    where i.id = target_idea_id
      and em.user_id = target_user_id
  );
$$;

revoke execute on function public.is_idea_experience_member(uuid, uuid) from public, anon;
grant execute on function public.is_idea_experience_member(uuid, uuid) to authenticated;

create function public.is_itinerary_item_experience_member(target_item_id uuid, target_user_id uuid)
returns boolean
language sql
security definer set search_path = public
stable
as $$
  select exists (
    select 1
    from itinerary_items it
    join experience_members em on em.experience_id = it.experience_id
    where it.id = target_item_id
      and em.user_id = target_user_id
  );
$$;

revoke execute on function public.is_itinerary_item_experience_member(uuid, uuid) from public, anon;
grant execute on function public.is_itinerary_item_experience_member(uuid, uuid) to authenticated;

-- security definer (like is_experience_member above) so this can be used
-- inside an experience_members policy without the policy's own USING
-- clause re-querying experience_members and triggering RLS recursion.
create function is_experience_admin(target_experience_id uuid)
returns boolean
language sql
security definer set search_path = public
stable
as $$
  select exists (
    select 1 from experience_members
    where experience_id = target_experience_id
      and user_id = auth.uid()
      and role in ('owner', 'admin')
  );
$$;

-- profiles: readable by anyone authenticated (needed to show names/avatars
-- across shared experiences); writable only by the owning user.
--
-- The row policy is deliberately still `true`, but the readable *columns* are
-- narrowed by grant below (F-186). Restricting rows instead would have to
-- answer "which profiles may I see", and the honest answer is broad — member
-- lists, the friends graph and search all read display names app-wide. Only
-- the payment handles are sensitive, so only they moved.
create policy "profiles are readable by authenticated users"
  on profiles for select to authenticated using (true);
create policy "users manage their own profile"
  on profiles for update to authenticated using (id = auth.uid());
create policy "users insert their own profile"
  on profiles for insert to authenticated with check (id = auth.uid());

-- F-186: venmo_handle, cashapp_handle, paypal_handle, zelle_handle, first_name
-- and last_name are excluded from the
-- select grant, so `using (true)` no longer hands every signed-in user the
-- whole directory's payment handles. ACCEPTED.md's entry for the broad read
-- was written when this table held only display-facing columns; handles
-- shipped 2026-08-03 and public signups opened 2026-08-04, which were that
-- entry's own two revisit conditions.
--
-- UPDATE is untouched: the owner still writes their own handles, restricted to
-- their row by the policy above. Only reading is narrowed.
--
-- Still readable app-wide, deliberately: display_name and avatar_url. The
-- directory remains enumerable (F-192, F-193) — a separate decision about
-- friends and search, not something this grant pretends to solve.
revoke select on table public.profiles from anon, authenticated;
grant select (id, display_name, avatar_url, theme_preference, created_at)
  on table public.profiles to authenticated;

-- The two screens that legitimately need a handle — settle-up, and your own
-- profile form — read it through here instead. Definer because the caller no
-- longer holds column select; it re-checks authorization in its own body
-- rather than trusting the privilege system, returning rows only for the
-- caller or for someone they *currently* share an experience with. A handle
-- stops being visible the moment you leave the experience that exposed it,
-- the same rule as F-064.
create or replace function public.payment_handles_for(user_ids uuid[])
returns table (id uuid, venmo_handle text, cashapp_handle text, paypal_handle text, zelle_handle text)
language sql
security definer set search_path = public
stable
as $$
  select p.id, p.venmo_handle, p.cashapp_handle, p.paypal_handle, p.zelle_handle
  from profiles p
  where p.id = any(user_ids)
    and (
      p.id = auth.uid()
      or exists (
        select 1
        from experience_members mine
        join experience_members theirs on theirs.experience_id = mine.experience_id
        where mine.user_id = auth.uid()
          and theirs.user_id = p.id
      )
    );
$$;

revoke execute on function public.payment_handles_for(uuid[]) from public, anon;
grant execute on function public.payment_handles_for(uuid[]) to authenticated;

-- Your own real name, for the profile form — the only screen that needs it.
--
-- Same reasoning as payment_handles_for() one function up, and simpler: those
-- have a co-member case because settle-up shows another member's handle, and a
-- real name has no equivalent. The answer here is "you, or nobody", so the body
-- is a single `id = auth.uid()`.
create function public.own_profile_names()
returns table (first_name text, last_name text)
language sql
security definer set search_path = public
stable
as $$
  select p.first_name, p.last_name
  from profiles p
  where p.id = auth.uid();
$$;

revoke execute on function public.own_profile_names() from public, anon;
grant execute on function public.own_profile_names() to authenticated;

-- experiences: members can read; any authenticated user can create
-- (the on_experience_created trigger above makes them the owner).
-- The "created_by = auth.uid()" clause lets the creator read back the row
-- they just inserted for RETURNING purposes: the SELECT policy is checked
-- before the on_experience_created AFTER trigger has added them to
-- experience_members, so is_experience_member(id) alone isn't true yet.
create policy "members can view experiences"
  on experiences for select to authenticated
  using (is_experience_member(id) or created_by = auth.uid());
create policy "authenticated users can create experiences"
  on experiences for insert to authenticated with check (created_by = auth.uid());
-- Deliberately no UPDATE policy, still. Nothing in the client updates an
-- experience row directly: lat/lng goes through set_experience_coordinates and
-- the edit screen goes through update_experience (both below). A row-level
-- update policy permits writing *every* column in the row — an admin-gated one
-- would have let an admin reassign created_by, which is what the delete policy
-- keys off. Whitelisting columns inside a definer function is what lets "edit
-- the trip" express less authority than "own the trip".
create policy "creator can delete their experience"
  on experiences for delete to authenticated
  using (created_by = auth.uid());

-- set_experience_coordinates: lets any member (not just owners/admins) cache
-- a geocoded lat/lng for an experience's free-text location. Deliberately
-- narrower than the admin-gated "owners/admins can update experiences"
-- UPDATE policy would allow — which is why `experiences` has none at all — this function only ever writes
-- latitude/longitude (never name/dates/etc), so it can't be used as a
-- backdoor around that policy for anything sensitive. Any member can call
-- it because caching a geocode result is a harmless, idempotent, purely
-- derived-from-existing-data operation, not a real edit.
create function public.set_experience_coordinates(p_experience_id uuid, p_latitude double precision, p_longitude double precision)
returns void
language plpgsql
security definer set search_path = public
as $$
begin
  if not is_experience_member(p_experience_id) then
    raise exception 'Not a member of this experience';
  end if;

  update experiences
  set latitude = p_latitude, longitude = p_longitude
  where id = p_experience_id;
end;
$$;

-- The revoke/grant pair every client-callable RPC uses. `from public` alone is
-- NOT enough: Supabase's default privileges give each new function an EXPLICIT
-- execute grant to anon, which a revoke from PUBLIC never touches — all seven
-- RPCs ran their bodies for the anonymous client until round 4 (F-057). So:
-- revoke from public AND anon, grant to authenticated, and keep the function's
-- own auth.uid() check regardless — the grant is the belt, not the guard.
revoke execute on function public.set_experience_coordinates(uuid, double precision, double precision) from public, anon;
grant execute on function public.set_experience_coordinates(uuid, double precision, double precision) to authenticated;

-- update_experience: the edit-experience screen (F-142). Creator-only, and
-- writes exactly three columns — name, created_by and cover_photo_url are all
-- unreachable through it by construction, which is the whole point of doing
-- this in a function rather than with an UPDATE policy (see the experiences
-- policies above). Creator-only rather than admin-gated to match the delete
-- policy — a decision restated when F-144's fix made `admin` reachable
-- (2026-08-13): an admin moderates content and the roster, they do not edit
-- the trip's facts. Widening this later is one line while narrowing is a
-- takeaway.
--
-- **The name is deliberately not editable** (decided 2026-08-05, the day after
-- F-142 shipped). It is the shared reference point every member already has —
-- in the chat they have read, the invite they accepted, the dashboard card
-- they recognise — and renaming it after people join moves that underneath
-- them silently. The parameter is absent rather than ignored: the argument
-- list *is* the whitelist, and a function that accepts a name and discards it
-- is a trap for the next caller. Consequence, accepted knowingly: a misspelled
-- name is permanent. If that bites, the answer is a rename the members can
-- *see* — a system chat message, the way an itinerary edit rewrites its own
-- announcement — not a quietly re-added parameter.
--
-- Clears latitude/longitude when the location text changes: they are a cache
-- of the previous location, and keeping them would silently pin the map to the
-- old place.
create function public.update_experience(
  p_experience_id uuid,
  p_location text,
  p_start_date date,
  p_end_date date
)
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  v_location text := nullif(btrim(p_location), '');
  v_previous_location text;
begin
  select location into v_previous_location
  from experiences
  where id = p_experience_id and created_by = auth.uid();

  -- NOT FOUND covers "no such experience" and "not yours" alike, so the error
  -- cannot confirm the existence of one the caller can't see.
  if not found then
    raise exception 'Only the creator can edit this experience';
  end if;

  if p_start_date is null or p_end_date is null then
    raise exception 'An experience needs a start and an end date';
  end if;

  if p_end_date < p_start_date then
    raise exception 'The end date cannot be before the start date';
  end if;

  update experiences
  set location = v_location,
      start_date = p_start_date,
      end_date = p_end_date,
      latitude = case when v_location is distinct from v_previous_location then null else latitude end,
      longitude = case when v_location is distinct from v_previous_location then null else longitude end
  where id = p_experience_id;
end;
$$;

revoke execute on function public.update_experience(uuid, text, date, date) from public, anon;
grant execute on function public.update_experience(uuid, text, date, date) to authenticated;

-- The cover FK, deferred to here because media is declared after experiences.
alter table experiences
  add constraint experiences_cover_media_id_fkey
  foreign key (cover_media_id) references media (id) on delete set null;

-- set_experience_cover: choose a trip's cover photo (F-086). Two rules, and
-- only the first is obvious.
--
-- The second — that the photo must BELONG to this experience — is the one worth
-- reading. Without it the cover column is a way to read *across* an experience
-- boundary: a trip's owner could point their cover at a photo from a trip they
-- are not in, and every member of the first trip would then be served a signed
-- URL for it. No client would ever attempt that, which is exactly why it is
-- enforced here and proved by probe rather than left to the UI.
--
-- Null passes the second check deliberately: it is how a cover is cleared.
create function public.set_experience_cover(p_experience_id uuid, p_media_id uuid)
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  v_owns boolean;
begin
  -- Creator-only, matching update_experience — including its habit of folding
  -- "no such experience" and "not yours" into one error, so the failure cannot
  -- confirm that an experience the caller cannot see exists.
  select exists (
    select 1 from experiences
    where id = p_experience_id and created_by = auth.uid()
  ) into v_owns;

  if not v_owns then
    raise exception 'Only the creator can set this experience''s cover';
  end if;

  if p_media_id is not null and not exists (
    select 1 from media
    where id = p_media_id and experience_id = p_experience_id
  ) then
    raise exception 'That photo is not part of this experience';
  end if;

  update experiences set cover_media_id = p_media_id where id = p_experience_id;
end;
$$;

revoke execute on function public.set_experience_cover(uuid, uuid) from public, anon;
grant execute on function public.set_experience_cover(uuid, uuid) to authenticated;

-- experience_members: members can view the roster; every WRITE goes through a
-- security-definer function — the client role can neither insert nor update
-- nor delete a row here directly.
create policy "members can view roster"
  on experience_members for select to authenticated
  using (is_experience_member(experience_id));
-- No update policy, deliberately: "change the role and nothing else" is not
-- expressible row-wise. Role changes go through set_experience_member_role and
-- transfer_experience_ownership below (F-144, 2026-08-13) — the definer RPCs
-- that refuse to move the last owner, written alongside the Members sheet that
-- carries them.
--
-- No DELETE policy either, and that is still right: leaving goes through
-- `remove_experience_member()` (F-236), which since 2026-08-10 admits a member
-- removing their OWN row. A row-level DELETE policy could express "delete only
-- your own row" but not the two rules that matter beside it — the owner cannot
-- leave, and an involuntary removal must be recorded while a voluntary one must
-- not. Those live together in the definer function or they drift apart.
--
-- No INSERT policy, since F-187 dropped "admins can add members". It pinned
-- `role` but not *who*, and is_experience_admin() is true for the owner of any
-- experience — which anyone can create. So any user could insert any other
-- user's id and then attach a debt they could not escape: the expense is keyed
-- to paid_by so the victim cannot delete it, mark_split_paid() is payer-only so
-- they cannot settle it, and removal requires admin so they cannot even remove
-- their own row. F-144 called this table a one-way door; that was it being
-- one-way *inward*. Joins don't need one: the owner row is written by the
-- handle_new_experience trigger, invite joins go through
-- join_experience_by_token and accept_experience_invite, all security definer.
-- A bare INSERT policy re-opens F-187 verbatim — adding someone to a shared
-- space is a request needing acceptance, not a write.
--
-- No DELETE policy either, since F-190 replaced "admins can remove non-owners"
-- with remove_experience_member() below: a raw row delete leaves no record
-- that anyone was removed, and the removal record is what keeps the removed
-- member from walking back in with the invite link they already hold.

-- The only way out of the roster (F-190). Admin-gated like the policy it
-- replaced, refuses owner rows like the policy it replaced — and additionally
-- records the removal in experience_member_removals, which
-- join_experience_by_token checks. An admin deleting their OWN row is leaving,
-- not banning, so no record is written for it.
create function public.remove_experience_member(p_experience_id uuid, p_user_id uuid)
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  v_removed uuid;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  -- Removing YOURSELF needs no admin rights; removing anyone else still does
  -- (F-236). The order is the fix: asking "is this me?" first is what makes the
  -- rest of this function reachable for a plain member, who could otherwise
  -- never withdraw from an experience they had joined.
  if p_user_id <> auth.uid() and not is_experience_admin(p_experience_id) then
    raise exception 'Only admins can remove members';
  end if;

  -- A message, not a rule. The owner is already pinned by `role <> 'owner'`
  -- below; without this branch an owner trying to leave fell through to
  -- "No removable member", which explains nothing. Since F-144's fix
  -- (2026-08-13) the way out exists: transfer_experience_ownership below hands
  -- the trip over, after which the ex-owner leaves like any other member.
  if p_user_id = auth.uid() and exists (
    select 1 from experience_members
    where experience_id = p_experience_id
      and user_id = auth.uid()
      and role = 'owner'
  ) then
    raise exception 'The owner cannot leave their own experience';
  end if;

  delete from experience_members
  where experience_id = p_experience_id
    and user_id = p_user_id
    and role <> 'owner'
  returning user_id into v_removed;

  if v_removed is null then
    raise exception 'No removable member';
  end if;

  if p_user_id <> auth.uid() then
    insert into experience_member_removals (experience_id, user_id, removed_by)
    values (p_experience_id, p_user_id, auth.uid())
    on conflict (experience_id, user_id)
      do update set removed_by = excluded.removed_by, removed_at = now();
  end if;
end;
$$;

revoke execute on function public.remove_experience_member(uuid, uuid) from public, anon;
grant execute on function public.remove_experience_member(uuid, uuid) to authenticated;

-- F-144 (2026-08-13): the role-management RPCs the roster described since
-- round 3. Two functions rather than one, because the two operations have
-- different blast radii and the argument list should say so.
--
-- What promoting to 'admin' grants was decided before this existed, by F-275:
-- the media/ideas DELETE policies, delete_comment's and delete_chat_message's
-- organiser branches, the storage delete policy and remove_experience_member
-- all gate on is_experience_admin(), which carried an unreachable 'admin'
-- branch since the roster was written. These functions make the branch
-- reachable; they widen nothing else. Trip editing and deletion stay with
-- created_by, deliberately — an admin moderates content and the roster, they
-- do not own the trip.
--
-- Owner-only, deliberately narrower than is_experience_admin(): admins
-- moderate content and remove members, but cannot mint peers — an admin who
-- could promote would grow the admin set without the owner's say, and the
-- trust chain stays rooted in the one person every member chose to join.
create function public.set_experience_member_role(
  p_experience_id uuid,
  p_user_id uuid,
  p_role text
)
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  v_updated uuid;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  if not exists (
    select 1 from experience_members
    where experience_id = p_experience_id
      and user_id = auth.uid()
      and role = 'owner'
  ) then
    raise exception 'Only the owner can change roles';
  end if;

  -- The argument list is the whitelist (update_experience's rule): 'owner' is
  -- not a value this function will ever write, so promotion to owner cannot
  -- happen by accident here — transfer_experience_ownership is the explicit
  -- path, and it demotes the old owner in the same transaction.
  if p_role not in ('admin', 'member') then
    raise exception 'Role must be admin or member';
  end if;

  -- Named refusal rather than falling through to "No such member": the owner
  -- demoting themselves would strand the experience with no owner at all,
  -- which is the "last owner" this function exists to refuse to move.
  if exists (
    select 1 from experience_members
    where experience_id = p_experience_id
      and user_id = p_user_id
      and role = 'owner'
  ) then
    raise exception 'The owner''s role cannot be changed; transfer ownership instead';
  end if;

  -- role <> 'owner' is pinned again in the WHERE despite the check above —
  -- the same belt remove_experience_member wears, so a future edit to the
  -- branch above cannot silently make owner rows writable.
  update experience_members
  set role = p_role
  where experience_id = p_experience_id
    and user_id = p_user_id
    and role <> 'owner'
  returning user_id into v_updated;

  -- Covers "not a member" and "no such experience" alike, so the error cannot
  -- confirm the existence of an experience the caller can't see.
  if v_updated is null then
    raise exception 'No such member';
  end if;
end;
$$;

revoke execute on function public.set_experience_member_role(uuid, uuid, text) from public, anon;
grant execute on function public.set_experience_member_role(uuid, uuid, text) to authenticated;

-- The only way an 'owner' value moves, and the feature that lets an owner
-- leave: hand over first, then remove_experience_member admits them like any
-- other member. It moves BOTH halves of ownership atomically: the owner role
-- row (what is_experience_admin and the roster read) and
-- experiences.created_by (what edit/delete/cover and the experiences SELECT
-- clause read). F-243's inheritance already had to move both for the same
-- reason — isCreator and is_experience_admin read different columns, and an
-- experience where they disagree has two half-owners and no whole one.
--
-- The new owner is not asked — precedent is F-243's inheritance, which
-- already passes ownership without consent when an account is deleted;
-- ownership grants rights rather than debts, and the new owner can transfer
-- it on or leave nothing worse off than the trip they already joined.
create function public.transfer_experience_ownership(
  p_experience_id uuid,
  p_new_owner uuid
)
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  v_new_owner uuid;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  -- Both halves of ownership must belong to the caller before either moves.
  -- Asserted together because they move together below: a caller holding only
  -- created_by (or only the owner row) is an experience already in the
  -- half-owned state this function must not make worse.
  if not exists (
    select 1
    from experiences e
    join experience_members em on em.experience_id = e.id
    where e.id = p_experience_id
      and e.created_by = auth.uid()
      and em.user_id = auth.uid()
      and em.role = 'owner'
  ) then
    raise exception 'Only the owner can transfer ownership';
  end if;

  if p_new_owner = auth.uid() then
    raise exception 'You already own this experience';
  end if;

  update experience_members
  set role = 'owner'
  where experience_id = p_experience_id
    and user_id = p_new_owner
  returning user_id into v_new_owner;

  -- Membership is the consent boundary (F-187): ownership can only land on
  -- someone who already chose to join. Covers "no such user" alike, so the
  -- error confirms nothing about accounts outside the experience.
  if v_new_owner is null then
    raise exception 'The new owner must already be a member';
  end if;

  -- The old owner keeps organiser rights rather than dropping to member:
  -- they arranged the trip and a handover is not a resignation. The new owner
  -- can demote them with set_experience_member_role if that is wanted.
  update experience_members
  set role = 'admin'
  where experience_id = p_experience_id
    and user_id = auth.uid();

  update experiences
  set created_by = p_new_owner
  where id = p_experience_id;
end;
$$;

revoke execute on function public.transfer_experience_ownership(uuid, uuid) from public, anon;
grant execute on function public.transfer_experience_ownership(uuid, uuid) to authenticated;

-- experience_invites: members can view, create and revoke invites for their
-- experience. Split into three policies rather than one FOR ALL, because FOR ALL
-- with no WITH CHECK reuses USING for writes, and USING pins no column — which
-- let any member insert an invite attributed to someone else with an arbitrary
-- expiry, defeating the 7-day bound entirely.
--
-- No update policy, deliberately: nothing updates invites, and one would allow
-- extending expires_at after the fact.
create policy "members can view invites" on experience_invites for select to authenticated
  using (is_experience_member(experience_id));

create policy "members can create bounded invites" on experience_invites for insert to authenticated
  with check (
    is_experience_member(experience_id)
    and created_by = auth.uid()
    and expires_at <= now() + interval '7 days'
  );

create policy "members can revoke invites" on experience_invites for delete to authenticated
  using (is_experience_member(experience_id));

-- join_experience_by_token: lets a non-member join an experience via an
-- invite link. SECURITY DEFINER because the caller isn't a member yet and
-- so can't SELECT experience_invites under the "members manage invites"
-- policy above — this function is the only way a non-member can consume
-- an invite, and it deliberately doesn't expose the invites table itself
-- (no broad "select using (true)" policy), just the resulting membership.
create function public.join_experience_by_token(p_token text)
returns uuid
language plpgsql
security definer set search_path = public
as $$
declare
  v_experience_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  select experience_id into v_experience_id
  from experience_invites
  where token = p_token
    and expires_at > now();

  if v_experience_id is null then
    raise exception 'Invalid or expired invite';
  end if;

  -- F-190: a removed member holds the same still-valid token as everyone
  -- else. The removal record is what makes "remove" mean removed without
  -- revoking the link for the rest of the group. The message is distinct
  -- from 'Invalid or expired invite' because the distinction is server
  -- truth, even though the client currently collapses both into one
  -- generic error.
  if exists (
    select 1 from experience_member_removals r
    where r.experience_id = v_experience_id
      and r.user_id = auth.uid()
  ) then
    raise exception 'Removed from this experience';
  end if;

  insert into experience_members (experience_id, user_id, role)
  values (v_experience_id, auth.uid(), 'member')
  on conflict (experience_id, user_id) do nothing;

  -- The far end of the funnel (F-247). After every refusal path above, so a
  -- blocked rejoin (F-190) is never counted as a join.
  perform bump_funnel_counter('invite_join');

  return v_experience_id;
end;
$$;

revoke execute on function public.join_experience_by_token(text) from public, anon;
grant execute on function public.join_experience_by_token(text) to authenticated;

-- experience_member_invites: split per operation with every column pinned,
-- the experience_invites shape. The friendship clause makes "friends only" a
-- server guarantee, not a UI courtesy: the pair lookup uses least/greatest
-- against the canonical ordering the friendships table enforces, so no
-- OR-of-both-orders is needed. Every subquery column is table-qualified — an
-- unqualified name in a policy subquery silently resolving to the wrong
-- table is a bug this schema has shipped before.
create policy "members can invite their friends"
  on experience_member_invites for insert to authenticated
  with check (
    is_experience_member(experience_id)
    and invited_by = auth.uid()
    and invitee_id <> auth.uid()
    and exists (
      select 1 from friendships f
      where f.status = 'accepted'
        and f.user_id_1 = least(auth.uid(), experience_member_invites.invitee_id)
        and f.user_id_2 = greatest(auth.uid(), experience_member_invites.invitee_id)
    )
    and not exists (
      select 1 from experience_members m
      where m.experience_id = experience_member_invites.experience_id
        and m.user_id = experience_member_invites.invitee_id
    )
  );

create policy "invitee can view their invites"
  on experience_member_invites for select to authenticated
  using (invitee_id = auth.uid());

create policy "members can view member invites"
  on experience_member_invites for select to authenticated
  using (is_experience_member(experience_id));

-- Decline (invitee) and revoke (any member) are the same operation on the
-- same row; acceptance is NOT — it goes through accept_experience_invite,
-- because an insert into experience_members is exactly what F-187 closed
-- off. No UPDATE policy, deliberately: nothing updates an invite.
create policy "invitee can decline and members can revoke"
  on experience_member_invites for delete to authenticated
  using (invitee_id = auth.uid() or is_experience_member(experience_id));

-- Accepts an invite addressed to the caller: membership insert + invite
-- delete, atomically. SECURITY DEFINER because experience_members has no
-- INSERT policy at all (F-187) — the trigger, join_experience_by_token and
-- this function are the only three paths into the roster, all definer, all
-- pinning who joins as what. delete ... returning doubles as the
-- authorization check: zero rows means no invite addressed to this caller.
create function public.accept_experience_invite(p_invite_id uuid)
returns uuid
language plpgsql
security definer set search_path = public
as $$
declare
  v_experience_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  delete from experience_member_invites
  where id = p_invite_id
    and invitee_id = auth.uid()
  returning experience_id into v_experience_id;

  if v_experience_id is null then
    raise exception 'No invite to accept';
  end if;

  -- F-190: a directed invite is the deliberate re-admit path — a current
  -- member put the removed person's name on an invitation, which is the
  -- opposite of them letting themselves back in with an old link. Clearing
  -- the record also means a future token join isn't blocked by a removal
  -- that a re-admission already forgave.
  delete from experience_member_removals
  where experience_id = v_experience_id
    and user_id = auth.uid();

  insert into experience_members (experience_id, user_id, role)
  values (v_experience_id, auth.uid(), 'member')
  on conflict (experience_id, user_id) do nothing;

  return v_experience_id;
end;
$$;

revoke execute on function public.accept_experience_invite(uuid) from public, anon;
grant execute on function public.accept_experience_invite(uuid) to authenticated;

-- The invitee's dashboard card needs the experience's name and the
-- inviter's display name, but experiences are member-readable only and the
-- invitee is by definition not yet a member. SECURITY DEFINER to cross that
-- boundary for exactly one purpose, returning exactly the fields the card
-- renders — never the experience row itself. Scoped to the caller by
-- construction (where invitee_id = auth.uid()), so it exposes nothing a
-- broadened experiences policy would.
create function public.list_my_experience_invites()
returns table (
  invite_id uuid,
  experience_id uuid,
  experience_name text,
  -- The id joined the name for user_blocks: an invite from a blocked user is
  -- a new interaction, and the dashboard cannot filter on a display name.
  invited_by uuid,
  invited_by_name text,
  created_at timestamptz
)
language sql
security definer set search_path = public
as $$
  select i.id, i.experience_id, e.name, i.invited_by, p.display_name, i.created_at
  from experience_member_invites i
  join experiences e on e.id = i.experience_id
  join profiles p on p.id = i.invited_by
  where i.invitee_id = auth.uid()
  order by i.created_at desc;
$$;

revoke execute on function public.list_my_experience_invites() from public, anon;
grant execute on function public.list_my_experience_invites() to authenticated;

-- media, comments, reactions, expenses, expense_splits:
-- standard "members can read/write" pattern.
create policy "members can view media" on media for select to authenticated
  using (is_experience_member(experience_id));
-- storage_path and thumb_path are pinned into the experience's own folder
-- (F-185). Without that, a member could insert a row naming another user's
-- storage object with uploaded_by = self, and the storage delete policy —
-- which trusts this table — would let them destroy or overwrite it. The
-- forged row's experience_id did not have to match the folder, so the reach
-- crossed experiences and survived removal from the one being attacked.
-- split_part rather than storage.foldername: a policy on a public table
-- should not depend on the storage schema's helpers.
create policy "members can upload media" on media for insert to authenticated
  with check (
    is_experience_member(experience_id)
    and uploaded_by = auth.uid()
    and split_part(storage_path, '/', 1) = experience_id::text
    and (thumb_path is null or split_part(thumb_path, '/', 1) = experience_id::text)
  );
-- Authorship is not permanent: every one of these also requires *current*
-- membership, so a removed member cannot reach back into an experience's
-- content (F-064, proven reachable via the admin-removal policy).
-- The organiser branch is F-275: five kinds are reportable and only `member`
-- and `message` had a remedy an organiser could reach, so a bad photo could
-- only be answered by removing the person who posted it.
--
-- Gated on is_experience_admin() deliberately: chosen so that F-144's role
-- work would extend it with no rewrite — which it did on 2026-08-13, when
-- `admin` became assignable and delete_chat_message's created_by gate was
-- migrated to match. Safe inside a policy because it is `security definer`;
-- F-193's trap is a subquery over an RLS-protected table, which this is not.
--
-- The membership clause covers BOTH branches on purpose: a removed member must
-- not reach back into an experience's content (F-064), and an organiser who has
-- left is no longer an organiser.
create policy "uploader or organiser can delete media" on media for delete to authenticated
  using (
    (uploaded_by = auth.uid() or is_experience_admin(experience_id))
    and is_experience_member(experience_id)
  );

-- media/comments UPDATE uses column-level grants to pin every column but the
-- one being edited. RLS WITH CHECK sees only the new row, so a plain UPDATE
-- policy could not stop the uploader from rewriting storage_path or
-- re-pointing experience_id (the F-049/F-054 class of gap). PostgREST
-- respects column privileges: an update naming any non-granted column fails
-- with "permission denied" before RLS is consulted, leaving the policy to
-- answer only *whose rows*.
--
-- NOTE: db:check-sync compares these grant/revoke lines as per-role atoms
-- (F-059), so drift between here and the migration fails CI. It compares two
-- files, never a file to a database. db:check-live does compare a file to the
-- linked project, but its scope is columns, policies and indexes — GRANTS ARE
-- OUTSIDE IT, so grant drift must be read directly with has_table_privilege /
-- has_column_privilege (the F-277 rollout is the worked example).
-- History: this said "only the probes do that" until 2026-08-07 (F-198), then
-- over-corrected into claiming db:check-live covers grants, which it never has
-- (F-314).
revoke update on table public.media from anon, authenticated;
grant update (caption) on table public.media to authenticated;

-- The per-experience storage ceiling (F-173). 500 MB, with the arithmetic:
--
--   a photo        ~194 KB (175 KB at 1600px + a 19 KB thumbnail)
--   a video        up to 25 MB (the bucket's own file_size_limit)
--   500 MB        ~2,600 photos, or 20 videos
--   a heavy trip   ~280 MB (12 people, a week, ~800 photos + five videos)
--   the free tier  1 GB total
--
-- So an honest group never meets it, while a runaway retry loop stops at half
-- the tier rather than all of it.
--
-- WHERE IT FIRES is a compromise worth stating. uploadPhotos writes every
-- object to storage first and inserts rows in ONE batch at the end (F-167), so
-- by the time this runs the bytes are already spent: raising aborts the
-- statement, the batch fails, and its objects become orphans. That is
-- acceptable only because the sweeper (F-266) collects aged orphans daily, so
-- the waste is bounded and self-healing. A usage check inside a
-- storage.objects INSERT policy would stop the bytes before they land, and was
-- rejected: it runs once per object rather than once per batch, and storage
-- policies are the most bug-prone surface in this schema's history.
--
-- The client checks first (MAX_EXPERIENCE_STORAGE_BYTES in
-- timeline-photo.store.ts, pinned to this number by a script test), so honest
-- users never reach here. That is courtesy; this is the boundary.
create function public.enforce_experience_storage_cap()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  max_bytes constant bigint := 524288000;
  used bigint;
begin
  select coalesce(sum((o.metadata->>'size')::bigint), 0) into used
  from storage.objects o
  where o.bucket_id = 'media'
    and (storage.foldername(o.name))[1] = new.experience_id::text;

  if used > max_bytes then
    raise exception 'This trip has reached its % MB storage limit', max_bytes / 1048576
      using errcode = 'disk_full';
  end if;

  return new;
end;
$$;

revoke execute on function public.enforce_experience_storage_cap() from public, anon, authenticated;

-- Row-level BEFORE INSERT: the first row that finds the trip over the cap
-- raises and Postgres aborts the whole statement, which is what a batch insert
-- wants — half-accepting an upload is worse than refusing it.
create trigger media_enforce_storage_cap
  before insert on media
  for each row execute function public.enforce_experience_storage_cap();

create policy "uploader can edit their media caption" on media for update to authenticated
  using (uploaded_by = auth.uid() and is_experience_member(experience_id))
  with check (uploaded_by = auth.uid() and is_experience_member(experience_id));

create policy "members can view comments" on comments for select to authenticated
  using (is_experience_member(experience_id));
create policy "members can add comments" on comments for insert to authenticated
  with check (is_experience_member(experience_id) and author_id = auth.uid());

revoke update on table public.comments from anon, authenticated;
grant update (body) on table public.comments to authenticated;

-- The deleted_at guard matters: body is a granted column, so without it an
-- author could edit a tombstoned comment's text back to life.
create policy "author can edit their comment" on comments for update to authenticated
  using (author_id = auth.uid() and deleted_at is null and is_experience_member(experience_id))
  with check (author_id = auth.uid() and deleted_at is null and is_experience_member(experience_id));

-- comments has NO delete policy, and needs none: deletion goes through
-- delete_comment (security definer, below) so it can archive the text and
-- leave a tombstone. A direct DELETE policy lived here briefly — with it, a
-- client calling .delete() bypasses the tombstone entirely.

-- Edited comments carry an honest "(edited)" marker. The column is stamped by
-- a BEFORE trigger, not the client: a trigger may set NEW columns the caller
-- has no privilege on (only body is granted), so the timestamp can be neither
-- faked nor suppressed. A soft delete is also an UPDATE, hence the deleted_at
-- guard — without it, deleting a comment would mark the tombstone as edited.
create function public.set_comment_edited_at()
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

revoke execute on function public.set_comment_edited_at() from public, anon, authenticated;

create trigger comments_set_edited_at
  before update on public.comments
  for each row execute function public.set_comment_edited_at();

-- Archive the original text, then clear it and stamp the tombstone. security
-- definer because it writes deleted_comments, which no client role may touch,
-- and because "clear the body, stamp who and when, only your own comment, only
-- once" is not expressible as a row-wise policy.
--
-- Author **or organiser** since 2026-08-12 (F-275). The note that used to sit
-- here said moderation "is a separate decision, not made — deleted_by is
-- already stored separately so that path needs no schema change", and both
-- halves proved right: the decision was made, and the archive needed no change
-- because `deleted_comments.deleted_by` already recorded WHO removed it. That
-- column only starts earning its keep once the answer can be someone other than
-- the author.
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
    and deleted_at is null
    -- Current membership, not just authorship: a definer function does its own
    -- lookup and never passes through the SELECT policy, which is why this was
    -- the one path a removed member could still use (F-064).
    and is_experience_member(experience_id)
  for update;

  if not found then
    raise exception 'No comment of yours to delete';
  end if;

  -- The organiser branch (F-275). Split from the lookup above so the refusal
  -- stays indistinguishable: a caller who may not delete this comment gets the
  -- same message whether it does not exist or simply is not theirs, rather than
  -- an oracle for which comment ids are real.
  if v_comment.author_id <> auth.uid() and not is_experience_admin(v_comment.experience_id) then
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

revoke execute on function public.delete_comment(uuid) from public, anon;
grant execute on function public.delete_comment(uuid) to authenticated;

create policy "members can view reactions" on reactions for select to authenticated
  using (exists (
    select 1 from media where media.id = reactions.media_id
    and is_experience_member(media.experience_id)
  ));
create policy "members can add reactions" on reactions for insert to authenticated
  with check (user_id = auth.uid() and exists (
    select 1 from media where media.id = reactions.media_id
    and is_experience_member(media.experience_id)
  ));
-- Until 2026-08-05 there was no DELETE policy, so RLS denied every delete and a
-- reaction was irrevocable — the table was unusable as designed, independently
-- of there being no client code (F-141). Current membership is required as well
-- as authorship, like "uploader can delete their media": authorship is not
-- permanent, and a removed member must not reach back into content (F-064).
create policy "user can remove their own reaction" on reactions for delete to authenticated
  using (
    user_id = auth.uid()
    and exists (
      select 1 from media
      where media.id = reactions.media_id
        and is_experience_member(media.experience_id)
    )
  );

create policy "members can view expenses" on expenses for select to authenticated
  using (is_experience_member(experience_id));
-- expenses has NO insert policy, and needs none: the write goes through
-- create_expense (security definer, below), so the shares-sum-to-total
-- invariant is enforced where the whole set is visible. A direct INSERT policy
-- lived here once, left over from before the RPC existed — it let any member
-- plant an expense with no splits, a total owed by nobody (F-048).

create policy "members can view splits" on expense_splits for select to authenticated
  using (exists (
    select 1 from expenses where expenses.id = expense_splits.expense_id
    and is_experience_member(expenses.experience_id)
  ));
-- Deleting an expense, so a mistake can be corrected. Splits cascade. No update
-- policy, deliberately, matching itinerary_items: correcting an expense is
-- delete-and-re-add. A row-level update on the money table would also let
-- share_amount drift out of agreement with the total create_expense enforces.
-- Authorship AND current membership (F-193). Authorship alone was refused
-- only because PostgREST emits RETURNING, which makes Postgres consult the
-- SELECT policy — a fact about a dependency's query shape, not a boundary,
-- and one that never transferred between two projects on different
-- PostgREST versions. Consequence, deliberate and shared with F-064: a
-- removed member can no longer delete their own row here.
create policy "payer can delete their expense" on expenses for delete to authenticated
  using (paid_by = auth.uid() and is_experience_member(experience_id));

-- expense_splits has NO insert or update policy, and needs none: both writes go
-- through the security-definer functions below. An earlier UPDATE policy here
-- had USING and no WITH CHECK, so it pinned no columns and let anyone who owed
-- money set their own share_amount to zero — on the money table, the one place
-- not to have a row-level update policy.

-- create_expense: an expense and its splits, atomically.
--
-- security definer rather than an INSERT policy on expense_splits, for two
-- reasons. Two client writes can fail between them, leaving an expense whose
-- shares don't exist — a debt owed by nobody; this app has been bitten twice by
-- that shape already. And the invariant that matters, "the shares sum to the
-- amount", cannot be expressed row-by-row: every split looks valid alone. It
-- has to be checked where the whole set is visible.
create function public.create_expense(
  p_experience_id uuid,
  p_description text,
  p_amount numeric,
  p_expense_date date,
  p_split_method text,
  p_shares jsonb
)
returns uuid
language plpgsql
security definer set search_path = public
as $$
declare
  v_expense_id uuid;
  v_share_total numeric;
  v_share_count int;
  v_member_count int;
begin
  if not is_experience_member(p_experience_id) then
    raise exception 'Not a member of this experience';
  end if;

  if p_amount is null or p_amount <= 0 then
    raise exception 'Amount must be greater than zero';
  end if;

  -- Each share rounded to cents BEFORE summing, so the total compared below
  -- is the total of the values actually inserted. Rounding the raw sum
  -- instead let sub-cent share sets through as splits that did not add up to
  -- the expense (F-217).
  select count(*), coalesce(sum(round((value ->> 'share_amount')::numeric, 2)), 0)
    into v_share_count, v_share_total
  from jsonb_array_elements(p_shares);

  if v_share_count = 0 then
    raise exception 'An expense needs at least one participant';
  end if;

  if v_share_total <> round(p_amount, 2) then
    raise exception 'Shares total %, but the expense is % — they must match', v_share_total, round(p_amount, 2);
  end if;

  -- Without this a caller could attach a debt to an arbitrary user id.
  select count(*) into v_member_count
  from jsonb_array_elements(p_shares) s
  join experience_members em
    on em.user_id = (s.value ->> 'user_id')::uuid
   and em.experience_id = p_experience_id;

  if v_member_count <> v_share_count then
    raise exception 'Every participant must be a member of this experience';
  end if;

  insert into expenses (experience_id, paid_by, description, amount, expense_date, split_method)
  values (p_experience_id, auth.uid(), p_description, round(p_amount, 2), coalesce(p_expense_date, current_date), p_split_method)
  returning id into v_expense_id;

  insert into expense_splits (expense_id, user_id, share_amount)
  select v_expense_id, (value ->> 'user_id')::uuid, round((value ->> 'share_amount')::numeric, 2)
  from jsonb_array_elements(p_shares);

  return v_expense_id;
end;
$$;

revoke execute on function public.create_expense(uuid, text, numeric, date, text, jsonb) from public, anon;
grant execute on function public.create_expense(uuid, text, numeric, date, text, jsonb) to authenticated;

-- mark_split_paid: settles one share and touches nothing else. Restricted to
-- the expense's paid_by — the person owed is the one who can confirm the money
-- arrived. Letting the debtor clear their own share would be friendlier and
-- self-serving in equal measure; widen this check rather than adding an UPDATE
-- policy if that trade is ever wanted.
create function public.mark_split_paid(p_split_id uuid)
returns void
language plpgsql
security definer set search_path = public
as $$
begin
  update expense_splits s
  set is_paid = true, paid_at = now()
  where s.id = p_split_id
    and not s.is_paid
    and exists (
      select 1 from expenses e
      where e.id = s.expense_id
        and e.paid_by = auth.uid()
    );

  if not found then
    raise exception 'No unsettled share to mark paid';
  end if;
end;
$$;

revoke execute on function public.mark_split_paid(uuid) from public, anon;
grant execute on function public.mark_split_paid(uuid) to authenticated;

-- chat_messages: members can read the thread and post as themselves.
create policy "members can view chat" on chat_messages for select to authenticated
  using (is_experience_member(experience_id));
create policy "members can post chat" on chat_messages for insert to authenticated
  with check (is_experience_member(experience_id) and author_id = auth.uid());

-- The archive behind delete_chat_message() (F-146), shaped exactly like
-- deleted_comments: INSERT-ONLY for clients, with no select/update/delete
-- policy AND no privilege. The double spelling is F-215's — a restore
-- re-CREATEs objects and Supabase's default privileges grant ALL on them, and
-- pg_dump's ACL output is purely additive, so only a *declared* revoke returns.
--
-- Archiving was a decision rather than a default, and F-271 is the reason: a
-- member reports a message, the organiser is notified, and if the author
-- deletes it first the organiser opens the trip and finds nothing. The privacy
-- policy discloses this, and promised-capabilities.test.mjs holds the two
-- together — the table exists iff the policy says so.
create table deleted_chat_messages (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null,
  -- Nullable like deleted_comments': an archive outlives its experience.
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

-- The ONLY write path for deleting a message. No UPDATE policy is added to
-- chat_messages: a definer function can archive and blank as one operation
-- where a policy could authorise only half of it — the same reason
-- delete_comment() owns comment deletion.
--
-- Two callers may delete, and the second is the one worth explaining. The
-- author, obviously; and an **organiser** (is_experience_admin), because
-- F-271's notification tells them a message was reported and invites them to
-- act, and until this function existed there was nothing they could do about
-- a message they did not write. The organiser branch read created_by until
-- F-144's fix (2026-08-13): this function predates F-275's convention, and
-- once 'admin' became reachable, an admin who could delete anyone's photo but
-- not their chat message was an incoherence users would hit.
--
-- SYSTEM MESSAGES RESIST BOTH (`author_id is not null`). They are the
-- itinerary's own record rather than anyone's speech, they already tombstone
-- themselves when their item is deleted, and nobody authored them to take back.
--
-- Membership is checked in both branches: authorship does not outlive
-- membership (F-064), and a definer function never passes through the SELECT
-- policy, so this is the only place that can say so (F-193).
create function public.delete_chat_message(p_message_id uuid)
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  v_message chat_messages%rowtype;
begin
  select * into v_message
  from chat_messages
  where id = p_message_id
    and deleted_at is null
    and author_id is not null
  for update;

  if not found then
    raise exception 'No such message to delete';
  end if;

  if not is_experience_member(v_message.experience_id) then
    raise exception 'No such message to delete';
  end if;

  if v_message.author_id <> auth.uid() and not is_experience_admin(v_message.experience_id) then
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

-- enable realtime (live-updating chat) for this table. Row-level security
-- still applies to realtime subscriptions, so this doesn't broaden access
-- beyond the policies above.
alter publication supabase_realtime add table chat_messages;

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

-- ideas: members can read/suggest; voting is a separate join table below.
-- Only the suggester can delete their own idea — deleting cascades its
-- votes (idea_votes.idea_id on delete cascade) but only nulls out
-- source_idea_id on any itinerary item already promoted from it (see
-- that column's "on delete set null"), since the planned event should
-- survive even if the original suggestion is removed.
create policy "members can view ideas" on ideas for select to authenticated
  using (is_experience_member(experience_id));
create policy "members can suggest ideas" on ideas for insert to authenticated
  with check (is_experience_member(experience_id) and suggested_by = auth.uid());
-- Authorship AND current membership (F-193). Authorship alone was refused
-- only because PostgREST emits RETURNING, which makes Postgres consult the
-- SELECT policy — a fact about a dependency's query shape, not a boundary,
-- and one that never transferred between two projects on different
-- PostgREST versions. Consequence, deliberate and shared with F-064: a
-- removed member can no longer delete their own row here.
-- Organiser branch: F-275, same reasoning as the media policy above.
create policy "creator or organiser can delete an idea" on ideas for delete to authenticated
  using (
    (suggested_by = auth.uid() or is_experience_admin(experience_id))
    and is_experience_member(experience_id)
  );

create policy "members can view idea votes" on idea_votes for select to authenticated
  using (exists (
    select 1 from ideas where ideas.id = idea_votes.idea_id
    and is_experience_member(ideas.experience_id)
  ));
create policy "members can cast their own vote" on idea_votes for insert to authenticated
  with check (user_id = auth.uid() and exists (
    select 1 from ideas where ideas.id = idea_votes.idea_id
    and is_experience_member(ideas.experience_id)
  ));
-- Authorship AND current membership (F-193). Authorship alone was refused
-- only because PostgREST emits RETURNING, which makes Postgres consult the
-- SELECT policy — a fact about a dependency's query shape, not a boundary,
-- and one that never transferred between two projects on different
-- PostgREST versions. Consequence, deliberate and shared with F-064: a
-- removed member can no longer delete their own row here.
create policy "members can remove their own vote" on idea_votes for delete to authenticated
  using (user_id = auth.uid() and is_idea_experience_member(idea_id, auth.uid()));

-- itinerary_items: members can view public items; private items are
-- only visible to their creator. Only the creator can delete their item.
create policy "members can view visible itinerary items" on itinerary_items for select to authenticated
  using (is_experience_member(experience_id) and (not is_private or created_by = auth.uid()));
create policy "members can create itinerary items" on itinerary_items for insert to authenticated
  with check (is_experience_member(experience_id) and created_by = auth.uid());
-- Authorship AND current membership (F-193). Authorship alone was refused
-- only because PostgREST emits RETURNING, which makes Postgres consult the
-- SELECT policy — a fact about a dependency's query shape, not a boundary,
-- and one that never transferred between two projects on different
-- PostgREST versions. Consequence, deliberate and shared with F-064: a
-- removed member can no longer delete their own row here.
create policy "creator can delete their itinerary item" on itinerary_items for delete to authenticated
  using (created_by = auth.uid() and is_experience_member(experience_id));

-- Editing an item (F-145). Column grants below pin which columns may move;
-- this policy pins who may move them. RLS WITH CHECK sees only the new row and
-- cannot tell which columns changed, which is why the two halves are needed —
-- the same split media.caption and comments.body use.
--
-- is_private is deliberately not editable: flipping an item private would
-- strand its attendees and pending invites behind a select policy that only
-- shows it to its creator, and flipping it public would publish a private
-- item's guest list. experience_id/created_by/source_idea_id are likewise
-- unwritable — an item that could change experience would escape the
-- membership check that authorised it. The existing check (end_time >
-- start_time) applies to UPDATE unchanged.
-- The column grant below narrows WHICH columns; this narrows WHO. F-193 fixed
-- this table's DELETE and never reached its UPDATE (F-324).
create policy "creator can edit their itinerary item" on itinerary_items for update to authenticated
  using (created_by = auth.uid() and is_experience_member(experience_id))
  with check (created_by = auth.uid() and is_experience_member(experience_id));
revoke update on table public.itinerary_items from anon, authenticated;
grant update (title, item_date, start_time, end_time) on table public.itinerary_items to authenticated;

-- itinerary_item_attendees: visibility follows the parent item's privacy
-- rule; joining/leaving only affects the caller's own attendance row.
create policy "members can view attendees of visible items" on itinerary_item_attendees for select to authenticated
  using (exists (
    select 1 from itinerary_items
    where itinerary_items.id = itinerary_item_attendees.itinerary_item_id
      and is_experience_member(itinerary_items.experience_id)
      and (not itinerary_items.is_private or itinerary_items.created_by = auth.uid())
  ));
-- Pins status/invited_by so a self-join can never masquerade as a
-- creator-issued invite.
create policy "members can join itinerary items" on itinerary_item_attendees for insert to authenticated
  with check (
    user_id = auth.uid()
    and status = 'accepted'
    and invited_by = auth.uid()
    and exists (
      select 1 from itinerary_items
      where itinerary_items.id = itinerary_item_attendees.itinerary_item_id
        and is_experience_member(itinerary_items.experience_id)
    )
  );

-- Lets an item's creator insert a pending invite row for someone else.
-- Scoped to the real creator, an actual experience member (never an
-- arbitrary user), and a non-private item — a private item is only ever
-- visible to its creator (see the select policy above), so inviting
-- someone to one would create an invite its own recipient could never see.
create policy "creator can invite members to itinerary items" on itinerary_item_attendees for insert to authenticated
  with check (
    status = 'pending'
    and invited_by = auth.uid()
    and user_id <> auth.uid()
    and exists (
      select 1
      from itinerary_items
      join experience_members on experience_members.experience_id = itinerary_items.experience_id
      where itinerary_items.id = itinerary_item_attendees.itinerary_item_id
        and itinerary_items.created_by = auth.uid()
        and not itinerary_items.is_private
        and experience_members.user_id = itinerary_item_attendees.user_id
    )
  );

-- Lets an invitee accept their own pending invite. Declining reuses the
-- delete policy below unchanged — decline/leave/re-invite are all
-- "delete the row," same as friendships.
--
-- USING is checked against the old row and WITH CHECK against the new one, so
-- WITH CHECK has to re-pin every column that must not move — otherwise holding
-- one pending invite is a licence to rewrite that row into any other row the
-- policy's status check still satisfies. user_id is the load-bearing pin (it
-- stops marking *someone else* as an attendee); the itinerary_items EXISTS
-- clause mirrors the insert policy above so redirecting the row at another item
-- can't reach one the caller couldn't have self-joined anyway.
create policy "invitee can accept their own pending invite" on itinerary_item_attendees for update to authenticated
  using (user_id = auth.uid() and status = 'pending')
  with check (
    user_id = auth.uid()
    and status = 'accepted'
    and invited_by <> auth.uid()
    and exists (
      select 1 from itinerary_items
      where itinerary_items.id = itinerary_item_attendees.itinerary_item_id
        and is_experience_member(itinerary_items.experience_id)
    )
  );

-- Authorship AND current membership (F-193). Authorship alone was refused
-- only because PostgREST emits RETURNING, which makes Postgres consult the
-- SELECT policy — a fact about a dependency's query shape, not a boundary,
-- and one that never transferred between two projects on different
-- PostgREST versions. Consequence, deliberate and shared with F-064: a
-- removed member can no longer delete their own row here.
create policy "members can leave itinerary items" on itinerary_item_attendees for delete to authenticated
  using (user_id = auth.uid() and is_itinerary_item_experience_member(itinerary_item_id, auth.uid()));

-- The column grant this table went without (F-237). Without it the invitee's
-- update policy pins user_id and status but not invited_by — and its
-- `invited_by <> auth.uid()` clause is satisfied by ANYONE but the caller, so
-- accepting an invitation was a licence to name any third party as the
-- inviter. Measured forgeable before this landed. The sixth updatable table to
-- take the idiom; a column added later inherits the revoke and needs its own
-- grant, or every edit fails with a permission error that reads like RLS.
revoke update on table public.itinerary_item_attendees from anon, authenticated;
grant update (status) on table public.itinerary_item_attendees to authenticated;

-- notifications: strictly per-recipient; no direct client insert policy
-- is defined, since rows should be written by a trusted server-side
-- path (see the table comment above), not by arbitrary experience members.
create policy "recipients can view their own notifications" on notifications for select to authenticated
  using (recipient_id = auth.uid());

-- Marking read is the *only* update permitted, and the column grant below is
-- what makes that true — RLS decides who, the grant decides what. Until
-- 2026-08-05 this policy carried only a USING clause, so the check fell back
-- to it and a recipient could rewrite their own notification's body or move it
-- to another experience (F-054). WITH CHECK alone could not have fixed that: it
-- sees only the new row and cannot tell which columns moved.
create policy "recipients can mark their own notifications read" on notifications for update to authenticated
  using (recipient_id = auth.uid())
  with check (recipient_id = auth.uid());
revoke update on table public.notifications from anon, authenticated;
grant update (read_at) on table public.notifications to authenticated;

-- Dismissal (F-143). Deleting rather than a `dismissed_at` column: a dismissed
-- notification has no second life, nothing reports on them, and the
-- alternative is a table that only ever grows.
create policy "recipients can dismiss their own notifications" on notifications for delete to authenticated
  using (recipient_id = auth.uid());

-- friendships: each party can see their own friendships; either party
-- can send/delete, only the non-requesting party can accept. The
-- delete policy deliberately covers three different UI actions
-- (decline a pending incoming request, cancel a pending outgoing
-- request, unfriend an accepted connection) with one policy — they're
-- all "delete the row," just with different button labels depending
-- on the row's current status/requested_by relative to the viewer.
create policy "users can view their own friendships"
  on friendships for select to authenticated
  using (user_id_1 = auth.uid() or user_id_2 = auth.uid());

-- status = 'pending' is pinned (F-214). Without it the policy pinned who the
-- row was about but not its state, so a client could insert a row already
-- marked 'accepted' and appear in the victim's friends list without any
-- request being seen — and anything trusting an accepted friendship inherited
-- the forgery, including "members can invite their friends" below.
-- accept_friend_request() is the only path to 'accepted'. The client never
-- sends status, so nothing legitimate changed.
create policy "users can send a friend request"
  on friendships for insert to authenticated
  with check (
    requested_by = auth.uid()
    and (user_id_1 = auth.uid() or user_id_2 = auth.uid())
    and status = 'pending'
  );

-- Accepting goes through accept_friend_request() below rather than an UPDATE
-- policy. A policy can't express "change status and nothing else": WITH CHECK
-- sees only the new row, so pinning status still leaves the pair columns
-- rewritable, and the recipient of any pending request could rewrite it into
-- an accepted friendship with a third party who never saw a request. The
-- pair-ordering trigger doesn't help — it's BEFORE INSERT only. A definer
-- function that writes named columns by id is the only version of this that
-- actually holds.

create policy "either party can remove a friendship"
  on friendships for delete to authenticated
  using (user_id_1 = auth.uid() or user_id_2 = auth.uid());

-- user_blocks: the blocker manages their own list; the blocked party gets
-- NOTHING — no select, so a block is silent by construction, not by the
-- client declining to mention it.
create policy "users can view their own blocks"
  on user_blocks for select to authenticated
  using (blocker_id = auth.uid());

-- blocked_id <> auth.uid() is the named constraint's belt worn with the
-- policy's braces: the constraint answers a direct self-block with its own
-- name, the policy answers a forged blocker_id with 42501.
create policy "users can block someone"
  on user_blocks for insert to authenticated
  with check (blocker_id = auth.uid() and blocked_id <> auth.uid());

create policy "users can unblock someone"
  on user_blocks for delete to authenticated
  using (blocker_id = auth.uid());

-- No UPDATE policy, and the privilege revoked to match (F-276's double
-- spelling, applied to the one verb this table never uses): a block is
-- created or removed, never edited, and a restore re-granting ALL must be
-- visibly wrong against this file.
revoke update on table public.user_blocks from anon, authenticated;

-- Accepts a pending friend request addressed to the caller. security definer
-- because friendships has no UPDATE policy at all (see above) — this function
-- is the only write path to `status`, and it touches only status/responded_at
-- on a row identified by id, after checking the caller is the non-requesting
-- party of a still-pending request.
create function public.accept_friend_request(p_friendship_id uuid)
returns void
language plpgsql
security definer set search_path = public
as $$
begin
  update friendships
  set status = 'accepted', responded_at = now()
  where id = p_friendship_id
    and status = 'pending'
    and requested_by <> auth.uid()
    and (user_id_1 = auth.uid() or user_id_2 = auth.uid());

  if not found then
    raise exception 'No pending friend request to accept';
  end if;
end;
$$;

revoke execute on function public.accept_friend_request(uuid) from public, anon;
grant execute on function public.accept_friend_request(uuid) to authenticated;

-- Normalizes an email's local part (before the @) by lowercasing and
-- stripping non-alphanumeric characters (dots, plus-tags, hyphens,
-- underscores), so e.g. "nick.imbach@gmail.com" and
-- "nickimbach@gmail.com" normalize to the same value. Used only for the
-- search_users lookup below — mirrors how Gmail (and several other
-- providers) treat those characters as insignificant in addressing, so a
-- friend can be found even if the searcher mistypes/omits punctuation
-- they don't remember. Immutable (pure function of its input, no table
-- access) so it doesn't need security definer itself.
create function public.normalize_search_email(email text)
returns text
language sql
immutable
as $$
  select regexp_replace(split_part(lower(email), '@', 1), '[^a-z0-9]', '', 'g')
    || '@' || split_part(lower(email), '@', 2);
$$;

-- search_users: lets a signed-in user find another user by their exact
-- email address to send a friend request. Requires an exact match (after
-- the punctuation-insensitive normalization above) rather than a
-- partial/name search, so a user can only look someone up if they already know
-- that person's email — this is what keeps the feature from being usable to
-- browse or fish for arbitrary users by typing partial names.
--
-- **This matched a username for a few hours on 2026-08-09** and was reverted
-- with the rest of that feature. ACCEPTED.md's residual is therefore live
-- again: a caller who guesses an address learns whether it is registered. That
-- is the accepted tradeoff, re-accepted knowingly, not an oversight.
--
-- SECURITY DEFINER because auth.users isn't readable by the authenticated role
-- directly (the same reason handle_new_user() needs elevated access to read
-- new.email). Deliberately returns only id/display_name/avatar_url — never the
-- matched email — so the result itself can't be used to harvest addresses.
create function public.search_users(p_query text)
returns table (id uuid, display_name text, avatar_url text)
language sql
security definer set search_path = public
as $$
  select p.id, p.display_name, p.avatar_url
  from auth.users u
  join public.profiles p on p.id = u.id
  where public.normalize_search_email(u.email) = public.normalize_search_email(p_query)
    and u.id <> auth.uid()
    -- Demo mode (2026-08-27): the cast cannot be friended (see
    -- normalize_friendship_pair), so a hit would be a dead end, and a banned
    -- account should never appear as a person to reach.
    and not public.is_demo_user(u.id)
    and (u.banned_until is null or u.banned_until < now())
  limit 1;
$$;

revoke execute on function public.search_users(text) from public, anon;
grant execute on function public.search_users(text) to authenticated;

-- ============================================================
-- client_reports: browser errors and CSP violations, reported by the
-- app itself (F-180). Write-only from the client's perspective: INSERT
-- for anon and authenticated (login-page errors have no session), no
-- select/update/delete policy AND no privilege — the double spelling is
-- F-215's lesson, since a restore re-grants ALL on re-created objects
-- and only a declared revoke gets re-applied. Reads happen in the SQL
-- editor and through recent_client_report_count(), which the uptime
-- workflow calls with the publishable key to alert on a spike.
--
-- Abuse surface: anyone holding the publishable key can insert junk.
-- Length checks cap each row, the purge trigger caps the window at 30
-- days, and the table feeds an alert threshold rather than anything
-- user-visible — the F-173 exposure class, accepted the same way.
-- ============================================================
create table client_reports (
  id uuid primary key default gen_random_uuid(),
  kind text not null,
  message text not null,
  detail text,
  page text,
  user_agent text,
  -- Attribution when a session exists; the insert policy stops a caller
  -- claiming to be someone else. The cascade keeps account deletion
  -- honest: a user's error trail goes with their profile.
  user_id uuid default auth.uid(),
  created_at timestamptz not null default now(),
  constraint client_reports_user_id_fkey
    foreign key (user_id) references public.profiles (id) on delete cascade,
  constraint client_reports_kind_check check (kind in ('error', 'csp')),
  constraint client_reports_message_length check (char_length(message) <= 500),
  constraint client_reports_detail_length check (detail is null or char_length(detail) <= 4000),
  constraint client_reports_page_length check (page is null or char_length(page) <= 300),
  constraint client_reports_user_agent_length check (user_agent is null or char_length(user_agent) <= 300)
);

alter table client_reports enable row level security;

-- For the purge and the count window; without it both are sequential
-- scans on a table whose whole point is being written during incidents.
create index client_reports_created_at_idx
  on public.client_reports (created_at);

create policy "anyone can file a client report"
  on client_reports for insert to anon, authenticated
  with check (user_id is null or user_id = auth.uid());

revoke select, update, delete on table public.client_reports from anon, authenticated;

-- Statement-level, fired on every insert: the table purges itself, so a
-- quiet week costs nothing and pg_cron isn't needed.
create function public.purge_old_client_reports()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  delete from client_reports where created_at < now() - interval '30 days';
  return null;
end;
$$;

revoke execute on function public.purge_old_client_reports() from public, anon, authenticated;

create trigger client_reports_purge
  after insert on public.client_reports
  for each statement execute function public.purge_old_client_reports();

-- The ceiling is what makes the anon INSERT policy above safe to hold (F-234).
-- Without it a caller with only the publishable key POSTed array bodies at a
-- measured ~304 KB/s of durable rows into the shared Postgres volume, and no
-- client role could delete one of them. The length checks and the 30-day purge
-- bound the size and age of *a* row; nothing bounded the count.
--
-- AFTER ... FOR EACH STATEMENT is the design decision, not an implementation
-- detail. A BEFORE ROW trigger is defeated by the very vector this fixes: its
-- queries cannot see rows inserted earlier in the same command, so every row
-- of one long array reads the same pre-statement count and passes. An AFTER
-- STATEMENT trigger counts after the command lands, and raising there rolls
-- the whole statement back. It is also one scan per request rather than per row.
--
-- 60/hour is ~58x the volume the uptime alert threshold (25/24 h) implies, and
-- caps steady state at 43,200 rows — bounded, which is the property that was
-- missing.
create function public.enforce_client_report_ceiling()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  v_ceiling constant integer := 60;
  v_recent integer;
begin
  -- Stopped one past the ceiling, so the scan cost is capped by the limit
  -- rather than by how much an attacker has already written.
  select count(*) into v_recent
  from (
    select 1
    from client_reports
    where created_at > now() - interval '1 hour'
    limit v_ceiling + 1
  ) capped;

  if v_recent > v_ceiling then
    raise exception 'client report rate limit reached'
      using errcode = 'check_violation';
  end if;

  return null;
end;
$$;

revoke execute on function public.enforce_client_report_ceiling() from public, anon, authenticated;

-- Named to sort before client_reports_purge: statement triggers fire in name
-- order, and the ceiling should judge the window before the purge touches it.
create trigger client_reports_ceiling
  after insert on public.client_reports
  for each statement execute function public.enforce_client_report_ceiling();

-- The purge only fires on insert, so a table nobody can clear stays full after
-- an attack stops. service_role is held by no client and is the operator's way
-- to empty it; anon/authenticated stay revoked above.
grant delete on table public.client_reports to service_role;

-- Definer + anon EXECUTE is a deliberate, narrow exception to the F-057
-- rule: it returns a bare integer count of rows anon itself could have
-- inserted, nothing more, and it is what lets the uptime workflow alert
-- with no credential beyond the publishable key. Hours clamped to
-- [1, 168] so no caller shapes an arbitrary scan.
create function public.recent_client_report_count(p_hours integer default 24)
returns integer
language sql
stable
security definer set search_path = public
as $$
  select count(*)::integer
  from client_reports
  where created_at > now() - make_interval(hours => least(greatest(coalesce(p_hours, 24), 1), 168));
$$;

revoke execute on function public.recent_client_report_count(integer) from public;
grant execute on function public.recent_client_report_count(integer) to anon, authenticated;

-- ============================================================
-- storage: avatars bucket. Files are stored at "<user_id>/avatar"
-- (no extension - contentType is set on upload) so re-uploading
-- always overwrites in place instead of accumulating orphaned files.
-- Public bucket: avatars are visible app-wide (member lists, etc.),
-- same visibility as the display_name they're paired with.
-- ============================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 5242880, array['image/jpeg', 'image/png', 'image/webp', 'image/gif'])
on conflict (id) do nothing;

-- `to authenticated`, not the PUBLIC default this had until 2026-08-07. Objects
-- live at `<user_id>/avatar`, so an unauthenticated `list` returned one folder
-- per user with an avatar, each named with a real auth.users UUID — a headcount
-- and user-id oracle (F-192). Costs nothing: the bucket is `public: true`, and
-- that route serves the images without consulting RLS, so every <img> keeps
-- working and only enumeration through the storage API stops.
create policy "avatar images are readable by authenticated users"
  on storage.objects for select to authenticated
  using (bucket_id = 'avatars');

create policy "users can upload their own avatar"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
    and not public.is_demo_user()
  );

create policy "users can update their own avatar"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
    and not public.is_demo_user()
  );

create policy "users can delete their own avatar"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
    and not public.is_demo_user()
  );

-- ============================================================
-- storage: media bucket (experience photos/videos). Files are stored
-- at "<experience_id>/<uuid>.<ext>", so RLS can check membership from
-- the path alone via storage.foldername(name)[1]. Private bucket
-- (unlike avatars): photos are only visible to the experience's
-- members, not the world, so the app reads them via signed URLs
-- rather than public ones.
-- ============================================================
--
-- Video (F-140) landed 2026-08-10. Two things about this row are decisions:
--
--   video/quicktime as well as video/mp4, because Safari reports every iPhone
--   recording as quicktime whatever the codec inside it — accepting only mp4
--   would refuse the primary upload path on the primary device.
--
--   image/heic is deliberately ABSENT. It was here, and since F-164 the client
--   re-encodes anything it can decode and refuses anything it cannot, so the
--   only remaining route to a stored HEIC was downscaleImage's `failed`
--   fallback uploading the original untouched. Removing it closes F-147 at the
--   server. Do not add it back to "support iPhone photos" — iPhone photos
--   arrive as re-encoded JPEG and always did.
--
-- 25 MB, not 15: about 22 seconds of iPhone 1080p. Free tier is 1 GB and a
-- downscaled photo costs ~194 kB, so 25 MB x 40 videos is the entire tier;
-- egress bites first, at 5 GB/month. The limit is per BUCKET, not per MIME
-- type, so the client keeps its own separate 15 MB image cap.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'media', 'media', false, 26214400,
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'video/mp4', 'video/quicktime']
)
on conflict (id) do nothing;

create policy "members can view experience media files"
  on storage.objects for select to authenticated
  using (bucket_id = 'media' and is_experience_member((storage.foldername(name))[1]::uuid));

create policy "members can upload experience media files"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'media'
    and is_experience_member((storage.foldername(name))[1]::uuid)
    and not public.is_demo_user()
  );

-- Keyed off media.uploaded_by (via storage_path) rather than
-- storage.objects' own owner/owner_id column, since this app already
-- has an authoritative uploader record and doesn't need to depend on
-- exactly how Supabase Storage's ownership column is named/populated.
-- The app must delete the storage object before the media row (not
-- after), since this policy's subquery needs that row to still exist.
-- The experience's organiser can delete any file in its folder, which is what
-- lets deleting an experience sweep photos uploaded by other members. Strictly
-- less than they already have — they can delete the whole experience.
--
-- **Row authority and object authority must agree** (F-275). The `media` DELETE
-- policy gained an `is_experience_admin` branch so an organiser can remove a
-- reported photo; deleting the row while the bytes stay reachable by signed URL
-- is not moderation, it is a broken thumbnail. So this moved to the same
-- predicate rather than staying on `created_by`. The two are equivalent today —
-- the creator holds the `owner` role — and F-243 established they CAN diverge,
-- which is why account deletion moves `created_by` and the role together.
--
-- SQL cannot delete a storage object at all (F-266: the platform raises "Use
-- the Storage API instead"), so the client removes the bytes and this policy is
-- only what permits it.
--
-- The old form read `exists (select 1 from public.experiences e where e.id =
-- (storage.foldername(storage.objects.name))[1]::uuid and e.created_by =
-- auth.uid())`, and it carried a trap worth keeping in mind for any future
-- subquery here: storage.objects.name had to be qualified, because
-- public.experiences has its own `name` column and an unqualified reference
-- silently resolved to that, making the policy match nothing. Calling a definer
-- function instead removes the subquery and the trap with it.
create policy "experience organiser can delete its media files"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'media'
    and is_experience_admin((storage.foldername(storage.objects.name))[1]::uuid)
    and not public.is_demo_user()
  );

-- Matches *either* stored path, because a photo is two objects: the full image
-- and its grid thumbnail. Keyed only on storage_path, a thumbnail would match
-- no media row and the uploader could not delete it — every deleted photo
-- would strand a permanently undeletable, quota-consuming orphan. The
-- creator-side policy above needs no equivalent: it matches on the folder, so
-- it already covers everything in the experience.
--
-- The last two conditions are F-185, and neither is redundant with the media
-- insert policy that now also pins the path. This policy trusts a row in
-- another table; it verifies rather than assumes, because the two were
-- previously trusting each other in a circle and that circle was the
-- vulnerability. The folder check ties the object to the row that claims it,
-- and the membership check applies the rule the public.media delete policy
-- already had (F-064): authorship is not permanent, so a removed member
-- cannot reach back into an experience's files.
create policy "uploader can delete their media file"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'media'
    and not public.is_demo_user()
    and exists (
      select 1 from public.media
      where (media.storage_path = storage.objects.name or media.thumb_path = storage.objects.name)
        and media.uploaded_by = auth.uid()
        and media.experience_id = (storage.foldername(storage.objects.name))[1]::uuid
        and is_experience_member(media.experience_id)
    )
  );

-- delete_my_account (F-243): close an account without taking the group's
-- records with it.
--
-- ANONYMISE, not cascade. Cascading would delete an expense the departing user
-- paid and silently rewrite what every other member owes, with nothing left to
-- explain why the numbers moved. So the auth user is destroyed, the profile
-- survives as a shell (see the profiles table above), and only rows that are
-- meaningless without the person are removed.
--
-- Storage is NOT reachable from here. The client empties the folders of any
-- experience this deletes before calling — the same ordering deleteExperience
-- already requires.
create function public.delete_my_account()
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_experience record;
  v_heir uuid;
begin
  if v_user is null then
    raise exception 'Not authenticated';
  end if;
  -- Demo mode (2026-08-27): the one write the deny_demo_writes trigger cannot
  -- see is the delete from auth.users at the end. The public-table writes above
  -- it WOULD abort first, but a guard that depends on statement order is a
  -- guard nobody can see.
  if public.is_demo_user(v_user) then
    raise exception 'demo_read_only'
      using errcode = 'P0001',
            hint = 'The demo account cannot be deleted. Create an account to have one of your own.';
  end if;

  -- Owned experiences: transfer to the earliest-joined remaining member, or
  -- delete when nobody is left to inherit.
  for v_experience in
    select e.id
    from experiences e
    join experience_members em on em.experience_id = e.id and em.user_id = v_user
    where em.role = 'owner'
  loop
    select em.user_id into v_heir
    from experience_members em
    where em.experience_id = v_experience.id
      and em.user_id <> v_user
    order by em.joined_at asc, em.user_id asc
    limit 1;

    if v_heir is null then
      delete from experiences where id = v_experience.id;
    else
      -- Both: created_by and the owner role are read by different code paths
      -- (isCreator vs is_experience_admin).
      update experience_members
      set role = 'owner'
      where experience_id = v_experience.id and user_id = v_heir;

      update experiences
      set created_by = v_heir
      where id = v_experience.id;
    end if;
  end loop;

  -- Attributions that would render as ghosts.
  update shopping_items set assigned_to = null where assigned_to = v_user;
  delete from itinerary_item_attendees where user_id = v_user;

  -- Purely theirs. experience_member_removals and deleted_comments are NOT
  -- here: both cascade off profiles, the profile survives, and a removal record
  -- naming this account still has to block the invite token it holds.
  delete from experience_member_invites where invitee_id = v_user or invited_by = v_user;
  delete from experience_invites where created_by = v_user;
  delete from notifications where recipient_id = v_user;
  delete from device_push_tokens where user_id = v_user;
  delete from friendships where user_id_1 = v_user or user_id_2 = v_user;
  delete from user_blocks where blocker_id = v_user or blocked_id = v_user;
  delete from itinerary_feed_tokens where user_id = v_user;
  delete from travel_plans where user_id = v_user;
  delete from travel_seat_claims where user_id = v_user;
  delete from travel_nudges where recipient_id = v_user or nudged_by = v_user;
  delete from experience_members where user_id = v_user;

  -- The shell. first_name/last_name are NOT NULL, so emptied rather than
  -- nulled; last_name's missing non-blank check is what makes '' legal.
  update profiles
  set display_name = 'Deleted user',
      first_name = 'Deleted',
      last_name = '',
      avatar_url = null,
      venmo_handle = null,
      cashapp_handle = null,
      paypal_handle = null,
      zelle_handle = null
  where id = v_user;

  delete from auth.users where id = v_user;
end;
$$;

revoke execute on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

-- ============================================================
-- itinerary_feed_tokens: live calendar subscription (webcal)
-- ============================================================
--
-- A calendar app polling a subscribed feed cannot sign in, so the feed URL
-- itself is the credential: a per-user, per-experience 128-bit token that the
-- `itinerary-feed` Edge Function (deployed with JWT verification OFF — the
-- first public function in this project) exchanges for that user's ATTENDED
-- items in that experience, as ICS. The token is therefore a bearer
-- capability exactly like an invite link, and is recorded as such in
-- audit/ACCEPTED.md.
--
-- The boundary is NOT this table — it is the function, which re-checks
-- experience membership on EVERY fetch, so leaving a trip (or being removed)
-- kills the feed even though the row survives. Unknown token and lost
-- membership both answer 404 identically, so the endpoint cannot be used as a
-- membership oracle.
--
-- RLS on, zero policies, all client access revoked (the F-276 pattern): the
-- two definer RPCs below are the only client path, and the function reads it
-- with the service role. A direct select would let any signed-in user scan
-- for tokens; there is no reason for any client to read a token it did not
-- just mint.

create table itinerary_feed_tokens (
  -- No cascade from profiles: the profile is scrubbed on account deletion,
  -- never removed (F-243), so delete_my_account clears this table explicitly
  -- below — the same arrangement as user_blocks.
  user_id uuid not null references profiles (id),
  experience_id uuid not null references experiences (id) on delete cascade,
  token text not null unique default encode(extensions.gen_random_bytes(16), 'hex'),
  created_at timestamptz not null default now(),
  primary key (user_id, experience_id)
);

alter table itinerary_feed_tokens enable row level security;

revoke select, insert, update, delete on table public.itinerary_feed_tokens from anon, authenticated;

-- Get-or-create, so the UI can always show "your feed URL" idempotently:
-- opening the subscribe sheet twice must not rotate the token that a
-- calendar is already polling.
create function public.itinerary_feed_token(p_experience_id uuid)
returns text
language plpgsql
security definer set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_token text;
begin
  if v_user is null then
    raise exception 'Not authenticated';
  end if;
  if not is_experience_member(p_experience_id) then
    raise exception 'Not a member of this experience';
  end if;

  insert into itinerary_feed_tokens (user_id, experience_id)
  values (v_user, p_experience_id)
  on conflict (user_id, experience_id) do nothing;

  select token into v_token
  from itinerary_feed_tokens
  where user_id = v_user and experience_id = p_experience_id;

  return v_token;
end;
$$;

-- Rotation IS revocation: the old URL dies the moment this returns, which is
-- the only remedy for a feed URL that leaked (pasted into the wrong chat,
-- left on a shared machine's calendar).
create function public.rotate_itinerary_feed_token(p_experience_id uuid)
returns text
language plpgsql
security definer set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_token text := encode(extensions.gen_random_bytes(16), 'hex');
begin
  if v_user is null then
    raise exception 'Not authenticated';
  end if;
  if not is_experience_member(p_experience_id) then
    raise exception 'Not a member of this experience';
  end if;

  insert into itinerary_feed_tokens (user_id, experience_id, token)
  values (v_user, p_experience_id, v_token)
  on conflict (user_id, experience_id) do update set token = excluded.token;

  return v_token;
end;
$$;

revoke execute on function public.itinerary_feed_token(uuid) from public, anon;
grant execute on function public.itinerary_feed_token(uuid) to authenticated;
revoke execute on function public.rotate_itinerary_feed_token(uuid) from public, anon;
grant execute on function public.rotate_itinerary_feed_token(uuid) to authenticated;

-- ============================================================
-- travel plans ("Getting there", design 12a/12b/12c)
-- ============================================================
--
-- Members share how they arrive at and leave a trip — a flight or a drive —
-- so the group can coordinate landings, rides and pickups. One migration
-- carries the WHOLE feature's schema (tables, RPCs, triggers), including the
-- parts whose client ships in later PRs, so production is touched once.
--
-- Modeling decisions worth not re-litigating:
--
--  * `direction` is an explicit column, never inferred from dates: a red-eye
--    landing the morning after the trip starts is still an arrival, and any
--    date-window inference misfiles it.
--  * One plan per member per direction per travel day (the unique below).
--    A connection itinerary means "enter your final leg" — the board is about
--    when you land where the group is, not your routing.
--  * Times are AIRPORT-LOCAL wall clock (`time`, no zone) — the itinerary's
--    floating-time philosophy. Arrivals order correctly (everyone lands near
--    the same place); departure order across origin timezones is approximate,
--    and that is accepted.
--  * `shared = false` is a real privacy state, enforced HERE: the select
--    policy hides unshared plans from everyone but their owner, so "saved
--    privately" is a database fact rather than a client courtesy.
--  * Flight lookup/live status are deliberately absent (owner decision:
--    manual entry only; a status/lookup integration is its own later feature
--    with its own provider choice).

create table travel_plans (
  id uuid primary key default gen_random_uuid(),
  experience_id uuid not null references experiences (id) on delete cascade,
  -- No cascade from profiles: accounts are anonymised, never deleted (F-243);
  -- delete_my_account clears these explicitly below.
  user_id uuid not null references profiles (id),
  kind text not null check (kind in ('flight', 'driving')),
  direction text not null check (direction in ('arrival', 'departure')),
  travel_date date not null,
  -- Flight fields. Free-entry, so ceilings rather than format police: a
  -- validator stricter than the world blocks a real airline's oddity.
  flight_number text,
  airline text,
  origin_code text,
  origin_time time,
  dest_code text,
  dest_time time,
  -- Driving fields.
  arrive_place text,
  seats_offered int,
  shared boolean not null default true,
  created_at timestamptz not null default now(),
  unique (experience_id, user_id, direction, travel_date),
  constraint travel_plans_flight_number_length check (char_length(flight_number) <= 12),
  constraint travel_plans_airline_length check (char_length(airline) <= 40),
  constraint travel_plans_origin_code_length check (char_length(origin_code) <= 8),
  constraint travel_plans_dest_code_length check (char_length(dest_code) <= 8),
  constraint travel_plans_arrive_place_length check (char_length(arrive_place) <= 80),
  -- A flight must be plottable on the board; a drive needs only an arrival
  -- estimate, carried in dest_time.
  constraint travel_plans_flight_fields check (
    kind <> 'flight' or (origin_code is not null and dest_code is not null and origin_time is not null and dest_time is not null)
  ),
  constraint travel_plans_seats_range check (seats_offered is null or (seats_offered between 0 and 8)),
  constraint travel_plans_seats_driving_only check (seats_offered is null or kind = 'driving')
);

create index travel_plans_experience_idx on travel_plans (experience_id);

alter table travel_plans enable row level security;

create policy "members see shared plans, owners see their own"
  on travel_plans for select to authenticated
  using (is_experience_member(experience_id) and (shared or user_id = auth.uid()));

create policy "members add their own plan"
  on travel_plans for insert to authenticated
  with check (user_id = auth.uid() and is_experience_member(experience_id));

create policy "owners edit their own plan"
  on travel_plans for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid() and is_experience_member(experience_id));

-- F-324 (2026-08-24): the membership clause is what makes authorship stop
-- conferring writes when membership ends. Without it the write is refused only
-- by PostgREST's filterless-DELETE guard and by the sibling SELECT policy —
-- incidental layers, proven to let the write through under `set role`.
create policy "owners delete their own plan"
  on travel_plans for delete to authenticated
  using (user_id = auth.uid() and is_experience_member(experience_id));

-- ------------------------------------------------------------
-- Seat claims: riders on a driving plan. Readable by members (the board
-- renders "You're riding with Ben"), writable ONLY through the RPCs below —
-- "not the driver" and "seats remaining" are cross-row rules no policy can
-- express, and a direct insert would skip the driver's notification.
-- ------------------------------------------------------------

create table travel_seat_claims (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references travel_plans (id) on delete cascade,
  user_id uuid not null references profiles (id),
  created_at timestamptz not null default now(),
  unique (plan_id, user_id)
);

create index travel_seat_claims_user_idx on travel_seat_claims (user_id);

alter table travel_seat_claims enable row level security;

create policy "members see claims on plans they can see"
  on travel_seat_claims for select to authenticated
  -- The subquery runs under travel_plans' own RLS (the F-193 rule), which is
  -- correct here: claims only exist on shared driving plans, and a plan you
  -- cannot see should not leak its riders.
  using (exists (select 1 from travel_plans p where p.id = plan_id));

revoke insert, update, delete on table public.travel_seat_claims from anon, authenticated;

-- ------------------------------------------------------------
-- Nudges: "share your travel plans", at most once per member per travel day
-- (anyone's nudge counts — the point is the recipient hears it once, not
-- that everyone gets a turn). Readable by members so the board can disable
-- the button; writable only through the RPC, which is what notifies.
-- ------------------------------------------------------------

create table travel_nudges (
  id uuid primary key default gen_random_uuid(),
  experience_id uuid not null references experiences (id) on delete cascade,
  recipient_id uuid not null references profiles (id),
  nudged_by uuid not null references profiles (id),
  travel_date date not null,
  created_at timestamptz not null default now(),
  unique (experience_id, recipient_id, travel_date)
);

alter table travel_nudges enable row level security;

create policy "members see who has been nudged"
  on travel_nudges for select to authenticated
  using (is_experience_member(experience_id));

revoke insert, update, delete on table public.travel_nudges from anon, authenticated;

-- ------------------------------------------------------------
-- Chat linkage: the flight card. Same shape as itinerary_item_id — no FK, no
-- insert-policy constraint; the client resolves the plan through RLS at
-- render, so a deleted OR unshared plan resolves to nothing and the card says
-- so, with no deleted-marker columns needed (unlike the itinerary's, whose
-- modal must say who deleted what — this card has no modal).
-- ------------------------------------------------------------

alter table chat_messages
  add column travel_plan_id uuid;

-- The system line, written server-side so sharing cannot skip it: on sharing
-- a plan (insert-shared, or a later unshare→share flip) chat records the
-- itinerary hookup. F-145's discipline: an edit to the date REWRITES the
-- line in place rather than posting a second one.
create function public.notify_chat_of_travel_plan()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  v_name text;
  v_body text;
begin
  select display_name into v_name from profiles where id = new.user_id;
  v_body := v_name || case when new.kind = 'flight' then '''s flight' else '''s drive' end ||
    ' was added to the itinerary · ' || to_char(new.travel_date, 'FMDy, FMMon FMDD');

  if tg_op = 'INSERT' then
    if new.shared then
      insert into public.chat_messages (experience_id, author_id, body, travel_plan_id)
      values (new.experience_id, null, v_body, new.id);
    end if;
  else
    if new.shared and not old.shared then
      insert into public.chat_messages (experience_id, author_id, body, travel_plan_id)
      values (new.experience_id, null, v_body, new.id);
    elsif new.shared and new.travel_date is distinct from old.travel_date then
      update public.chat_messages
      set body = v_body
      where travel_plan_id = new.id and author_id is null and deleted_at is null;
    end if;
  end if;
  return new;
end;
$$;

revoke execute on function public.notify_chat_of_travel_plan() from public, anon, authenticated;

create trigger on_travel_plan_shared_chat_message
  after insert or update on public.travel_plans
  for each row execute procedure public.notify_chat_of_travel_plan();

-- ------------------------------------------------------------
-- claim_travel_seat / release_travel_seat: the rider mutations.
-- ------------------------------------------------------------

create function public.claim_travel_seat(p_plan_id uuid)
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_plan travel_plans%rowtype;
  v_claimed int;
  v_rider_name text;
  v_experience_name text;
begin
  if v_user is null then
    raise exception 'Not authenticated';
  end if;

  select * into v_plan from travel_plans where id = p_plan_id;
  if v_plan.id is null or not is_experience_member(v_plan.experience_id) then
    raise exception 'No such travel plan';
  end if;
  if v_plan.user_id = v_user then
    raise exception 'You are the driver';
  end if;
  if v_plan.kind <> 'driving' or not v_plan.shared or coalesce(v_plan.seats_offered, 0) = 0 then
    raise exception 'No seats offered on this plan';
  end if;

  -- Counted inside the definer so two riders racing both see honest numbers;
  -- the unique constraint is the final arbiter for the same rider twice.
  select count(*) into v_claimed from travel_seat_claims where plan_id = p_plan_id;
  if v_claimed >= v_plan.seats_offered then
    raise exception 'No seats left';
  end if;

  insert into travel_seat_claims (plan_id, user_id)
  values (p_plan_id, v_user)
  on conflict (plan_id, user_id) do nothing;

  select display_name into v_rider_name from profiles where id = v_user;
  select name into v_experience_name from experiences where id = v_plan.experience_id;

  insert into notifications (experience_id, recipient_id, actor_id, body)
  values (
    v_plan.experience_id,
    v_plan.user_id,
    v_user,
    v_rider_name || ' grabbed a seat with you for ' || v_experience_name
  );
end;
$$;

create function public.release_travel_seat(p_plan_id uuid)
returns void
language plpgsql
security definer set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;
  delete from travel_seat_claims where plan_id = p_plan_id and user_id = auth.uid();
end;
$$;

revoke execute on function public.claim_travel_seat(uuid) from public, anon;
grant execute on function public.claim_travel_seat(uuid) to authenticated;
revoke execute on function public.release_travel_seat(uuid) from public, anon;
grant execute on function public.release_travel_seat(uuid) to authenticated;

-- ------------------------------------------------------------
-- nudge_travel_plans: the once-per-day reminder. The unique constraint is
-- the dedupe; a second nudge the same day reports 'already nudged' so the
-- client can settle its button state rather than guess.
-- ------------------------------------------------------------

create function public.nudge_travel_plans(p_experience_id uuid, p_recipient_id uuid, p_travel_date date)
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_actor_name text;
  v_experience_name text;
begin
  if v_user is null then
    raise exception 'Not authenticated';
  end if;
  if not is_experience_member(p_experience_id) then
    raise exception 'Not a member of this experience';
  end if;
  if not exists (
    select 1 from experience_members
    where experience_id = p_experience_id and user_id = p_recipient_id
  ) then
    raise exception 'Not a member of this experience';
  end if;
  if p_recipient_id = v_user then
    raise exception 'You cannot nudge yourself';
  end if;

  begin
    insert into travel_nudges (experience_id, recipient_id, nudged_by, travel_date)
    values (p_experience_id, p_recipient_id, v_user, p_travel_date);
  exception when unique_violation then
    raise exception 'Already nudged today';
  end;

  select display_name into v_actor_name from profiles where id = v_user;
  select name into v_experience_name from experiences where id = p_experience_id;

  insert into notifications (experience_id, recipient_id, actor_id, body)
  values (
    p_experience_id,
    p_recipient_id,
    v_user,
    v_actor_name || ' asked you to share your travel plans for ' || v_experience_name
  );
end;
$$;

revoke execute on function public.nudge_travel_plans(uuid, uuid, date) from public, anon;
grant execute on function public.nudge_travel_plans(uuid, uuid, date) to authenticated;



-- ============================================================
-- storage sweep (F-266): orphaned objects, and the record of removing them
-- ============================================================
--
-- Storage is not reachable from SQL, so deleting an experience or an account
-- removes rows in one place and files in another; a client that dies between
-- the two leaves files behind. Two things measured on dev shaped the design:
--
--   1. `delete from storage.objects` is BLOCKED by the platform
--      (storage.protect_delete: "Use the Storage API instead"), so a SQL-only
--      sweeper is impossible, not merely wrong.
--   2. An orphan is undeletable by any CLIENT — "uploader can delete their
--      media file" authorizes on a public.media row matching the path, which an
--      orphan by definition lacks, and remove() answers success while deleting
--      nothing. Only the service role can remove one.
--
-- Hence an Edge Function (supabase/functions/storage-sweep) holding the
-- service-role key, invoked by pg_cron. The schedule itself is NOT mirrored
-- here: it is per-project state created by the migration and reads its URL and
-- key from vault, so that production cannot end up calling dev's function.

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- 2. What each run did.
--
--    Without this the only record is Edge Function logs, which have a short
--    retention on the free plan — and a process that deletes files while nobody
--    can audit it is a process nobody should trust. Note `deleted` and
--    `candidates` are separate: a run that found 80 candidates and deleted 0 is
--    the cap refusing to act, and that distinction is the whole alarm.
create table public.storage_sweep_runs (
  id uuid primary key default gen_random_uuid(),
  ran_at timestamptz not null default now(),
  bucket text not null,
  candidates int not null,
  deleted int not null,
  -- Null on a clean run; set when the run declined to act, so the reason
  -- survives past the log retention that would otherwise hold it.
  refused_reason text,
  constraint storage_sweep_runs_counts_sane check (candidates >= 0 and deleted >= 0 and deleted <= candidates)
);

-- RLS on, and ZERO policies — the deleted_comments pattern. PostgREST serves
-- this to nobody; it is readable through the dashboard or a service-role key,
-- neither of which the app holds.
alter table public.storage_sweep_runs enable row level security;

-- RLS with no policies is one spelling; this is the second (F-276). A restore
-- re-CREATEs the table, Supabase's default privileges grant ALL on it to the
-- client roles, and pg_dump's ACL output is purely additive — so only a
-- *declared* revoke is re-applied (F-215). Without this line the table comes
-- back from a backup readable-if-a-policy-ever-appears, and a signed-in client
-- gets an empty success where it should get 42501.
revoke select, insert, update, delete on table public.storage_sweep_runs from anon, authenticated;

create index storage_sweep_runs_ran_at_idx on public.storage_sweep_runs (ran_at desc);

-- F-169: the dead-man's switch for backups.
--
-- The nightly backup runs on one machine, unattended (a Windows scheduled
-- task; scripts/setup-backup-task.ps1). An automated backup that silently
-- stops is worse than a manual one you know you are skipping — the same
-- argument setup-uptimerobot.mjs makes about monitors that watch in silence —
-- so every VERIFIED dump records one row here, and uptime.yml alerts when the
-- newest row is older than 48 hours. The alarm is the ABSENCE of a write:
-- a dead machine, a dead task, a wrong password and a broken script all look
-- identical from here, which is exactly what makes the check honest.
--
-- Written by the backup script over a direct postgres connection (it already
-- holds the database password it dumps with), so no client role can insert:
-- RLS is enabled with zero policies and the privileges are revoked outright —
-- the F-276 pattern, declared rather than implied so a restore re-granting
-- ALL is visibly wrong against schema.sql.
create table backup_runs (
  id uuid primary key default gen_random_uuid(),
  ran_at timestamptz not null default now(),
  dump_bytes bigint not null,
  toc_entries integer not null,
  total_rows integer not null,
  -- The offsite (encrypted, OneDrive-synced) copy is a separate step that can
  -- be skipped — no passphrase on the machine, gpg missing — without the local
  -- dump failing. Recorded so "backups are fresh" and "the SECOND copy is
  -- fresh" stay distinguishable; the freshness RPC below deliberately reads
  -- only ran_at.
  offsite boolean not null default false
);

alter table backup_runs enable row level security;

revoke select, insert, update, delete on table public.backup_runs from anon, authenticated;

-- The read side of the switch. Executable by ANON, which needs saying out
-- loud: this is the SECOND deliberate exception to the no-anon-EXECUTE rule,
-- after recent_client_report_count(), granted for the same single caller —
-- uptime.yml, which holds only the publishable key (F-178: real credentials
-- do not go into CI). What it discloses is one integer: how stale the newest
-- backup is. It reveals that backups exist and roughly when one last ran —
-- accepted in audit/ACCEPTED.md alongside the client-reports entry.
--
-- An EMPTY table answers 999999 rather than null, deliberately: "no backup
-- has ever been recorded" must read as maximally stale, not as a null the
-- caller might coalesce into silence. This fires between the migration
-- landing and the first recorded run — which is why the rollout takes a
-- backup immediately after pushing.
create function public.hours_since_last_backup()
returns integer
language sql
security definer set search_path = public
stable
as $$
  select coalesce(floor(extract(epoch from (now() - max(ran_at))) / 3600)::integer, 999999)
  from backup_runs;
$$;

revoke execute on function public.hours_since_last_backup() from public;
grant execute on function public.hours_since_last_backup() to anon, authenticated;

-- F-170: something finally ENFORCES migration parity.
--
-- The live half of F-170 has been closed for weeks; what stayed open is the
-- structural half, in the finding's own words: "nothing *enforces* parity, the
-- client deploys itself from `main` while migrations go by hand, and every
-- migration is forward-only."
--
-- `db:check-parity` measures it correctly and cannot run unattended, because it
-- needs both database passwords (F-178's wall). Twice this week the drift was
-- real and was visible only because somebody ran the command by hand.
--
-- ## Why an anon-executable function rather than DB passwords in CI
--
-- The obvious fix is a GitHub secret and a scheduled `db:check-parity`. That
-- puts a full-access production database password into Actions, where a
-- compromised workflow or a malicious dependency script would reach it — the
-- exact class this repo has spent real effort avoiding (`--ignore-scripts`,
-- `persist-credentials: false`, the move off legacy JWT keys, all of F-191).
--
-- So this follows the pattern the repo already chose three times for the same
-- problem: a `security definer` function returning a COUNT, executable by anon,
-- read by `uptime.yml` with the publishable key that already ships in the
-- client bundle. `recent_client_report_count`, `hours_since_last_backup` and
-- `stalled_push_count` are the first three; this is the **FOURTH deliberate
-- anon-EXECUTE exception**, and it has an `ACCEPTED.md` entry with a scope line
-- like the others.
--
-- ## Why it takes the versions rather than listing them
--
-- The caller passes the versions it already holds and gets back two counts. It
-- never enumerates anything, so an anonymous caller learns strictly less than
-- "how many migrations exist" — only how a list they already had compares.
--
--   missing  the caller's versions this database has NOT applied. Production
--            behind the repo: the dangerous direction, because the client that
--            needs them may already be deployed from `main`.
--   unknown  versions applied here that the caller did not name. SQL applied by
--            hand — the F-176/F-177 shape, which `db:status` cannot see either,
--            and which cost real time to diagnose when it happened.
--
-- The cap is not decoration. This is anon-callable, and the comparison is
-- O(caller's list x applied), so an unbounded array is a cheap way to burn
-- database CPU — F-296/F-173's lesson applied before it is needed rather than
-- after.

create function public.migration_gap(p_versions text[])
returns json
language plpgsql
security definer set search_path = public
stable
as $$
declare
  v_count integer := coalesce(array_length(p_versions, 1), 0);
begin
  if v_count > 1000 then
    raise exception 'too many versions (% supplied, 1000 max)', v_count;
  end if;

  return json_build_object(
    'missing', (
      select count(*)::integer
      from unnest(p_versions) as supplied(version)
      where not exists (
        select 1
        from supabase_migrations.schema_migrations applied
        where applied.version = supplied.version
      )
    ),
    'unknown', (
      select count(*)::integer
      from supabase_migrations.schema_migrations applied
      where not (applied.version = any (p_versions))
    )
  );
end;
$$;

revoke execute on function public.migration_gap(text[]) from public;
grant execute on function public.migration_gap(text[]) to anon, authenticated;

-- Push pipeline liveness alarm (F-300). push_notification_webhook FAILS OPEN,
-- so a broken vault/VAPID config writes ZERO push_send_runs rows and an
-- error-count alarm would never see it. The tell is a SETTLED, non-throttled
-- notification with no push_send_runs row (the sender records one on every
-- path). Excludes in-flight (younger than grace) and F-296-throttled
-- burst-follows. uptime.yml reads this against production and fails at >= 3 in
-- 24h. THIRD anon-EXECUTE exception (single integer, no user data).
create function public.stalled_push_count(p_hours integer default 24, p_grace_minutes integer default 10)
returns integer
language sql
security definer set search_path = public
stable
as $$
  select count(*)::integer
  from notifications n
  where n.created_at >= now() - make_interval(hours => p_hours)
    and n.created_at <= now() - make_interval(mins => p_grace_minutes)
    and not exists (
      select 1 from push_send_runs r where r.notification_id = n.id
    )
    and not (
      n.actor_id is not null
      and exists (
        select 1 from notifications m
        where m.recipient_id = n.recipient_id
          and m.actor_id     = n.actor_id
          and m.id <> n.id
          and m.created_at <  n.created_at
          and m.created_at >= n.created_at - interval '10 seconds'
      )
    );
$$;

revoke execute on function public.stalled_push_count(integer, integer) from public;
grant execute on function public.stalled_push_count(integer, integer) to anon, authenticated;

-- 3. Detection.
--
--    In SQL because that is where the join lives, and exposed as an RPC because
--    a service-role client cannot run arbitrary SQL — it speaks PostgREST like
--    everything else.
--
--    Matching BOTH storage_path and thumb_path is load-bearing: a photo is two
--    objects, and keying on storage_path alone would classify every thumbnail
--    in the bucket as an orphan and hand the sweeper the entire library. The
--    same reasoning is already written into the "uploader can delete their
--    media file" storage policy, which matches both for the same reason.
create function public.orphaned_media_objects(p_grace_hours int)
returns table (name text)
language sql
security definer set search_path = public
stable
as $$
  select o.name
  from storage.objects o
  where o.bucket_id = 'media'
    -- The grace period: uploadPhotos writes objects first and inserts rows in
    -- one batch at the end, so a young object with no row is a live upload,
    -- not an orphan.
    and o.created_at < now() - make_interval(hours => p_grace_hours)
    and not exists (
      select 1 from public.media m
      where m.storage_path = o.name
         or m.thumb_path = o.name
    )
  order by o.created_at;
$$;

-- Nobody but the sweeper. This function reads across every experience's
-- storage, which is a listing no member is entitled to — anon and
-- authenticated are refused, and service_role is the only grantee.
revoke execute on function public.orphaned_media_objects(int) from public, anon, authenticated;
grant execute on function public.orphaned_media_objects(int) to service_role;

-- ============================================================
-- Storage metering (F-258)
-- ============================================================
--
-- Nothing counted stored bytes at any grain before this: no byte column on any
-- table, nothing aggregating storage.objects, no RPC reporting usage. You
-- cannot price, cap, warn about or enforce what you cannot count.
--
-- All three are security definer for orphaned_media_objects' reason — clients
-- cannot read storage.objects at all — and EVERY column is qualified. The one
-- time this repo left `name` unqualified in a storage-related policy it
-- resolved to experiences.name and the policy silently granted nothing.

-- One trip's usage. The bucket names objects `<experience_id>/<uuid>.<ext>`,
-- so the first path segment IS the experience id — the same fact the storage
-- policies authorise on, not an assumption about layout.
--
-- Membership is checked INSIDE the function: a definer function never passes
-- through an RLS policy, so this predicate is the entire boundary (F-193).
-- Without it any signed-in user could size any trip in the app.
create function public.experience_storage_bytes(p_experience_id uuid)
returns bigint
language plpgsql
security definer set search_path = public
stable
as $$
begin
  if not is_experience_member(p_experience_id) then
    raise exception 'Not a member of that experience';
  end if;

  return coalesce((
    select sum((o.metadata->>'size')::bigint)
    from storage.objects o
    where o.bucket_id = 'media'
      and (storage.foldername(o.name))[1] = p_experience_id::text
  ), 0);
end;
$$;

revoke execute on function public.experience_storage_bytes(uuid) from public, anon;
grant execute on function public.experience_storage_bytes(uuid) to authenticated;

-- The project total. A listing no member is entitled to — the operator's view
-- of the quota — so service_role only, exactly like orphaned_media_objects.
create function public.project_storage_bytes()
returns table (bucket text, objects bigint, bytes bigint)
language sql
security definer set search_path = public
stable
as $$
  select o.bucket_id::text,
         count(*)::bigint,
         coalesce(sum((o.metadata->>'size')::bigint), 0)::bigint
  from storage.objects o
  group by o.bucket_id
  order by o.bucket_id;
$$;

revoke execute on function public.project_storage_bytes() from public, anon, authenticated;
grant execute on function public.project_storage_bytes() to service_role;

-- Which trip the quota is going to — the question that follows the total.
create function public.experience_storage_report()
returns table (experience_id uuid, experience_name text, objects bigint, bytes bigint)
language sql
security definer set search_path = public
stable
as $$
  select (storage.foldername(o.name))[1]::uuid,
         e.name,
         count(*)::bigint,
         coalesce(sum((o.metadata->>'size')::bigint), 0)::bigint
  from storage.objects o
  -- left join, not inner: a folder whose experience is gone is exactly the
  -- case worth seeing in a usage report, and an inner join would hide it.
  left join public.experiences e
    on e.id = (storage.foldername(o.name))[1]::uuid
  where o.bucket_id = 'media'
  group by 1, 2
  order by 4 desc;
$$;

revoke execute on function public.experience_storage_report() from public, anon, authenticated;
grant execute on function public.experience_storage_report() to service_role;

-- preview_experience_invite (F-245): what an invite link tells a stranger
-- before they have an account.
--
-- An anon-executable function, one of the deliberate few (F-195 tracks the set), and
-- it is safe for a reason worth stating rather than re-deriving: the token is
-- 128 bits, so guessing is not a threat model, and anyone holding a valid one
-- can already join and read the whole experience. A trip name and an inviter's
-- display name are strictly LESS than the link already grants.
--
-- Never first_name/last_name — F-235 kept those out of the profiles select
-- grant, and a definer function is exactly how that would get quietly undone.

create function public.preview_experience_invite(p_token text)
returns table (status text, experience_name text, inviter_name text, member_count int)
language plpgsql
security definer set search_path = public
as $$
declare
  v_invite experience_invites%rowtype;
begin
  select * into v_invite from experience_invites where token = p_token;

  if not found then
    perform bump_funnel_counter('invite_preview_invalid');
    return query select 'invalid'::text, null::text, null::text, null::int;
    return;
  end if;

  if v_invite.expires_at <= now() then
    perform bump_funnel_counter('invite_preview_expired');
    return query select 'expired'::text, null::text, null::text, null::int;
    return;
  end if;

  perform bump_funnel_counter('invite_preview_valid');

  return query
  select
    'valid'::text,
    e.name,
    p.display_name,
    (select count(*)::int from experience_members em where em.experience_id = e.id)
  from experiences e
  join profiles p on p.id = v_invite.created_by
  where e.id = v_invite.experience_id;
end;
$$;

-- Explicit in BOTH directions. A function defaults to EXECUTE for PUBLIC, and
-- relying on that default is precisely what F-057 was: eight definer functions
-- reachable by anon because nobody had said otherwise.
revoke execute on function public.preview_experience_invite(text) from public;
grant execute on function public.preview_experience_invite(text) to anon, authenticated;

-- ============================================================
-- funnel counters (F-247): how the invite loop performs, with nothing
-- personal in it
-- ============================================================
--
-- No user id, no session, no IP, no experience id, and not even a row per
-- event — a daily tally per event name and nothing else. There is nothing to
-- correlate because there is nothing to correlate WITH. This is not anonymised
-- data; it is data that was never personal, which is what lets
-- privacy.component.html describe it honestly alongside "no third-party
-- analytics, no advertising, no tracking cookies".

create table public.funnel_counters (
  day date not null default current_date,
  event text not null,
  count int not null default 0,
  primary key (day, event),
  -- A CLOSED vocabulary, because the real failure mode of a metrics system is a
  -- typo creating a counter nobody reads — which looks exactly like "the thing
  -- never happened". Adding an event means adding it here, on purpose.
  constraint funnel_counters_event_known check (
    event in (
      'invite_preview_valid',
      'invite_preview_expired',
      'invite_preview_invalid',
      'invite_join',
      -- Demo mode (2026-08-27): one bump per demo start, the number that says
      -- how much egress the portfolio is buying before the bill does.
      'demo_start'
    )
  ),
  constraint funnel_counters_count_sane check (count >= 0)
);

-- RLS on, ZERO policies — the deleted_comments / storage_sweep_runs pattern.
-- PostgREST serves this to nobody; it is read through the database (npm run
-- funnel) or the dashboard. Nothing in the app ever reads it, so nothing in the
-- app can leak it.
alter table public.funnel_counters enable row level security;

-- RLS with no policies is one spelling; this is the second (F-276). A restore
-- re-CREATEs the table, Supabase's default privileges grant ALL on it to the
-- client roles, and pg_dump's ACL output is purely additive — so only a
-- *declared* revoke is re-applied (F-215). Without this line the table comes
-- back from a backup readable-if-a-policy-ever-appears, and a signed-in client
-- gets an empty success where it should get 42501.
revoke select, insert, update, delete on table public.funnel_counters from anon, authenticated;

-- Called only from the definer functions below, never from a client.
--
-- That is what makes the counts unspammable: inflating one requires the ability
-- to call the real RPC, which is already the thing being counted. Revoked from
-- every client role rather than merely undocumented — F-057 was eight definer
-- functions reachable by anon because nobody had said otherwise.
create function public.bump_funnel_counter(p_event text)
returns void
language sql
security definer set search_path = public
as $$
  insert into funnel_counters (day, event, count)
  values (current_date, p_event, 1)
  on conflict (day, event) do update set count = funnel_counters.count + 1;
$$;

revoke execute on function public.bump_funnel_counter(text) from public, anon, authenticated;

-- ============================================================================
-- Indexes
-- ============================================================================
--
-- Added 2026-08-04 (F-151). Before this the schema had *zero* secondary
-- indexes: every experience-scoped query was a sequential scan, and Postgres
-- does not index foreign keys automatically.
--
-- The gap stayed invisible for a reason worth remembering — the hottest path is
-- covered by accident. is_experience_member() reads experience_members, whose
-- unique (experience_id, user_id) happens to index the lookup column, so RLS
-- felt fine while everything it guarded was scanning.
--
-- Two distinct arguments below, and they should not be collapsed:
--   read paths      — one index per measured client query, column order
--                     matching the filter-then-sort the query issues
--   delete paths    — cascade/set-null FKs, where an unindexed child makes the
--                     *parent* delete scan the child table
--
-- Note for future additions: plain CREATE INDEX only. The Supabase CLI runs
-- migrations in a transaction and CONCURRENTLY cannot. An index on a large hot
-- table needs its own migration, outside a transaction.

-- Read paths -----------------------------------------------------------------

-- .eq('experience_id').order('created_at'), plus the realtime publication
-- filter experience_id=eq.<id>, evaluated per change. Fastest-growing table.
create index chat_messages_experience_created_idx
  on chat_messages (experience_id, created_at);

-- .eq('experience_id').eq('media_type','photo').order('created_at')
create index media_experience_type_created_idx
  on media (experience_id, media_type, created_at);

-- .eq('experience_id').order('sort_at').lt('sort_at', cursor) — the timeline's
-- real shape since capture time started deciding the order.
create index media_experience_sort_idx
  on media (experience_id, sort_at desc);

-- .eq('media_id').order('created_at'); also covers the media_id cascade.
create index comments_media_created_idx on comments (media_id, created_at);

-- .eq('experience_id').order('expense_date')
create index expenses_experience_date_idx on expenses (experience_id, expense_date);

-- .eq('experience_id'), no client-side sort.
create index itinerary_items_experience_idx on itinerary_items (experience_id);
create index ideas_experience_idx on ideas (experience_id);
create index experience_invites_experience_idx on experience_invites (experience_id);

-- The unique (experience_id, invitee_id) constraint's index covers
-- experience_id lookups; invitee_id gets its own for the dashboard's
-- "my invitations" query. invited_by stays unindexed with the other
-- no-action profile FKs (see the F-162 note below).
create index experience_member_invites_invitee_idx on experience_member_invites (invitee_id);

-- Read as .or(user_id_1.eq.<me>, user_id_2.eq.<me>). The composite unique
-- indexes the left column only, so half of every friend lookup scanned.
create index friendships_user2_idx on friendships (user_id_2);

-- Account deletion queries blocked_id; the composite PK indexes only the
-- leading column — friendships_user2_idx's lesson, applied on day one.
create index user_blocks_blocked_idx on user_blocks (blocked_id);

-- F-151 skipped reactions, correctly: nothing queried the table. The photo page
-- reads them by media_id on every open as of F-141.
create index reactions_media_idx on reactions (media_id);

-- Delete paths ---------------------------------------------------------------

-- cascade from experiences. comments carries experience_id as well as media_id,
-- and only the latter is covered by a read-path index above.
create index comments_experience_idx on comments (experience_id);

-- set null from ideas. Deleting an idea is a live user action.
create index itinerary_items_source_idea_idx on itinerary_items (source_idea_id);
-- F-289: one itinerary item per idea. Nothing refused a second promotion, and
-- the window is not a race — IdeasStore reads the itinerary signal, which
-- refreshes on tab entry, so it is "B has not re-entered the tab since A
-- promoted it": minutes wide. Two members promoting the same idea produced a
-- duplicate calendar event, and deleting the one the "already scheduled" link
-- pointed at left the other behind with the idea still reading as scheduled.
-- Partial because source_idea_id is null for every directly-created event; a
-- plain unique index would permit exactly one of those in the whole table.
create unique index itinerary_items_one_per_idea on itinerary_items (source_idea_id) where source_idea_id is not null;

-- set null from experiences. The deletion trigger writes notifications rows, so
-- experience deletion touches this table today.
create index notifications_experience_idx on notifications (experience_id);

-- cascade from profiles, both columns. Without these an account deletion would
-- sequentially scan the comment archive.
create index deleted_comments_author_idx on deleted_comments (author_id);
create index deleted_comments_deleted_by_idx on deleted_comments (deleted_by);

-- cascade from profiles (user_id, removed_by); the primary key covers the
-- experience cascade and the join-path lookup. Same reasoning as
-- deleted_comments above.
create index experience_member_removals_user_idx on experience_member_removals (user_id);
create index experience_member_removals_removed_by_idx on experience_member_removals (removed_by);

-- Notifications are read by the in-app list, the unread badge and push
-- delivery (F-143 shipped 2026-08-05); recipient_id is what every one of them
-- filters on, and recipient_id is
-- the only column any future query would filter on. Recorded so the gap does
-- not silently return when that UI lands.
create index notifications_recipient_idx on notifications (recipient_id);

-- Deliberately NOT indexed: the ~18 no-action FKs to profiles (created_by,
-- author_id, paid_by, uploaded_by, suggested_by, invited_by, …). They are
-- restrict-by-omission (F-162) and would only matter if a profiles row were
-- ever genuinely DELETED. Account deletion shipped 2026-08-10 (F-243) and does
-- not delete it — it scrubs the row in place and removes only the auth.users
-- record — so these FKs still never fire and the indexes are still not worth
-- their write cost. The conclusion is unchanged; the reason is not the one
-- originally written here (F-320). Revisit only if a real profile delete path
-- appears.

-- ============================================================
-- content_reports (F-271)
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

revoke execute on function public.notify_creator_of_report() from public, anon, authenticated;

create trigger content_reports_notify_creator
  after insert on content_reports
  for each row execute function public.notify_creator_of_report();

-- ============================================================================
-- Demo mode (added 2026-08-27): a shared, fixed, READ-ONLY account (MZ-41)
-- ============================================================================
--
-- A portfolio visitor clicks "Demo the app" and is signed in AS a fictional
-- person with fictional friends and seeded trips — a real session, real reads,
-- not one write. The account is shared by every visitor at once, so the
-- boundary is the database: "a rule enforced only in TypeScript is not
-- enforced" (audit/AUDITOR-CONVENTIONS.md).
--
-- Why a TRIGGER and not a policy clause: every write RPC is `security definer`,
-- and a definer function never passes through a policy (F-193). A BEFORE
-- INSERT/UPDATE/DELETE trigger fires INSIDE those functions too, so one function
-- attached to every table is the whole boundary. Two functions reach past it and
-- carry their own check: delete_my_account (auth.users) and record_receipt_scan
-- (runs as service role on the demo user's behalf). Storage has no trigger, so
-- its six write policies say `not public.is_demo_user()` themselves.
--
-- Who is exempt: the service role and pg_cron have no auth.uid(), so the seeder
-- (scripts/demo-seed.mjs), the sweeper and backups pass. The GUC
-- `trippy.demo_seeding = 'on'` is a second bypass for a future SQL-side refresh
-- job; the uid check is the boundary, the GUC a convenience, and nobody should
-- reorder them. client_reports is the one table WITHOUT the trigger: anon may
-- insert there already, and a demo visitor's browser errors are worth having.
--
-- Not a column on profiles: profiles is readable by every signed-in user
-- (audit/ACCEPTED.md), whose acceptance says to revisit when it gains a column
-- that is not display-facing.
--
-- Guarded by scripts/demo-write-boundary.test.mjs, which derives the table list
-- from this file and fails when one lacks the trigger.

create table public.demo_accounts (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  role text not null,
  created_at timestamptz not null default now(),
  constraint demo_accounts_role_known check (role in ('protagonist', 'cast'))
);

-- Exactly one person the visitor becomes, per project.
create unique index demo_accounts_one_protagonist
  on public.demo_accounts (role)
  where role = 'protagonist';

-- RLS on, ZERO policies, and the revoke declared so a restore cannot re-grant
-- Supabase's defaults (F-215). Written only by the seeder.
alter table public.demo_accounts enable row level security;
revoke select, insert, update, delete on table public.demo_accounts from anon, authenticated;

-- The one read the client makes: "am I the demo?". Any signed-in user may ask
-- about any uid — demo accounts are meant to be identifiable.
create function public.is_demo_user(p_user_id uuid default auth.uid())
returns boolean
language sql
stable
security definer set search_path = ''
as $$
  select exists (select 1 from public.demo_accounts d where d.user_id = p_user_id);
$$;

revoke execute on function public.is_demo_user(uuid) from public, anon;
grant execute on function public.is_demo_user(uuid) to authenticated;

-- P0001 with the literal message `demo_read_only`: describeRpcWriteError
-- surfaces raised-exception text verbatim, so the sentence reaches the user
-- even where the client's own interceptor is bypassed.
create function public.deny_demo_writes()
returns trigger
language plpgsql
security definer set search_path = ''
as $$
begin
  if coalesce(current_setting('trippy.demo_seeding', true), '') = 'on' then
    return coalesce(new, old);
  end if;
  if auth.uid() is not null and public.is_demo_user(auth.uid()) then
    raise exception 'demo_read_only'
      using errcode = 'P0001',
            hint = 'The demo account cannot change anything. Create an account to do this.';
  end if;
  return coalesce(new, old);
end;
$$;

revoke execute on function public.deny_demo_writes() from public, anon, authenticated;

create trigger deny_demo_writes before insert or update or delete on public.profiles for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.experiences for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.experience_members for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.experience_invites for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.media for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.comments for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.deleted_comments for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.reactions for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.expenses for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.expense_splits for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.chat_messages for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.ideas for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.idea_votes for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.itinerary_items for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.itinerary_item_attendees for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.notifications for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.device_push_tokens for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.push_send_runs for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.client_requirements for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.receipt_scans for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.shopping_lists for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.shopping_items for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.friendships for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.user_blocks for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.experience_member_invites for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.experience_member_removals for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.deleted_chat_messages for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.chat_message_reactions for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.itinerary_feed_tokens for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.travel_plans for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.travel_seat_claims for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.travel_nudges for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.storage_sweep_runs for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.backup_runs for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.funnel_counters for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.content_reports for each row execute procedure public.deny_demo_writes();
create trigger deny_demo_writes before insert or update or delete on public.demo_accounts for each row execute procedure public.deny_demo_writes();

-- Counting demo starts, and capping them. The funnel already counts invite
-- events by day with no identifiers (audit/ACCEPTED.md); `demo_start` is the
-- same shape. The ceiling is not about money — a start is one generateLink, no
-- email — but about abuse volume against the function and GoTrue; the
-- demo-session Edge Function fails closed on any verdict but 'ok'.
create function public.record_demo_start()
returns text
language plpgsql
security definer set search_path = ''
as $$
declare
  max_per_day constant int := 2000;
  v_today int;
begin
  perform pg_advisory_xact_lock(hashtext('demo_start_meter'));

  select fc.count into v_today
    from public.funnel_counters fc
    where fc.day = current_date and fc.event = 'demo_start';
  if coalesce(v_today, 0) >= max_per_day then
    return 'limited';
  end if;

  perform public.bump_funnel_counter('demo_start');
  return 'ok';
end;
$$;

revoke execute on function public.record_demo_start() from public, anon, authenticated;
grant execute on function public.record_demo_start() to service_role;
