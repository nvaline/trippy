-- F-192: the avatars SELECT policy was the only policy in the schema with no
-- `to <role>` clause, so it defaulted to PUBLIC and admitted `anon`.
--
-- Objects live at `<user_id>/avatar`, so an unauthenticated storage `list`
-- returned one folder per user with an avatar — a headcount oracle whose every
-- entry is a real `auth.users` UUID. Round 16 filed it on a 200-not-403
-- response; round 24 showed that evidence was **not discriminating** (the
-- private `media` bucket answers `200 []` as well) and re-proved it properly by
-- uploading an object and watching an anonymous listing name the owner.
--
-- Narrowing to `authenticated` costs nothing, which is why this is a one-liner:
-- the bucket carries `public: true`, and that flag serves images over the
-- public object route, which does not consult RLS at all. So every <img> in the
-- app keeps working; what stops is enumeration through the storage API.
--
-- Dropped and recreated rather than ALTER POLICY ... TO, so the declaration in
-- schema.sql and the one applied here are the same statement.

drop policy "avatar images are publicly readable" on storage.objects;

create policy "avatar images are readable by authenticated users"
  on storage.objects for select to authenticated
  using (bucket_id = 'avatars');
