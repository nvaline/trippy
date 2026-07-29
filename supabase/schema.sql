-- trippy MVP schema
-- Paste into the Supabase SQL editor for a new project, or apply via `supabase db push`
-- once the Supabase CLI is linked to a project.

-- ============================================================
-- profiles (mirrors auth.users, holds app-specific profile data)
-- ============================================================
create table profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null,
  avatar_url text,
  venmo_handle text,
  cashapp_handle text,
  paypal_handle text,
  created_at timestamptz not null default now()
);

-- ============================================================
-- experiences
-- ============================================================
create table experiences (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text,
  cover_photo_url text,
  location text,
  start_date date,
  end_date date,
  created_by uuid not null references profiles (id),
  created_at timestamptz not null default now()
);

create table experience_members (
  id uuid primary key default gen_random_uuid(),
  experience_id uuid not null references experiences (id) on delete cascade,
  user_id uuid not null references profiles (id),
  role text not null default 'member' check (role in ('owner', 'admin', 'member')),
  joined_at timestamptz not null default now(),
  unique (experience_id, user_id)
);

create table experience_invites (
  id uuid primary key default gen_random_uuid(),
  experience_id uuid not null references experiences (id) on delete cascade,
  token text not null unique default encode(gen_random_bytes(16), 'hex'),
  created_by uuid not null references profiles (id),
  expires_at timestamptz,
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
  media_type text not null check (media_type in ('photo', 'video')),
  caption text,
  taken_at timestamptz,
  created_at timestamptz not null default now()
);

create table comments (
  id uuid primary key default gen_random_uuid(),
  experience_id uuid not null references experiences (id) on delete cascade,
  media_id uuid references media (id) on delete cascade,
  author_id uuid not null references profiles (id),
  body text not null,
  created_at timestamptz not null default now()
);

create table reactions (
  id uuid primary key default gen_random_uuid(),
  media_id uuid not null references media (id) on delete cascade,
  user_id uuid not null references profiles (id),
  emoji text not null,
  created_at timestamptz not null default now(),
  unique (media_id, user_id, emoji)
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
  created_at timestamptz not null default now()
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
-- documents
-- ============================================================
create table documents (
  id uuid primary key default gen_random_uuid(),
  experience_id uuid not null references experiences (id) on delete cascade,
  uploaded_by uuid not null references profiles (id),
  storage_path text not null,
  file_name text not null,
  created_at timestamptz not null default now()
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
alter table reactions enable row level security;
alter table expenses enable row level security;
alter table expense_splits enable row level security;
alter table documents enable row level security;

create function is_experience_member(target_experience_id uuid)
returns boolean
language sql
security definer
stable
as $$
  select exists (
    select 1 from experience_members
    where experience_id = target_experience_id
      and user_id = auth.uid()
  );
$$;

-- profiles: readable by anyone authenticated (needed to show names/avatars
-- across shared experiences); writable only by the owning user.
create policy "profiles are readable by authenticated users"
  on profiles for select to authenticated using (true);
create policy "users manage their own profile"
  on profiles for update to authenticated using (id = auth.uid());
create policy "users insert their own profile"
  on profiles for insert to authenticated with check (id = auth.uid());

-- experiences: members can read; any authenticated user can create
-- (they become the owner via a trigger or app-side insert into experience_members).
create policy "members can view experiences"
  on experiences for select to authenticated
  using (is_experience_member(id));
create policy "authenticated users can create experiences"
  on experiences for insert to authenticated with check (created_by = auth.uid());
create policy "owners/admins can update experiences"
  on experiences for update to authenticated
  using (exists (
    select 1 from experience_members
    where experience_id = id and user_id = auth.uid() and role in ('owner', 'admin')
  ));

-- experience_members: members can view the roster; owners/admins can manage it.
create policy "members can view roster"
  on experience_members for select to authenticated
  using (is_experience_member(experience_id));
create policy "owners/admins can manage members"
  on experience_members for all to authenticated
  using (exists (
    select 1 from experience_members m
    where m.experience_id = experience_members.experience_id
      and m.user_id = auth.uid() and m.role in ('owner', 'admin')
  ));

-- experience_invites: members can view/create invites for their experience.
create policy "members manage invites"
  on experience_invites for all to authenticated
  using (is_experience_member(experience_id));

-- media, comments, reactions, expenses, expense_splits, documents:
-- standard "members can read/write" pattern.
create policy "members can view media" on media for select to authenticated
  using (is_experience_member(experience_id));
create policy "members can upload media" on media for insert to authenticated
  with check (is_experience_member(experience_id) and uploaded_by = auth.uid());

create policy "members can view comments" on comments for select to authenticated
  using (is_experience_member(experience_id));
create policy "members can add comments" on comments for insert to authenticated
  with check (is_experience_member(experience_id) and author_id = auth.uid());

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

create policy "members can view expenses" on expenses for select to authenticated
  using (is_experience_member(experience_id));
create policy "members can add expenses" on expenses for insert to authenticated
  with check (is_experience_member(experience_id) and paid_by = auth.uid());

create policy "members can view splits" on expense_splits for select to authenticated
  using (exists (
    select 1 from expenses where expenses.id = expense_splits.expense_id
    and is_experience_member(expenses.experience_id)
  ));
create policy "members involved can update split payment status" on expense_splits
  for update to authenticated
  using (user_id = auth.uid() or exists (
    select 1 from expenses where expenses.id = expense_splits.expense_id
    and expenses.paid_by = auth.uid()
  ));

create policy "members can view documents" on documents for select to authenticated
  using (is_experience_member(experience_id));
create policy "members can upload documents" on documents for insert to authenticated
  with check (is_experience_member(experience_id) and uploaded_by = auth.uid());
