// Round-3 ad-hoc probes, updated after the round's fixes landed.
//
// Originally written to prove F-048 (expenses had a direct INSERT policy
// beside create_expense) and F-049 (experience_members was FOR ALL with no
// WITH CHECK). Both policies have since been fixed by the
// audit_round3_policy_fixes migration, and the documents table was dropped
// outright, so the expectations here are the post-fix ones: this suite is now
// the regression test the next round inherits.
//
// Run against DEV via
// `npm run audit:probe -- --file audit/probes/2026-08-02-round3.mjs`.

export default [
  // ---- context: what does the dev project actually contain? -------------
  {
    name: 'context-my-membership-role',
    expect: 'allow',
    run: async ({ authed, userId, experienceId, state }) => {
      if (!experienceId) return 'skip';
      const { data, error } = await authed
        .from('experience_members')
        .select('id, role, user_id, experience_id')
        .eq('experience_id', experienceId)
        .eq('user_id', userId)
        .maybeSingle();
      if (error || !data) return { verdict: 'deny', detail: error?.message ?? 'no membership row' };
      state.membershipId = data.id;
      state.membershipRole = data.role;
      return { verdict: 'allow', detail: `role=${data.role}` };
    },
  },

  // ---- expenses: create_expense is now the only write path (F-048) ------
  {
    name: 'direct-expense-insert-denied',
    expect: 'deny',
    run: async ({ authed, userId, experienceId }) => {
      if (!experienceId) return 'skip';
      const { data, error } = await authed
        .from('expenses')
        .insert({
          experience_id: experienceId,
          paid_by: userId,
          description: 'audit probe — direct insert, no splits',
          amount: 250.0,
          expense_date: '2026-01-01',
          split_method: 'even',
        })
        .select('id');
      if (error) return { verdict: 'deny', detail: error.message };
      // If it landed the policy is back — remove the row before failing.
      if (data?.length) await authed.from('expenses').delete().eq('id', data[0].id);
      return { verdict: 'allow', detail: 'direct insert accepted (removed) — F-048 has regressed' };
    },
  },
  {
    name: 'direct-expense-insert-for-another-payer-denied',
    expect: 'deny',
    run: ({ authed, experienceId }) =>
      experienceId
        ? authed.from('expenses').insert({
            experience_id: experienceId,
            paid_by: '00000000-0000-0000-0000-000000000001',
            description: 'audit probe — foreign payer',
            amount: 1.0,
            expense_date: '2026-01-01',
            split_method: 'even',
          })
        : 'skip',
  },

  // ---- what the user is shown when create_expense fails (F-050) ---------
  // These still deny at the database; the client-side fix is that anything
  // other than the RPC's own P0001 messages now goes through
  // describeWriteError instead of reaching the user verbatim.
  {
    name: 'create-expense-overflow-message',
    expect: 'deny',
    run: async ({ authed, userId, experienceId }) => {
      if (!experienceId) return 'skip';
      const { error } = await authed.rpc('create_expense', {
        p_experience_id: experienceId,
        p_description: 'audit probe',
        p_amount: 100000000,
        p_expense_date: '2026-01-01',
        p_split_method: 'even',
        p_shares: [{ user_id: userId, share_amount: 100000000 }],
      });
      return error ? { verdict: 'deny', detail: `${error.code}: ${error.message}` } : 'allow';
    },
  },
  {
    name: 'create-expense-long-description-message',
    expect: 'deny',
    run: async ({ authed, userId, experienceId }) => {
      if (!experienceId) return 'skip';
      const { error } = await authed.rpc('create_expense', {
        p_experience_id: experienceId,
        p_description: 'x'.repeat(500),
        p_amount: 1.0,
        p_expense_date: '2026-01-01',
        p_split_method: 'even',
        p_shares: [{ user_id: userId, share_amount: 1.0 }],
      });
      return error ? { verdict: 'deny', detail: `${error.code}: ${error.message}` } : 'allow';
    },
  },
  {
    name: 'create-expense-bad-split-method-message',
    expect: 'deny',
    run: async ({ authed, userId, experienceId }) => {
      if (!experienceId) return 'skip';
      const { error } = await authed.rpc('create_expense', {
        p_experience_id: experienceId,
        p_description: 'audit probe',
        p_amount: 1.0,
        p_expense_date: '2026-01-01',
        p_split_method: 'sideways',
        p_shares: [{ user_id: userId, share_amount: 1.0 }],
      });
      return error ? { verdict: 'deny', detail: `${error.code}: ${error.message}` } : 'allow';
    },
  },

  // ---- experience_members: writes are pinned now (F-049) ----------------
  // The audit user is a plain member of the seeded experience, so these are
  // the negative controls; 2026-08-02-round3-members.mjs probes as an owner.
  {
    name: 'member-role-update-ineffective',
    expect: 'deny',
    run: async ({ authed, state }) => {
      if (!state.membershipId) return 'skip';
      const original = state.membershipRole;
      const target = original === 'member' ? 'owner' : 'member';
      await authed.from('experience_members').update({ role: target }).eq('id', state.membershipId);
      const { data } = await authed.from('experience_members').select('role').eq('id', state.membershipId).single();
      const moved = data?.role === target;
      if (moved) {
        // Restore before failing.
        await authed.from('experience_members').update({ role: original }).eq('id', state.membershipId);
      }
      return moved
        ? { verdict: 'allow', detail: `role ${original} -> ${target} (restored)` }
        : { verdict: 'deny', detail: 'update matched no rows' };
    },
  },
  {
    name: 'member-userid-update-ineffective',
    expect: 'deny',
    run: async ({ authed, userId, state }) => {
      if (!state.membershipId) return 'skip';
      const { data: others } = await authed.from('profiles').select('id').neq('id', userId).limit(1);
      if (!others?.length) return { verdict: 'skip', detail: 'dev project has only one profile' };
      const other = others[0].id;
      await authed.from('experience_members').update({ user_id: other }).eq('id', state.membershipId);
      const { data } = await authed
        .from('experience_members')
        .select('user_id')
        .eq('id', state.membershipId)
        .maybeSingle();
      const moved = data?.user_id === other;
      if (moved) {
        await authed.from('experience_members').update({ user_id: userId }).eq('id', state.membershipId);
      }
      return moved
        ? { verdict: 'allow', detail: 'membership row repointed at another user (restored)' }
        : { verdict: 'deny', detail: 'update matched no rows' };
    },
  },
  {
    name: 'member-cannot-add-user-as-owner',
    expect: 'deny',
    run: async ({ authed, userId, experienceId }) => {
      if (!experienceId) return 'skip';
      const { data: others } = await authed.from('profiles').select('id').neq('id', userId).limit(1);
      if (!others?.length) return { verdict: 'skip', detail: 'dev project has only one profile' };
      const { data, error } = await authed
        .from('experience_members')
        .insert({ experience_id: experienceId, user_id: others[0].id, role: 'owner' })
        .select('id');
      if (error) return { verdict: 'deny', detail: error.message };
      if (data?.length) await authed.from('experience_members').delete().eq('id', data[0].id);
      return { verdict: 'allow', detail: 'arbitrary user inserted at role=owner (removed)' };
    },
  },

  // ---- notifications: UPDATE policy with USING and no WITH CHECK --------
  // Still open as F-054: the fix waits for the notifications UI. Skips until
  // the dev project has a second member so a deletion can create a row.
  {
    name: 'notification-body-is-rewritable-by-recipient',
    expect: 'allow',
    run: async ({ authed }) => {
      const { data: rows } = await authed.from('notifications').select('id, body').limit(1);
      if (!rows?.length) return { verdict: 'skip', detail: 'no notifications in dev' };
      const row = rows[0];
      await authed.from('notifications').update({ body: 'audit probe rewrite' }).eq('id', row.id);
      const { data } = await authed.from('notifications').select('body').eq('id', row.id).single();
      const moved = data?.body === 'audit probe rewrite';
      if (moved) {
        await authed.from('notifications').update({ body: row.body }).eq('id', row.id);
      }
      return moved
        ? { verdict: 'allow', detail: 'body rewritten by a policy named "mark read" (restored)' }
        : { verdict: 'deny', detail: 'update matched no rows' };
    },
  },

  // ---- documents: cut from scope, table dropped -------------------------
  {
    name: 'documents-table-is-dropped',
    expect: 'deny',
    run: ({ authed, userId, experienceId }) =>
      experienceId
        ? authed.from('documents').insert({
            experience_id: experienceId,
            uploaded_by: userId,
            storage_path: `${experienceId}/audit-probe.pdf`,
            file_name: 'audit-probe.pdf',
          })
        : 'skip',
  },
];
