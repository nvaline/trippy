-- What an invite link can tell a stranger before they have an account (F-245).
--
-- The invite link is the app's only growth loop, and until now a stranger who
-- followed one was rewritten to /login and shown a generic sign-in screen: no
-- trip name, no inviter, no way to tell a live invite from a dead one. This is
-- the read that lets the join page say what it is inviting you to.
--
-- THE SECURITY QUESTION, ANSWERED BEFORE THE FUNCTION WAS WRITTEN.
--
-- This becomes the fifth anon-executable function in the schema (F-195 tracks
-- that set), so the question is not "does it work" but "does it reveal more
-- than the token already does". It does not:
--
--   * the token is `encode(gen_random_bytes(16), 'hex')` — 128 bits — so
--     guessing is not a threat model; and
--   * anyone holding a valid token can already call join_experience_by_token
--     and read the entire experience.
--
-- A trip name and an inviter's display name are therefore strictly LESS than
-- the capability the link already grants. This is a smaller version of an
-- existing power, not a new one.
--
-- What it deliberately does NOT return: ids of any kind, the member list,
-- media, dates, or location. And never first_name/last_name — F-235 kept those
-- out of the profiles select grant on purpose, and a definer function is
-- exactly how that decision would get quietly undone.

create function public.preview_experience_invite(p_token text)
returns table (status text, experience_name text, inviter_name text, member_count int)
language plpgsql
security definer set search_path = public
stable
as $$
declare
  v_invite experience_invites%rowtype;
begin
  select * into v_invite from experience_invites where token = p_token;

  if not found then
    -- Distinguishing "never existed" from "expired" costs nothing: either
    -- answer already requires holding a 128-bit secret.
    return query select 'invalid'::text, null::text, null::text, null::int;
    return;
  end if;

  if v_invite.expires_at <= now() then
    -- Minimal disclosure: a token that no longer works stops answering
    -- questions about the trip. The friendlier "your invite to Tahoe Trip 2026
    -- has expired" was considered and rejected — the name is the thing being
    -- protected, and an expired link has no claim on it.
    return query select 'expired'::text, null::text, null::text, null::int;
    return;
  end if;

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
