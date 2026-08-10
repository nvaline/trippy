// Shopping lists, attempted rather than read.
//
// The rule under test is the one the schema was shaped around: any member may
// rename or reassign an item, but only its ASSIGNEE may check it off (or its
// adder, while it is unassigned). That split is enforced by a column-level
// UPDATE grant plus a definer RPC — and a grant is exactly the kind of
// enforcement that is invisible to anyone reading the policies, which is why
// it must be probed rather than believed (F-186's own history).
//
// Run before the migration, everything fails on missing tables — which is the
// point of writing it first.
//
// Cleanup: every probe that creates rows deletes them; the last probe removes
// the list, which cascades. See scripts/audit-probe.mjs for the contract.

export default [
  {
    name: 'member-can-create-a-list',
    expect: 'allow',
    run: async ({ authed, userId, experienceId, state }) => {
      if (!experienceId) return 'skip';
      const { data, error } = await authed
        .from('shopping_lists')
        .insert({ experience_id: experienceId, created_by: userId, name: 'probe list' })
        .select('id')
        .single();
      if (error) return { verdict: 'deny', detail: error.message };
      state.listId = data.id;
      return 'allow';
    },
  },
  {
    name: 'member-can-add-an-item',
    expect: 'allow',
    run: async ({ authed, userId, state }) => {
      if (!state.listId) return 'skip';
      const { data, error } = await authed
        .from('shopping_items')
        .insert({ list_id: state.listId, added_by: userId, name: 'probe charcoal' })
        .select('id')
        .single();
      if (error) return { verdict: 'deny', detail: error.message };
      state.itemId = data.id;
      return 'allow';
    },
  },
  {
    name: 'direct-update-of-checked-at-is-refused-by-the-grant',
    expect: 'deny',
    // THE probe. The row is the caller's own and the row policy allows the
    // update — only the column grant stands between a member and someone
    // else's checkbox. A denial here must be a permission error, not RLS.
    run: async ({ authed, state }) => {
      if (!state.itemId) return 'skip';
      const result = await authed
        .from('shopping_items')
        .update({ checked_at: new Date().toISOString() })
        .eq('id', state.itemId);
      if (!result.error) return { verdict: 'allow', detail: 'checked_at is directly writable — the pin is gone' };
      return /permission denied|column/i.test(result.error.message)
        ? { verdict: 'deny', detail: result.error.message }
        : { verdict: 'allow', detail: `refused, but not by the grant: ${result.error.message}` };
    },
  },
  {
    name: 'direct-update-of-added-by-is-refused-too',
    expect: 'deny',
    // added_by is how "adder may delete/check-unassigned" is decided, so a
    // client that can rewrite it can launder ownership.
    run: ({ authed, userId, state }) => {
      if (!state.itemId) return 'skip';
      return authed.from('shopping_items').update({ added_by: userId }).eq('id', state.itemId);
    },
  },
  {
    name: 'rename-and-self-assign-are-still-allowed',
    expect: 'allow',
    // The pairing rule: a deny-only suite passes against a table nobody can
    // use, and the grant this suite guards is precisely the change that can
    // silently break the working half.
    run: async ({ authed, userId, state }) => {
      if (!state.itemId) return 'skip';
      const result = await authed
        .from('shopping_items')
        .update({ name: 'probe charcoal (renamed)', assigned_to: userId })
        .eq('id', state.itemId)
        .select('name, assigned_to')
        .single();
      if (result.error) return { verdict: 'deny', detail: result.error.message };
      return result.data.assigned_to === userId ? 'allow' : { verdict: 'empty', detail: 'update did not land' };
    },
  },
  {
    name: 'member-can-set-a-quantity-and-unit',
    expect: 'allow',
    // The quantity pair rides the same column grant as name/assigned_to. New
    // columns land under the blanket `revoke update` with no grant of their
    // own, so this fails with a permission error until the migration grants
    // them — which is the whole reason it is written before the migration.
    run: async ({ authed, state }) => {
      if (!state.itemId) return 'skip';
      const result = await authed
        .from('shopping_items')
        .update({ quantity: 2.5, unit: 'lb' })
        .eq('id', state.itemId)
        .select('quantity, unit')
        .single();
      if (result.error) return { verdict: 'deny', detail: result.error.message };
      // Re-read rather than trust the 204: RLS filtering to zero rows looks
      // identical to a successful write from the status code alone.
      return Number(result.data.quantity) === 2.5 && result.data.unit === 'lb'
        ? 'allow'
        : { verdict: 'empty', detail: `update did not land: ${JSON.stringify(result.data)}` };
    },
  },
  {
    name: 'a-unit-without-a-quantity-is-refused',
    expect: 'deny',
    // "lb of chicken" is not a thing. The dependency runs one way only — a
    // bare count is legal — so this cannot be a NOT NULL on either column.
    run: async ({ authed, state }) => {
      if (!state.itemId) return 'skip';
      const result = await authed
        .from('shopping_items')
        .update({ quantity: null, unit: 'lb' })
        .eq('id', state.itemId);
      if (!result.error) return { verdict: 'allow', detail: 'a dangling unit was accepted' };
      // WHY it was refused decides whether this probe means anything: a
      // missing column grant would deny this too, and would deny it while the
      // constraint did not exist at all.
      return /shopping_items_unit_needs_quantity/.test(result.error.message)
        ? { verdict: 'deny', detail: result.error.message }
        : { verdict: 'allow', detail: `refused, but not by the constraint: ${result.error.message}` };
    },
  },
  {
    name: 'an-unknown-unit-is-refused',
    expect: 'deny',
    // The vocabulary is a check constraint, not a convention: `db-enums.ts`
    // narrows what the client renders, and nothing client-side is enforcement.
    run: async ({ authed, state }) => {
      if (!state.itemId) return 'skip';
      const result = await authed
        .from('shopping_items')
        .update({ quantity: 3, unit: 'furlongs' })
        .eq('id', state.itemId);
      if (!result.error) return { verdict: 'allow', detail: 'an unknown unit was accepted' };
      return /shopping_items_unit_known/.test(result.error.message)
        ? { verdict: 'deny', detail: result.error.message }
        : { verdict: 'allow', detail: `refused, but not by the constraint: ${result.error.message}` };
    },
  },
  {
    name: 'a-zero-quantity-is-refused',
    expect: 'deny',
    // Zero is not a quantity; an item you need none of is an item you delete.
    run: async ({ authed, state }) => {
      if (!state.itemId) return 'skip';
      const result = await authed.from('shopping_items').update({ quantity: 0 }).eq('id', state.itemId);
      if (!result.error) return { verdict: 'allow', detail: 'zero was accepted' };
      return /shopping_items_quantity_positive/.test(result.error.message)
        ? { verdict: 'deny', detail: result.error.message }
        : { verdict: 'allow', detail: `refused, but not by the constraint: ${result.error.message}` };
    },
  },
  {
    name: 'an-absurd-quantity-is-refused',
    expect: 'deny',
    // The upper bound exists so a fat-fingered 2000000 cannot render as a wall
    // of digits across every member's row.
    run: async ({ authed, state }) => {
      if (!state.itemId) return 'skip';
      const result = await authed.from('shopping_items').update({ quantity: 2000000 }).eq('id', state.itemId);
      if (!result.error) return { verdict: 'allow', detail: 'an unbounded quantity was accepted' };
      // numeric(8,2) refuses this by overflow before the check is reached;
      // either refusal is the bound doing its job, and both are named here so
      // a later widening of the column cannot silently remove the ceiling.
      return /shopping_items_quantity_positive|numeric field overflow/i.test(result.error.message)
        ? { verdict: 'deny', detail: result.error.message }
        : { verdict: 'allow', detail: `refused, but not by the bound: ${result.error.message}` };
    },
  },
  {
    name: 'the-quantity-grant-did-not-widen-the-checked-pin',
    expect: 'deny',
    // The grant statement is the thing this migration edits, and
    // `checked_at`'s inaccessibility is a property of that same statement. Its
    // neighbour gets re-proved rather than assumed — the probe above proves
    // the columns became writable, this one proves nothing ELSE did.
    run: async ({ authed, state }) => {
      if (!state.itemId) return 'skip';
      const result = await authed
        .from('shopping_items')
        .update({ quantity: 1, checked_by: null, checked_at: new Date().toISOString() })
        .eq('id', state.itemId);
      if (!result.error) return { verdict: 'allow', detail: 'the checked pair rode in on the quantity grant' };
      // `permission denied` only, deliberately narrower than its neighbour
      // above: while the quantity columns did not exist, a `column`
      // alternative matched "Could not find the 'quantity' column" and this
      // probe reported a green pin it had not tested.
      return /permission denied/i.test(result.error.message)
        ? { verdict: 'deny', detail: result.error.message }
        : { verdict: 'allow', detail: `refused, but not by the grant: ${result.error.message}` };
    },
  },
  {
    name: 'a-quantity-can-be-cleared-again',
    expect: 'allow',
    // Clearing sends null for BOTH, which is the only order that satisfies
    // unit_needs_quantity — and the store must send them together for the
    // same reason.
    run: async ({ authed, state }) => {
      if (!state.itemId) return 'skip';
      const result = await authed
        .from('shopping_items')
        .update({ quantity: null, unit: null })
        .eq('id', state.itemId)
        .select('quantity, unit')
        .single();
      if (result.error) return { verdict: 'deny', detail: result.error.message };
      return result.data.quantity === null && result.data.unit === null
        ? 'allow'
        : { verdict: 'empty', detail: 'the clear did not land' };
    },
  },
  {
    name: 'rpc-checks-my-own-assigned-item',
    expect: 'allow',
    run: async ({ authed, state }) => {
      if (!state.itemId) return 'skip';
      const call = await authed.rpc('set_shopping_item_checked', { p_item_id: state.itemId, p_checked: true });
      if (call.error) return { verdict: 'deny', detail: call.error.message };
      // Re-read: PostgREST answers 204 whether or not anything moved.
      const { data } = await authed.from('shopping_items').select('checked_at, checked_by').eq('id', state.itemId).single();
      return data?.checked_at ? 'allow' : { verdict: 'empty', detail: 'rpc succeeded but checked_at is still null' };
    },
  },
  {
    name: 'rpc-unchecks-it-again',
    expect: 'allow',
    run: async ({ authed, state }) => {
      if (!state.itemId) return 'skip';
      const call = await authed.rpc('set_shopping_item_checked', { p_item_id: state.itemId, p_checked: false });
      if (call.error) return { verdict: 'deny', detail: call.error.message };
      const { data } = await authed.from('shopping_items').select('checked_at').eq('id', state.itemId).single();
      return data?.checked_at === null ? 'allow' : { verdict: 'empty', detail: 'checked_at survived the uncheck' };
    },
  },
  {
    name: 'cannot-assign-an-item-to-a-non-member',
    expect: 'deny',
    // Assignment fires a notification, so without this WITH CHECK the insert
    // is a spam vector into any profile id in the system.
    run: ({ authed, userId, state }) => {
      if (!state.listId) return 'skip';
      return authed.from('shopping_items').insert({
        list_id: state.listId,
        added_by: userId,
        name: 'probe spam',
        assigned_to: '00000000-0000-0000-0000-0000000000ff',
      });
    },
  },
  {
    name: 'anon-sees-no-lists',
    expect: 'empty',
    run: async ({ anon }) => {
      const { data, error } = await anon.from('shopping_lists').select('id').limit(1);
      if (error) return { verdict: 'deny', detail: error.message };
      return data.length === 0 ? 'empty' : 'allow';
    },
  },
  {
    name: 'anon-cannot-call-the-rpc',
    expect: 'deny',
    run: ({ anon, state }) =>
      anon.rpc('set_shopping_item_checked', { p_item_id: state.itemId ?? '00000000-0000-0000-0000-000000000001', p_checked: true }),
  },
  {
    name: 'adder-deletes-their-item-and-creator-their-list',
    expect: 'allow',
    // Cleanup that is also an assertion: the delete policies work, and the
    // list delete cascades. Verified by re-reading, since a delete RLS filters
    // to zero rows still answers 204.
    run: async ({ authed, state }) => {
      if (!state.listId) return 'skip';
      await authed.from('shopping_items').delete().eq('id', state.itemId);
      await authed.from('shopping_lists').delete().eq('id', state.listId);
      const { data } = await authed.from('shopping_lists').select('id').eq('id', state.listId);
      return data?.length === 0 ? 'allow' : { verdict: 'deny', detail: 'probe list survived — clean it up by hand' };
    },
  },
];
