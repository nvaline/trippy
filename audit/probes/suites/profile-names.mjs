// Real names are private, attempted rather than read.
//
// `first_name`/`last_name` are deliberately excluded from the `profiles` select
// grant — the F-186 pattern, applied to the column type ACCEPTED.md's `profiles`
// entry always said would trigger a revisit: one that is not display-facing.
// Other members see `display_name` and nothing else.
//
// The mechanism is a **column grant**, not a policy, and that is exactly why it
// needs probing: the row policy is still `using (true)`, so anyone reading the
// policy concludes the whole row is readable. Only attempting the select shows
// otherwise — and F-186's own history is the argument, since that finding was
// closed on a reading of the SQL and only later measured.
//
// Also guards the username's removal. A column that is gone must be gone from
// the API too, and PostgREST's schema cache has been known to lag.
//
// See scripts/audit-probe.mjs for the probe contract and the dev-only rules.

export default [
  {
    name: 'another-users-real-name-is-not-selectable',
    expect: 'deny',
    // The claim that matters. A column missing from the grant is refused
    // outright rather than returned null, which is what makes this a boundary
    // rather than a convention.
    run: ({ authed }) => authed.from('profiles').select('id, first_name').limit(1),
  },
  {
    name: 'last-name-is-not-selectable-either',
    expect: 'deny',
    run: ({ authed }) => authed.from('profiles').select('id, last_name').limit(1),
  },
  {
    name: 'star-select-does-not-leak-the-names',
    expect: 'deny',
    // `select *` expands to every column the TABLE has, not every column the
    // caller may read, so this must be refused rather than quietly trimmed.
    run: ({ authed }) => authed.from('profiles').select('*').limit(1),
  },
  {
    name: 'display-columns-are-still-readable',
    expect: 'allow',
    // The pairing this suite needs: a probe that only asserts denial passes
    // just as happily against a table nobody can use at all, and narrowing a
    // grant is precisely the change that breaks a working screen.
    run: ({ authed }) => authed.from('profiles').select('id, display_name, avatar_url').limit(1),
  },
  {
    name: 'own-names-come-back-through-the-rpc',
    expect: 'allow',
    run: async ({ authed }) => {
      const { data, error } = await authed.rpc('own_profile_names');
      if (error) return { verdict: 'deny', detail: error.message };
      if (!data || data.length !== 1) {
        return { verdict: 'empty', detail: `expected exactly one row, got ${data?.length ?? 0}` };
      }
      // first_name is non-blank by constraint; last_name may legitimately be
      // empty for a row backfilled from a single-token display name.
      return typeof data[0].first_name === 'string' && data[0].first_name.trim()
        ? { verdict: 'allow', detail: `first_name present, last_name ${data[0].last_name ? 'present' : 'empty'}` }
        : { verdict: 'empty', detail: 'first_name came back blank' };
    },
  },
  {
    name: 'the-names-rpc-is-denied-to-anon',
    expect: 'deny',
    run: ({ anon }) => anon.rpc('own_profile_names'),
  },
  {
    name: 'the-username-column-is-gone',
    expect: 'deny',
    // Reverted the same day it shipped. A dropped column must be gone from the
    // API too, and PostgREST's schema cache can lag a migration.
    run: ({ authed }) => authed.from('profiles').select('username').limit(1),
  },
  {
    name: 'search-answers-to-an-email-again',
    expect: 'allow',
    // The reopened residual, executed rather than assumed. Removing the
    // username sent search back to exact-email matching, so ACCEPTED.md's
    // oracle is live again: a caller who guesses an address learns whether it
    // is registered. Recorded here so the ledger describes something measured.
    //
    // Another account's address, because search_users excludes `id <>
    // auth.uid()` — the probe user's own address returns nothing whatever the
    // match semantics are, which is how the username version of this probe
    // once passed against an un-migrated function.
    run: async ({ authed }) => {
      const result = await authed.rpc('search_users', { p_query: 'dev4@trippy.local' });
      if (result.error) return { verdict: 'deny', detail: result.error.message };
      return result.data?.length
        ? { verdict: 'allow', detail: 'an address resolves to a user — the oracle is open, as accepted' }
        : { verdict: 'empty', detail: 'no account answers to that address' };
    },
  },
];
