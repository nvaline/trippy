-- F-277: trigger functions carry Supabase's default EXECUTE grant to anon and
-- authenticated. Thirteen of the fifteen did; the two that did not
-- (enforce_client_report_ceiling, purge_old_client_reports) are what showed the
-- pattern was meant to apply everywhere.
--
-- ## This closes an inconsistency, not an exposure — and that was measured
--
-- PostgREST does not expose functions returning `trigger` at all. Calling three
-- of these through it as `authenticated` and as `anon` returns **PGRST202**, and
-- invoking a trigger function outside a trigger context raises regardless. So
-- there was nothing reachable to close.
--
-- What there was: a defence-in-depth line this schema draws on every other
-- definer function (29 `revoke execute` statements before this migration), with
-- fifteen exceptions that made the two revoked ones look like the odd ones out.
-- Same shape as F-276 — Supabase defaults left in place on objects no client
-- should ever call — with a materially weaker consequence.
--
-- ## Revoking EXECUTE does not stop a trigger firing
--
-- Postgres checks EXECUTE on a trigger function when the trigger is CREATED,
-- not each time it fires. The triggers below already exist, so they keep
-- working. That is the whole risk of this migration and it was not taken on the
-- documentation's word: every affected trigger was fired against dev after
-- applying this — signup (handle_new_user), experience creation, the
-- notification triggers, shopping assignment, the storage cap, the chat
-- tombstone and sync pair, and the client-report ceiling.
--
-- handle_new_user is the one that made this worth proving rather than reasoning
-- about: it fires on `auth.users` insert, so if the reasoning were wrong the
-- symptom would be that nobody can create an account.
--
-- ## F-215 does NOT rescue this on its own
--
-- Worth stating here because the obvious argument is that declaring the revoke
-- makes it survive a restore. It does not. A restore re-CREATEs the function,
-- Supabase's default privileges re-grant EXECUTE, and pg_dump's ACL output is
-- additive — so even the two pre-existing revokes come back undone. What
-- re-applies them is the restore procedure explicitly re-running schema.sql's
-- grant/revoke atoms, which is F-215's own remedy rather than a property of
-- declaring anything here.

revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.handle_new_experience() from public, anon, authenticated;
revoke execute on function public.handle_new_itinerary_item() from public, anon, authenticated;
revoke execute on function public.notify_chat_of_new_itinerary_item() from public, anon, authenticated;
revoke execute on function public.sync_chat_with_itinerary_item() from public, anon, authenticated;
revoke execute on function public.mark_itinerary_item_deleted_in_chat() from public, anon, authenticated;
revoke execute on function public.notify_attendees_of_itinerary_item_deletion() from public, anon, authenticated;
revoke execute on function public.notify_members_of_experience_deletion() from public, anon, authenticated;
revoke execute on function public.notify_shopping_assignment() from public, anon, authenticated;
revoke execute on function public.normalize_friendship_pair() from public, anon, authenticated;
revoke execute on function public.enforce_experience_storage_cap() from public, anon, authenticated;
revoke execute on function public.set_comment_edited_at() from public, anon, authenticated;
revoke execute on function public.notify_creator_of_report() from public, anon, authenticated;
