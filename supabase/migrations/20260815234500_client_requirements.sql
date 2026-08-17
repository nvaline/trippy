-- The version lever (store roadmap AS-23 / WP-A5): a minimum client build per
-- store platform, read at launch by native builds.
--
-- Why it exists BEFORE any store build: a bundled native client lives for
-- weeks against a forward-only-migrating schema, so F-181's stale-CHUNK
-- problem transposes into a stale-CLIENT one. This lever is how a breaking
-- migration gets a runway — raise the floor, wait out the fleet, then land the
-- change — and it must ship in build 1 or the first breaking migration has no
-- brake. The web client is unaffected (it always deploys with the database);
-- only native builds ever read this.

create table client_requirements (
  platform text primary key,
  -- The lowest native build number allowed to run. Compared against the build
  -- baked into the shipped binary; a client below it is sent to the store.
  min_build int not null default 0,
  updated_at timestamptz not null default now(),
  constraint client_requirements_platform_known check (platform in ('ios', 'android'))
);

-- Both rows exist from day one, floor 0 (no gate yet). The rows are seeded so
-- the boot check reads a value rather than handling absence, and raising a
-- floor is always an UPDATE by a later migration — never a runtime insert.
-- android is seeded now though the TWA needs no lever (the site IS the client,
-- F-181 covers it); the row costs nothing and spares a migration if
-- Capacitor-Android ever arrives.
insert into client_requirements (platform, min_build) values ('ios', 0), ('android', 0);

-- Readable by everyone, signed in or NOT: the forced-upgrade screen must
-- render before sign-in, and a minimum client build is public information by
-- nature — it is baked into every shipped binary. Writes revoked from both
-- client roles (F-276's double spelling): the value changes only by migration,
-- so raising the floor is itself an audited, versioned act, never a runtime
-- call. The declared revoke also survives a restore (F-215).
alter table client_requirements enable row level security;

create policy "anyone may read the client version floor" on client_requirements for select
  to anon, authenticated using (true);

revoke insert, update, delete on table public.client_requirements from anon, authenticated;
