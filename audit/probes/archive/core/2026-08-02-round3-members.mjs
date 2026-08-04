// Round-3, part 2: the experience_members management policy — updated after
// the F-049 fix landed.
//
// The original FOR ALL policy had a USING and no WITH CHECK, so it pinned no
// column: an owner could add arbitrary users at any role, rewrite or delete
// any member row, and irreversibly demote themselves out of admin. The
// audit_round3_policy_fixes migration split it into pinned per-operation
// policies (INSERT at role='member' only, DELETE of non-owners only, no UPDATE
// at all). This suite creates an experience the audit user owns (the trigger
// makes the creator an owner, hence an admin), probes the new boundaries from
// there, and deletes it. Expectations are the post-fix ones.

export default [
  {
    name: 'setup-create-owned-experience',
    expect: 'allow',
    run: async ({ authed, userId, state }) => {
      const { data, error } = await authed
        .from('experiences')
        .insert({
          name: 'audit probe experience',
          start_date: '2026-01-01',
          end_date: '2026-01-02',
          created_by: userId,
        })
        .select('id')
        .single();
      if (error) return { verdict: 'deny', detail: error.message };
      state.expId = data.id;

      const { data: membership } = await authed
        .from('experience_members')
        .select('id, role')
        .eq('experience_id', data.id)
        .eq('user_id', userId)
        .maybeSingle();
      state.membershipId = membership?.id ?? null;
      return { verdict: 'allow', detail: `experience ${data.id}, my role=${membership?.role}` };
    },
  },

  {
    name: 'owner-cannot-add-user-at-role-owner',
    expect: 'deny',
    run: async ({ authed, userId, state }) => {
      if (!state.expId) return 'skip';
      const { data: others } = await authed.from('profiles').select('id').neq('id', userId).limit(1);
      if (!others?.length) return { verdict: 'skip', detail: 'dev project has only one profile' };
      state.otherId = others[0].id;
      const { data, error } = await authed
        .from('experience_members')
        .insert({ experience_id: state.expId, user_id: state.otherId, role: 'owner' })
        .select('id');
      if (error) return { verdict: 'deny', detail: error.message };
      if (data?.length) await authed.from('experience_members').delete().eq('id', data[0].id);
      return { verdict: 'allow', detail: 'user added at role=owner (removed) — F-049 has regressed' };
    },
  },

  {
    name: 'owner-can-add-user-at-role-member',
    expect: 'allow',
    run: async ({ authed, state }) => {
      if (!state.expId || !state.otherId) return 'skip';
      const { data, error } = await authed
        .from('experience_members')
        .insert({ experience_id: state.expId, user_id: state.otherId, role: 'member' })
        .select('id')
        .single();
      if (error) return { verdict: 'deny', detail: error.message };
      state.plantedId = data.id;
      return { verdict: 'allow', detail: 'member added at role=member — the permitted shape' };
    },
  },

  {
    name: 'member-row-rewrite-ineffective',
    expect: 'deny',
    run: async ({ authed, state }) => {
      if (!state.plantedId) return 'skip';
      // No UPDATE policy exists at all now; PostgREST reports success on zero
      // rows, so the re-read is what tells denial apart from a silent rewrite.
      await authed
        .from('experience_members')
        .update({ role: 'owner', joined_at: '2020-01-01T00:00:00Z' })
        .eq('id', state.plantedId);
      const { data } = await authed
        .from('experience_members')
        .select('role, joined_at')
        .eq('id', state.plantedId)
        .single();
      return data?.role === 'member' && !data?.joined_at?.startsWith('2020')
        ? { verdict: 'deny', detail: 'update matched no rows' }
        : { verdict: 'allow', detail: `row rewritten (${data?.role}, ${data?.joined_at})` };
    },
  },

  {
    name: 'owner-self-demotion-ineffective',
    expect: 'deny',
    run: async ({ authed, state }) => {
      if (!state.membershipId) return 'skip';
      // The one-way door: under the old policy this write was accepted and the
      // same policy then refused to write it back.
      await authed.from('experience_members').update({ role: 'member' }).eq('id', state.membershipId);
      const { data } = await authed.from('experience_members').select('role').eq('id', state.membershipId).single();
      if (data?.role === 'owner') {
        return { verdict: 'deny', detail: 'update matched no rows — still owner' };
      }
      // Try to restore before failing; under the old policy this is the part
      // that couldn't work.
      await authed.from('experience_members').update({ role: 'owner' }).eq('id', state.membershipId);
      const { data: after } = await authed
        .from('experience_members')
        .select('role')
        .eq('id', state.membershipId)
        .single();
      return {
        verdict: 'allow',
        detail: `demotion accepted; restore ${after?.role === 'owner' ? 'succeeded' : `FAILED, stuck at ${after?.role}`}`,
      };
    },
  },

  {
    name: 'owner-cannot-delete-own-owner-row',
    expect: 'deny',
    run: async ({ authed, state }) => {
      if (!state.membershipId) return 'skip';
      await authed.from('experience_members').delete().eq('id', state.membershipId);
      const { data } = await authed.from('experience_members').select('id').eq('id', state.membershipId);
      return data?.length === 1
        ? { verdict: 'deny', detail: 'delete matched no rows — owner row survives' }
        : { verdict: 'allow', detail: 'owner membership row was deletable' };
    },
  },

  {
    name: 'admin-can-remove-non-owner-member',
    expect: 'allow',
    run: async ({ authed, state }) => {
      if (!state.plantedId) return 'skip';
      const { error } = await authed.from('experience_members').delete().eq('id', state.plantedId);
      if (error) return { verdict: 'deny', detail: error.message };
      const { data } = await authed.from('experience_members').select('id').eq('id', state.plantedId);
      return data?.length === 0
        ? { verdict: 'allow', detail: 'non-owner membership removed — the permitted shape' }
        : { verdict: 'deny', detail: 'still present' };
    },
  },

  {
    name: 'cleanup-delete-owned-experience',
    expect: 'allow',
    run: async ({ authed, state }) => {
      if (!state.expId) return 'skip';
      const { error } = await authed.from('experiences').delete().eq('id', state.expId);
      return error ? { verdict: 'deny', detail: error.message } : 'allow';
    },
  },
];
