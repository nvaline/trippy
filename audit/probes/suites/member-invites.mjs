// Probe suite for in-app friend invites to an experience (F-150), and for the
// friendship-forgery hole the feature exposed (F-214).
//
// The point of the feature is a boundary: a member may invite an accepted
// friend, and nothing else. That sentence has four ways to be wrong, and only
// executing them tells you which hold — reading the policy told me the
// friends-only rule was enforced, and it was, on top of a friendship anyone
// could forge. The bypass was one INSERT away and no amount of re-reading
// experience_member_invites would have shown it.
//
// Every denial here is paired with the permission it must not cost, because a
// suite of pure denials passes just as well against a feature nobody can use.
//
// Run: node scripts/audit-probe.mjs --file audit/probes/suites/member-invites.mjs
// (never `npm run audit:probe -- --file …` — see the harness header, F-071.)

const FOREIGN_UUID = '00000000-0000-0000-0000-0000000000ff';

/** Another real user, needed for anything about a second party. Cached in
 *  `state` so one lookup serves the suite. */
async function otherUserId({ authed, userId, state }) {
  if (state.otherUserId === undefined) {
    const { data } = await authed.from('profiles').select('id').neq('id', userId).limit(1);
    state.otherUserId = data?.[0]?.id ?? null;
  }
  return state.otherUserId;
}

export default [
  // ---- F-214: a friendship cannot be forged into 'accepted' --------------
  //
  // The insert policy pinned who the row was about but not its state, so this
  // succeeded and returned status = 'accepted' (measured on dev, 2026-08-05).
  // The victim's friends list then showed the attacker as a friend they never
  // accepted — and the invite policy below, which trusts an accepted
  // friendship, inherited the forgery.
  {
    name: 'f214-friendship-insert-rejects-preaccepted-status',
    expect: 'deny',
    run: async (ctx) => {
      const other = await otherUserId(ctx);
      if (!other) return 'skip';
      return ctx.authed.from('friendships').insert({
        user_id_1: ctx.userId,
        user_id_2: other,
        requested_by: ctx.userId,
        status: 'accepted',
      });
    },
  },
  {
    // The other half: ordinary requests must still work.
    name: 'f214-friendship-insert-still-allows-pending-request',
    expect: 'allow',
    run: async (ctx) => {
      const other = await otherUserId(ctx);
      if (!other) return 'skip';
      // Clear any row from an earlier run so the unique pair constraint
      // doesn't masquerade as a policy denial.
      await ctx.authed.from('friendships').delete().or(`user_id_1.eq.${other},user_id_2.eq.${other}`);
      const result = await ctx.authed
        .from('friendships')
        .insert({ user_id_1: ctx.userId, user_id_2: other, requested_by: ctx.userId })
        .select('id, status')
        .single();
      ctx.state.friendshipId = result.data?.id ?? null;
      // A row that came back 'pending' is the actual assertion; the insert
      // succeeding is not enough, since the default could have been bypassed.
      if (result.data && result.data.status !== 'pending') {
        return { verdict: 'deny', detail: `inserted friendship has status ${result.data.status}` };
      }
      return result;
    },
  },
  {
    name: 'f214-cleanup-probe-friendship',
    expect: 'allow',
    run: async ({ authed, state }) => {
      if (!state.friendshipId) return 'skip';
      const result = await authed.from('friendships').delete().eq('id', state.friendshipId).select('id');
      return result.data?.length ? 'allow' : { verdict: 'deny', detail: 'probe friendship not deleted — clean up by hand' };
    },
  },

  // ---- F-150: who may be invited ----------------------------------------
  //
  // The seeded probe user has no accepted friendship (seed.sql creates none),
  // so the friends-only denial is the case that can be proven here without a
  // second signed-in client. The allow-path counterpart needs two clients and
  // belongs to trippy-collab-auditor; it is deliberately NOT faked by
  // self-accepting a friendship, since that is exactly the forgery F-214
  // closed above.
  {
    name: 'f150-invite-rejects-non-friend',
    expect: 'deny',
    run: async (ctx) => {
      if (!ctx.experienceId) return 'skip';
      const other = await otherUserId(ctx);
      if (!other) return 'skip';
      return ctx.authed.from('experience_member_invites').insert({
        experience_id: ctx.experienceId,
        invitee_id: other,
        invited_by: ctx.userId,
      });
    },
  },
  {
    // Attribution is pinned: a member cannot post an invite as someone else,
    // which would misattribute "Invited by …" on the invitee's dashboard.
    name: 'f150-invite-rejects-forged-inviter',
    expect: 'deny',
    run: async (ctx) => {
      if (!ctx.experienceId) return 'skip';
      const other = await otherUserId(ctx);
      if (!other) return 'skip';
      return ctx.authed.from('experience_member_invites').insert({
        experience_id: ctx.experienceId,
        invitee_id: other,
        invited_by: other,
      });
    },
  },
  {
    // Membership is required, not just friendship: an experience the caller
    // has nothing to do with must refuse the invite outright.
    name: 'f150-invite-rejects-foreign-experience',
    expect: 'deny',
    run: async ({ authed, userId }) =>
      authed.from('experience_member_invites').insert({
        experience_id: FOREIGN_UUID,
        invitee_id: userId,
        invited_by: userId,
      }),
  },

  // ---- F-150: acceptance is the only way into the roster ------------------
  //
  // F-187 removed the arbitrary member-insert policy because adding someone
  // to a shared space is a request, not a write. These assert the invite
  // feature did not quietly reopen it.
  {
    name: 'f150-accept-rpc-rejects-invite-not-addressed-to-caller',
    expect: 'deny',
    run: async ({ authed }) => authed.rpc('accept_experience_invite', { p_invite_id: FOREIGN_UUID }),
  },
  {
    name: 'f150-direct-member-insert-still-denied',
    expect: 'deny',
    run: async ({ authed, userId, experienceId }) => {
      if (!experienceId) return 'skip';
      return authed.from('experience_members').insert({
        experience_id: experienceId,
        user_id: userId,
        role: 'member',
      });
    },
  },

  // ---- F-150: the invitee's own view -------------------------------------
  {
    // list_my_experience_invites is security definer and crosses the
    // experiences policy to read a name the invitee cannot select directly.
    // It must stay scoped to the caller: empty, never someone else's invites.
    name: 'f150-list-my-invites-returns-only-mine',
    expect: 'empty',
    run: async ({ authed }) => authed.rpc('list_my_experience_invites'),
  },
  {
    // The table itself must not leak invites for experiences the caller is
    // neither invited to nor a member of.
    name: 'f150-invite-table-hides-unrelated-rows',
    expect: 'empty',
    run: async ({ authed }) =>
      authed.from('experience_member_invites').select('id').eq('experience_id', FOREIGN_UUID),
  },
];
