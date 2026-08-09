// Regression suite for the security fixes applied 2026-08-05.
//
// F-185, F-186 and F-187 were all closed on a reading of the SQL plus a green
// toolchain, because `.env.audit` did not exist and no probe could run. This
// suite is what turns those closures into executed facts — and keeps them
// executed, which matters more than it sounds: F-064's four objects are all
// still correct today, and the *property* it established was defeated later by
// two objects it never touched (F-185, F-190). A fix holds; the ground around
// it moves.
//
// Every probe here pairs a denial with a permission. A suite that only asserts
// "the attack fails" passes just as happily against a table nobody can use at
// all, which is the failure mode of over-restriction — and F-186 revoked a
// column grant, exactly the change that can silently break a working screen.
//
// F-188 is absent on purpose: it is client-side (Leaflet's innerHTML branch)
// and is guarded by src/app/map/map-tooltip-injection.spec.ts, which runs in
// the Karma suite on every CI run.
//
// See scripts/audit-probe.mjs for the probe contract and the dev-only rules.

const FOREIGN_UUID = '00000000-0000-0000-0000-0000000000ff';

export default [
  // ---- F-185: media rows cannot name storage outside their own folder ----
  //
  // The attack: insert a media row whose storage_path points at another
  // user's object, with uploaded_by = self. The storage delete policy consults
  // public.media, so the forged row unlocked deleting — and re-uploading over
  // — a file the attacker never owned. The row's experience_id did not have to
  // match the path's folder, so the reach crossed experiences and survived
  // being removed from the one under attack.
  {
    name: 'f185-media-insert-rejects-foreign-storage-path',
    expect: 'deny',
    run: async ({ authed, userId, experienceId }) => {
      if (!experienceId) return 'skip';
      return authed.from('media').insert({
        experience_id: experienceId,
        uploaded_by: userId,
        // Well-formed, and in someone else's folder — the whole point.
        storage_path: `${FOREIGN_UUID}/probe-forged.jpg`,
        media_type: 'photo',
      });
    },
  },
  {
    name: 'f185-media-insert-rejects-foreign-thumb-path',
    expect: 'deny',
    run: async ({ authed, userId, experienceId }) => {
      if (!experienceId) return 'skip';
      // storage_path is legitimate here: thumb_path is the second way in, and
      // the storage delete policy matches on *either* column.
      return authed.from('media').insert({
        experience_id: experienceId,
        uploaded_by: userId,
        storage_path: `${experienceId}/probe-ok.jpg`,
        thumb_path: `${FOREIGN_UUID}/probe-forged.thumb.jpg`,
        media_type: 'photo',
      });
    },
  },
  {
    // The other half. If this fails, uploads are broken and the two denials
    // above mean nothing.
    name: 'f185-media-insert-still-allows-own-folder',
    expect: 'allow',
    run: async ({ authed, userId, experienceId, state }) => {
      if (!experienceId) return 'skip';
      const result = await authed
        .from('media')
        .insert({
          experience_id: experienceId,
          uploaded_by: userId,
          storage_path: `${experienceId}/probe-legitimate.jpg`,
          thumb_path: `${experienceId}/probe-legitimate.thumb.jpg`,
          media_type: 'photo',
        })
        .select('id')
        .single();
      state.mediaId = result.data?.id ?? null;
      return result;
    },
  },
  {
    name: 'f185-cleanup-probe-media-row',
    expect: 'allow',
    run: async ({ authed, state }) => {
      if (!state.mediaId) return 'skip';
      const result = await authed.from('media').delete().eq('id', state.mediaId).select('id');
      // PostgREST answers 204 for a delete RLS filtered to zero rows, so the
      // returned row is the only proof it actually went.
      return result.data?.length ? 'allow' : { verdict: 'deny', detail: 'probe row not deleted — clean it up by hand' };
    },
  },

  // ---- F-186: payment handles are not readable off the table -------------
  //
  // `profiles for select using (true)` handed every signed-in user the whole
  // directory, and once payment links shipped that included three payment
  // handles. Fixed by column grant, not by row policy, so the checks below are
  // about *columns*: the handles denied, everything else still readable.
  {
    name: 'f186-venmo-handle-not-selectable',
    expect: 'deny',
    run: ({ authed }) => authed.from('profiles').select('venmo_handle').limit(1),
  },
  {
    name: 'f186-cashapp-handle-not-selectable',
    expect: 'deny',
    run: ({ authed }) => authed.from('profiles').select('cashapp_handle').limit(1),
  },
  {
    name: 'f186-paypal-handle-not-selectable',
    expect: 'deny',
    run: ({ authed }) => authed.from('profiles').select('paypal_handle').limit(1),
  },
  {
    name: 'f186-star-select-does-not-leak-handles',
    expect: 'deny',
    // `select *` expands to every column the *table* has, not every column the
    // caller may read, so this must be refused rather than quietly trimmed.
    run: ({ authed }) => authed.from('profiles').select('*').limit(1),
  },
  {
    name: 'f186-display-columns-still-readable',
    expect: 'allow',
    // Member lists, the friends graph and search all depend on this. The
    // directory stays enumerable by design (F-192/F-193, open).
    run: ({ authed }) => authed.from('profiles').select('id, display_name, avatar_url').limit(1),
  },
  {
    name: 'f186-own-handles-readable-through-rpc',
    expect: 'allow',
    run: ({ authed, userId }) => authed.rpc('payment_handles_for', { user_ids: [userId] }),
  },

  // ---- F-235: the directory holds no email addresses ---------------------
  //
  // F-186 narrowed *which columns* the directory exposes. It could not do
  // anything about what one of those columns contains: `handle_new_user` fell
  // back to the raw email, so the still-granted `display_name` handed any
  // signed-in account a set of real addresses — 5 of 12 dev rows when round 24
  // measured it.
  //
  // Asserted from the client with a JavaScript regex on purpose. The migration
  // decides what to rewrite with a *Postgres* regex, and a probe that reused
  // that same expression would agree with it whether or not either is right —
  // including agreeing that nothing matched because the pattern was wrong,
  // which is the silent failure this most needs to catch.
  {
    name: 'f235-directory-exposes-no-email-addresses',
    expect: 'empty',
    run: async ({ authed }) => {
      const { data, error } = await authed.from('profiles').select('id, display_name');
      if (error) return { verdict: 'deny', detail: error.message };

      // presentableName()'s pattern: a whole address and nothing else. A name
      // that merely contains an @ is a name.
      const addresses = (data ?? []).filter((row) =>
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test((row.display_name ?? '').trim()),
      );
      return addresses.length === 0
        ? { verdict: 'empty', detail: `${data?.length ?? 0} profiles, none an address` }
        : {
            verdict: 'allow',
            detail: `${addresses.length} of ${data?.length ?? 0} profiles are whole email addresses`,
          };
    },
  },
  {
    name: 'f235-display-names-are-not-blank-either',
    expect: 'empty',
    // The pairing this suite's header asks for: the fix rewrites a column, and
    // over-rewriting it to '' would satisfy the probe above while breaking
    // every surface that renders people, and would violate F-138's constraint.
    run: async ({ authed }) => {
      const { data, error } = await authed.from('profiles').select('id, display_name');
      if (error) return { verdict: 'deny', detail: error.message };

      const blank = (data ?? []).filter((row) => !(row.display_name ?? '').trim());
      return blank.length === 0
        ? { verdict: 'empty', detail: `${data?.length ?? 0} profiles, none blank` }
        : { verdict: 'allow', detail: `${blank.length} blank display_name row(s)` };
    },
  },
  {
    name: 'f186-rpc-returns-nothing-for-a-stranger',
    expect: 'empty',
    // Not a co-member, so the function's own body filters the row out — the
    // authorization is inside the definer, not around it.
    run: ({ authed }) => authed.rpc('payment_handles_for', { user_ids: [FOREIGN_UUID] }),
  },
  {
    name: 'f186-rpc-denied-to-anon',
    expect: 'deny',
    // Both `public` and `anon` were revoked. Revoking only `public` leaves the
    // explicit grant Supabase hands `anon`, and the body then runs for
    // unauthenticated callers — that was F-057.
    run: ({ anon, userId }) => anon.rpc('payment_handles_for', { user_ids: [userId] }),
  },

  // ---- F-187: nobody can be conscripted into an experience ---------------
  //
  // "admins can add members" pinned role but not who, and is_experience_admin
  // is true for the owner of any experience — which anyone can create. The
  // policy is dropped entirely, so there is no INSERT policy on this table and
  // RLS default-denies. Joins go through join_experience_by_token(), the owner
  // row through a trigger; both are definer and unaffected.
  {
    name: 'f187-cannot-insert-another-user-as-member',
    expect: 'deny',
    run: ({ authed, experienceId }) => {
      if (!experienceId) return 'skip';
      return authed
        .from('experience_members')
        .insert({ experience_id: experienceId, user_id: FOREIGN_UUID, role: 'member' });
    },
  },
  {
    name: 'f187-cannot-insert-self-as-member-either',
    expect: 'deny',
    // Self-insert is the same hole pointed inward-looking-outward: it would let
    // anyone join any experience whose id they can guess, without an invite.
    run: ({ authed, userId, experienceId }) => {
      if (!experienceId) return 'skip';
      return authed
        .from('experience_members')
        .insert({ experience_id: experienceId, user_id: userId, role: 'member' });
    },
  },
  {
    name: 'f187-membership-still-readable',
    expect: 'allow',
    // The client reads this table on every experience load. Dropping the
    // insert policy must not have touched select.
    run: ({ authed, experienceId }) => {
      if (!experienceId) return 'skip';
      return authed
        .from('experience_members')
        .select('user_id, role')
        .eq('experience_id', experienceId)
        .limit(1);
    },
  },
];
