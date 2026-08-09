// The username identifier, attempted rather than read.
//
// Three properties are worth executing, because each one fails silently if it
// is merely written down:
//
//   1. Uniqueness is enforced by the DATABASE, case-insensitively. The client
//      will refuse a duplicate too, and that is not the same claim — RLS lets
//      a user write their own row freely, so only the index stands between two
//      people and the same handle.
//   2. search_users matches the username and NOT the email. The whole point of
//      the switch is retiring ACCEPTED.md's oracle residual; a function that
//      still answered to an address would keep it while looking fixed.
//   3. Every profile has one. A nullable-in-practice column is what turns a
//      "not null" schema claim into a runtime surprise.
//
// Run before the migration, 1 and 3 fail and 2 answers to an email — which is
// the point of writing it first.
//
// See scripts/audit-probe.mjs for the probe contract and the dev-only rules.

/** Matches the check constraint: lowercase, 3-30, letters/digits/underscore. */
const USERNAME = /^[a-z0-9_]{3,30}$/;

export default [
  {
    name: 'username-column-is-readable',
    expect: 'allow',
    // A column missing from the F-186 column grant is invisible rather than
    // denied, so this is the guard that the grant shipped with the column.
    run: ({ authed }) => authed.from('profiles').select('id, username').limit(1),
  },
  {
    name: 'every-profile-has-a-username',
    expect: 'empty',
    run: async ({ authed }) => {
      const { data, error } = await authed.from('profiles').select('id, username');
      if (error) return { verdict: 'deny', detail: error.message };

      const bad = (data ?? []).filter((row) => !USERNAME.test(row.username ?? ''));
      return bad.length === 0
        ? { verdict: 'empty', detail: `${data?.length ?? 0} profiles, all well-formed` }
        : { verdict: 'allow', detail: `${bad.length} of ${data?.length ?? 0} missing or malformed` };
    },
  },
  {
    name: 'usernames-are-distinct-case-insensitively',
    expect: 'empty',
    run: async ({ authed }) => {
      const { data, error } = await authed.from('profiles').select('id, username');
      if (error) return { verdict: 'deny', detail: error.message };

      const seen = new Map();
      const dupes = [];
      for (const row of data ?? []) {
        const key = (row.username ?? '').toLowerCase();
        if (seen.has(key)) dupes.push(key);
        seen.set(key, row.id);
      }
      return dupes.length === 0
        ? { verdict: 'empty', detail: `${seen.size} distinct handles` }
        : { verdict: 'allow', detail: `duplicates: ${dupes.join(', ')}` };
    },
  },
  {
    name: 'a-taken-username-is-refused-by-the-database',
    expect: 'deny',
    // The row is the caller's own, so RLS permits the write and only the unique
    // index can refuse it — which is the claim worth executing, since the
    // client will refuse a duplicate too and that is a different guarantee.
    //
    // Taken EXACTLY, not upper-cased. The first version of this probe sent
    // `taken.toUpperCase()` to exercise the `lower(username)` index and got a
    // denial from `profiles_username_format` instead — the lowercase-only rule
    // fires first, so it never reached the index and "expected deny, got deny"
    // hid that it was testing the wrong constraint entirely.
    //
    // A consequence worth writing down: because the stored form is always
    // lowercase, case-insensitive uniqueness is unreachable from a client. The
    // `lower()` in the index earns its place as the lookup path for
    // search_users, not as a second line of defence here.
    run: async ({ authed, userId }) => {
      const { data } = await authed.from('profiles').select('username').neq('id', userId).limit(1);
      const taken = data?.[0]?.username;
      if (!taken) return 'skip';

      const result = await authed.from('profiles').update({ username: taken }).eq('id', userId);
      if (!result.error) {
        return { verdict: 'allow', detail: `took "${taken}" from another user — clean this up` };
      }
      // Name the mechanism, so a future denial from some *other* rule cannot
      // masquerade as this one passing.
      return /duplicate key|unique/i.test(result.error.message)
        ? { verdict: 'deny', detail: result.error.message }
        : { verdict: 'allow', detail: `refused, but not by uniqueness: ${result.error.message}` };
    },
  },
  {
    name: 'a-reserved-username-is-refused',
    expect: 'deny',
    run: ({ authed, userId }) =>
      authed.from('profiles').update({ username: 'admin' }).eq('id', userId),
  },
  {
    name: 'a-malformed-username-is-refused',
    expect: 'deny',
    // Uppercase, spaces and punctuation are all out: the stored form is the
    // canonical form, so nothing downstream has to fold case.
    run: ({ authed, userId }) =>
      authed.from('profiles').update({ username: 'Not A Username!' }).eq('id', userId),
  },
  {
    name: 'search-finds-a-user-by-their-username',
    expect: 'allow',
    run: async ({ authed, userId }) => {
      const { data } = await authed.from('profiles').select('username').neq('id', userId).limit(1);
      const handle = data?.[0]?.username;
      if (!handle) return 'skip';

      const result = await authed.rpc('search_users', { p_query: handle });
      if (result.error) return { verdict: 'deny', detail: result.error.message };
      return result.data?.length
        ? { verdict: 'allow', detail: `found by "${handle}"` }
        : { verdict: 'empty', detail: `"${handle}" matched nothing` };
    },
  },
  {
    name: 'search-is-case-insensitive-about-the-handle',
    expect: 'allow',
    run: async ({ authed, userId }) => {
      const { data } = await authed.from('profiles').select('username').neq('id', userId).limit(1);
      const handle = data?.[0]?.username;
      if (!handle) return 'skip';

      const result = await authed.rpc('search_users', { p_query: handle.toUpperCase() });
      if (result.error) return { verdict: 'deny', detail: result.error.message };
      return result.data?.length ? 'allow' : { verdict: 'empty', detail: 'uppercase found nothing' };
    },
  },
  {
    name: 'search-no-longer-answers-to-an-email-address',
    expect: 'empty',
    // The residual this switch retires: matching an address told a caller who
    // guessed one that it was registered.
    //
    // It must be SOMEONE ELSE'S address. search_users has always excluded
    // `id <> auth.uid()`, so the probe user searching their own address returns
    // nothing whatever the match semantics are — the first version of this
    // probe did exactly that and passed against the un-migrated schema, which
    // is the failure mode this suite's header warns about.
    //
    // Self-validating: it first proves the account IS findable by handle, so a
    // pass cannot mean "that address was never registered".
    run: async ({ authed }) => {
      const email = 'dev4@trippy.local';
      const handle = 'dev4';

      const byHandle = await authed.rpc('search_users', { p_query: handle });
      if (byHandle.error) return { verdict: 'deny', detail: byHandle.error.message };
      if (!byHandle.data?.length) {
        return { verdict: 'skip', detail: `no account answers to "${handle}" — nothing to prove` };
      }

      const byEmail = await authed.rpc('search_users', { p_query: email });
      if (byEmail.error) return { verdict: 'deny', detail: byEmail.error.message };
      return byEmail.data?.length
        ? { verdict: 'allow', detail: `${email} still resolves — the oracle is open` }
        : { verdict: 'empty', detail: `findable as "${handle}", invisible as "${email}"` };
    },
  },
  {
    name: 'username-derivation-is-not-callable-by-a-user',
    expect: 'deny',
    // It reads the whole profiles table to find a free name. Nothing a client
    // does needs that, so EXECUTE is revoked rather than merely unused.
    run: ({ authed }) =>
      authed.rpc('username_from', { candidate: 'probe', seed: 'probe@trippy.local' }),
  },
];
