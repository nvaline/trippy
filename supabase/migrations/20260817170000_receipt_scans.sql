-- Receipt-scan rate limiting (AI receipt scanning).
--
-- Every scan is a PAID OpenAI vision call reachable by any signed-in user, so
-- unbounded it is a cost-DoS on the owner's bill (the F-296 / F-173 lesson
-- applied in advance). This table is the meter: the receipt-scan Edge Function
-- (service role) prunes a caller's rows older than the window, counts what
-- remains, refuses past the limit, and records the scan otherwise. No image and
-- nothing a user typed is stored — only that a scan happened, and when.
--
-- RLS on, ZERO policies, client verbs revoked (F-276's double spelling): only
-- the definer/service-role path touches it, and a restore re-grants ALL so the
-- declared revoke is what brings the lock-down back (F-215).
create table receipt_scans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles (id) on delete cascade,
  scanned_at timestamptz not null default now()
);

alter table receipt_scans enable row level security;
revoke select, insert, update, delete on table public.receipt_scans from anon, authenticated;

-- The rate-limit query filters by (user_id, scanned_at); the prune deletes by
-- the same.
create index receipt_scans_user_time_idx on receipt_scans (user_id, scanned_at desc);
