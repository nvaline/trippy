-- Dev seed data.
--
-- Apply with:  npm run db:link:dev && npm run db:seed
-- Preview with: npm run db:seed:dry  (never `npm run db:seed -- --dry-run` —
-- npm swallows the flag; since F-058 the wrapper refuses with exit 1 rather
-- than seeding for real, but it is still not a dry run. See CLAUDE.md.)
--
-- AFTER EDITING THIS FILE, db:seed will NOT re-run it. The CLI records a hash
-- per seed file in the remote's supabase_migrations.seed_files and executes
-- only files it has never recorded — an edited file gets a silent
-- "hash update" and its SQL never runs (discovered 2026-08-03: an edit
-- appeared to apply, said "Finished", and did nothing). To actually re-seed
-- after an edit, first clear the hash in the DEV project's SQL editor:
--
--   delete from supabase_migrations.seed_files;
--
-- then run npm run db:seed and confirm the output says
-- "Seeding data from supabase/seed.sql..." — that line is the proof it ran.
--
-- Exists because verifying live behaviour previously meant writing throwaway
-- rows into the production database and removing them with a cleanup migration
-- afterwards — twice. A dev experience with enough real content to exercise the
-- app is cheaper and safer than that.
--
-- Not a migration: it lives outside supabase/migrations/, so `db push` alone
-- never runs it. `npm run db:seed` additionally refuses unless the CLI is
-- linked to dev — see scripts/seed-guard.mjs, which is where the "is this the
-- right project" question is answered, because SQL cannot answer it.
--
-- The SQL is idempotent: when it executes, it replaces the seeded experience and
-- leaves anything else alone. But `npm run db:seed` will not execute it a second
-- time — see the hash note above, and clear supabase_migrations.seed_files
-- first. Everything it creates is named with a "[seed]"
-- prefix so it is obvious in the UI which data is fake, and so re-runs and
-- manual cleanup can find it.

do $$
declare
  v_user uuid;
  v_experience uuid;
  v_start date := current_date - 1;   -- in progress today, so isUpcoming() is exercised
begin
  -- --------------------------------------------------------------
  -- Owner: whichever user has signed in to this project. Auth users can't be
  -- created from SQL in any way that survives GoTrue's expectations, so the
  -- seed attaches to a real one instead of inventing one.
  -- --------------------------------------------------------------
  select id into v_user from auth.users order by created_at limit 1;

  if v_user is null then
    raise exception
      'Refusing to seed: this project has no auth users yet. Create one at http://localhost:4200/signup (dev has email confirmation off, so it completes immediately), then re-run.';
  end if;

  -- Replace any previous seed run. Cascades to members, chat, itinerary, ideas.
  delete from public.experiences where name like '[seed]%';

  insert into public.experiences (name, description, location, start_date, end_date, created_by)
  values (
    '[seed] Kyoto Autumn 2026',
    'Seeded dev data. Safe to delete.',
    'Kyoto, Japan',
    v_start,
    v_start + 5,
    v_user
  )
  returning id into v_experience;
  -- on_experience_created adds v_user as owner; no explicit member insert needed.

  -- Every other auth user joins as a member. Without this, re-seeding kicks
  -- the audit probe user out of the experience (the delete above cascades
  -- membership) and the entire probe suite starts skipping — membership used
  -- to survive only because the account had once joined via an invite link.
  insert into public.experience_members (experience_id, user_id, role)
  select v_experience, id, 'member' from auth.users where id <> v_user
  on conflict (experience_id, user_id) do nothing;

  -- --------------------------------------------------------------
  -- Chat: deliberately more than one screen. A short thread hides the class of
  -- bug where the view never scrolls to the newest message (audit H1), which
  -- is exactly what this seed is meant to make testable without production.
  -- --------------------------------------------------------------
  insert into public.chat_messages (experience_id, author_id, body, created_at)
  select
    v_experience,
    v_user,
    format('[seed] Message %s — enough history here to need scrolling.', n),
    now() - make_interval(mins => (40 - n) * 7)
  from generate_series(1, 40) as n;

  -- --------------------------------------------------------------
  -- Itinerary: spread across days, including a private item (only its creator
  -- should see it) and a late-evening one (the 23:00 end-time clamp, audit M3).
  -- Each non-private insert also fires notify_chat_of_new_itinerary_item, so
  -- the system-message path gets exercised too.
  -- --------------------------------------------------------------
  insert into public.itinerary_items (experience_id, created_by, title, item_date, start_time, end_time, is_private)
  values
    (v_experience, v_user, '[seed] Fushimi Inari at sunrise', v_start, '06:30', '09:00', false),
    (v_experience, v_user, '[seed] Nishiki Market lunch', v_start, '12:00', '13:30', false),
    (v_experience, v_user, '[seed] Arashiyama bamboo grove', v_start + 1, '09:00', '11:30', false),
    (v_experience, v_user, '[seed] Kaiseki dinner', v_start + 1, '19:00', '21:30', false),
    (v_experience, v_user, '[seed] Late night ramen', v_start + 2, '23:00', '23:59', false),
    (v_experience, v_user, '[seed] Buy omiyage (private)', v_start + 3, '15:00', '16:00', true);

  -- --------------------------------------------------------------
  -- Ideas, with one already promoted to the itinerary so the "already
  -- scheduled" branch in the ideas tab has something to render.
  -- --------------------------------------------------------------
  insert into public.ideas (experience_id, suggested_by, body)
  values
    (v_experience, v_user, '[seed] Day trip to Nara to see the deer'),
    (v_experience, v_user, '[seed] Tea ceremony in Gion'),
    (v_experience, v_user, '[seed] Rent bicycles along the Kamo river');

  insert into public.idea_votes (idea_id, user_id)
  select id, v_user from public.ideas
  where experience_id = v_experience and body like '%Nara%';

  -- --------------------------------------------------------------
  -- One invite link, so invite-expiry-update-ineffective has a row to attack.
  -- Reseeding cascades the previous experience's invites away, and without
  -- this the probe skips until someone opens the Invite modal by hand.
  -- --------------------------------------------------------------
  insert into public.experience_invites (experience_id, created_by)
  values (v_experience, v_user);

  -- --------------------------------------------------------------
  -- One comment authored by the owner — i.e. by someone who is NOT the audit
  -- probe user. Exists so the two baseline probes that try to rewrite and
  -- delete "another user's comment" have a target instead of skipping;
  -- media_id is null on purpose, so it belongs to no photo and renders
  -- nowhere in the UI.
  -- --------------------------------------------------------------
  insert into public.comments (experience_id, media_id, author_id, body)
  values (
    v_experience,
    null,
    v_user,
    '[seed] Comment owned by the seed user — RLS probes attempt to rewrite and delete this and must fail.'
  );

  raise notice 'Seeded experience % for user %', v_experience, v_user;
end $$;
