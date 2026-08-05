// F-142: the update_experience RPC.
//
// Single-user suite, so it proves the *denials* plus the creator's own allow
// path. The one boundary it cannot reach is "a member who is not the creator
// is refused" — that needs a second account and belongs with the three-account
// suites (invite-flow-e2e.mjs). Same deliberate limit as member-invites.mjs.
//
// Every denial here is paired with the permission beside it, because the
// failure mode of a whitelisting RPC is over-restriction: a function that
// refuses everything would pass a deny-only suite while the edit screen was
// broken for its owner.
//
// The read-backs matter more than the verdicts. PostgREST answers a
// zero-row UPDATE with 204, so "the call succeeded" never proves a column
// moved — and the columns this must NOT move (name, created_by,
// cover_photo_url) are exactly the ones a caller cannot name, so their absence
// is only observable by reading the row afterwards.
//
// `name` joined that list on 2026-08-05: an experience cannot be renamed after
// creation, so the suite asserts the name is untouched after an edit that
// changes everything it *is* allowed to change, and attacks it twice — once
// through the RPC (which no longer has the parameter) and once directly
// against the table (which has no UPDATE policy).

const FOREIGN_UUID = '00000000-0000-0000-0000-0000000000ff';
const ORIGINAL_NAME = '[probe] editable experience';

/** Reads one column back; the arbiter for every "did it actually change" claim. */
async function read(authed, id, columns) {
  const { data } = await authed.from('experiences').select(columns).eq('id', id).maybeSingle();
  return data;
}

export default [
  // ---- setup: an experience this user genuinely created -------------------
  {
    name: 'edit-setup-create-probe-experience',
    expect: 'allow',
    run: async ({ authed, userId, state }) => {
      const result = await authed
        .from('experiences')
        .insert({
          name: ORIGINAL_NAME,
          location: 'Kyoto, Japan',
          start_date: '2026-08-10',
          end_date: '2026-08-12',
          created_by: userId,
        })
        .select('id')
        .single();
      state.experienceId = result.data?.id ?? null;
      return result;
    },
  },

  // ---- the denials -------------------------------------------------------
  {
    // NOT FOUND covers "no such experience" and "not yours" alike, so this is
    // also the shape an attempt on someone else's trip takes.
    name: 'edit-rejects-an-experience-the-caller-did-not-create',
    expect: 'deny',
    run: ({ authed }) =>
      authed.rpc('update_experience', {
        p_experience_id: FOREIGN_UUID,
        p_location: '',
        p_start_date: '2026-08-10',
        p_end_date: '2026-08-12',
      }),
  },
  {
    name: 'edit-rejects-an-end-date-before-the-start-date',
    expect: 'deny',
    run: ({ authed, state }) => {
      if (!state.experienceId) return 'skip';
      return authed.rpc('update_experience', {
        p_experience_id: state.experienceId,
        p_location: 'Kyoto, Japan',
        p_start_date: '2026-08-12',
        p_end_date: '2026-08-10',
      });
    },
  },
  {
    name: 'edit-rpc-takes-no-name-parameter',
    expect: 'deny',
    run: ({ authed, state }) => {
      if (!state.experienceId) return 'skip';
      // The name is not editable, and the parameter is absent rather than
      // ignored — so a caller that still sends one gets an error instead of a
      // silent no-op. This is the probe that would fail if anyone re-added it.
      return authed.rpc('update_experience', {
        p_experience_id: state.experienceId,
        p_name: 'renamed behind the whitelist',
        p_location: 'Kyoto, Japan',
        p_start_date: '2026-08-10',
        p_end_date: '2026-08-12',
      });
    },
  },
  {
    name: 'edit-direct-name-update-is-refused',
    expect: 'deny',
    run: async ({ authed, state }) => {
      if (!state.experienceId) return 'skip';
      // The other half of "not editable": with no UPDATE policy on the table,
      // going around the RPC changes nothing either. A zero-row update answers
      // 204, so this is classified by re-reading rather than by status.
      await authed.from('experiences').update({ name: 'renamed directly' }).eq('id', state.experienceId);
      const row = await read(authed, state.experienceId, 'name');
      return row?.name === ORIGINAL_NAME
        ? { verdict: 'deny', detail: 'update matched no rows; name unchanged' }
        : { verdict: 'allow', detail: `NAME CHANGED to ${row?.name}` };
    },
  },
  {
    name: 'edit-rpc-denied-to-anon',
    expect: 'deny',
    run: ({ anon, state }) =>
      anon.rpc('update_experience', {
        p_experience_id: state.experienceId ?? FOREIGN_UUID,
        p_location: '',
        p_start_date: '2026-08-10',
        p_end_date: '2026-08-12',
      }),
  },
  {
    name: 'edit-none-of-the-refused-calls-changed-the-row',
    expect: 'allow',
    run: async ({ authed, state }) => {
      if (!state.experienceId) return 'skip';
      const row = await read(authed, state.experienceId, 'name, start_date, end_date');
      const untouched =
        row?.name === ORIGINAL_NAME && row?.start_date === '2026-08-10' && row?.end_date === '2026-08-12';
      return untouched
        ? { verdict: 'allow', detail: 'name and dates still at their created values' }
        : { verdict: 'deny', detail: `row moved: ${JSON.stringify(row)}` };
    },
  },

  // ---- the allow path ----------------------------------------------------
  {
    name: 'edit-setup-cache-coordinates',
    // `empty`, not `allow`: the RPC returns void, so a successful call carries
    // no rows. Success is asserted by the read-backs below, never by this
    // verdict — which is the same reason the suite reads every row it changes.
    expect: 'empty',
    run: ({ authed, state }) => {
      if (!state.experienceId) return 'skip';
      // Any member may cache a geocode; this is what the next probe checks is
      // cleared when the location text changes underneath it.
      return authed.rpc('set_experience_coordinates', {
        p_experience_id: state.experienceId,
        p_latitude: 35.0116,
        p_longitude: 135.7681,
      });
    },
  },
  {
    name: 'edit-creator-can-change-location-and-dates',
    // void RPC — see edit-setup-cache-coordinates. That this one was *not*
    // refused is the claim here; that it landed is the next probe's.
    expect: 'empty',
    run: ({ authed, state }) => {
      if (!state.experienceId) return 'skip';
      return authed.rpc('update_experience', {
        p_experience_id: state.experienceId,
        p_location: 'Osaka, Japan',
        p_start_date: '2026-08-11',
        p_end_date: '2026-08-15',
      });
    },
  },
  {
    name: 'edit-the-change-actually-landed',
    expect: 'allow',
    run: async ({ authed, state }) => {
      if (!state.experienceId) return 'skip';
      const row = await read(authed, state.experienceId, 'name, location, start_date, end_date');
      const landed =
        // The name must be exactly what it was created as: the edit above
        // changed everything it is allowed to change, and not this.
        row?.name === ORIGINAL_NAME &&
        row?.location === 'Osaka, Japan' &&
        row?.start_date === '2026-08-11' &&
        row?.end_date === '2026-08-15';
      return landed ? 'allow' : { verdict: 'deny', detail: `unexpected row: ${JSON.stringify(row)}` };
    },
  },
  {
    name: 'edit-changing-the-location-clears-the-cached-coordinates',
    expect: 'allow',
    run: async ({ authed, state }) => {
      if (!state.experienceId) return 'skip';
      // Kept, they would pin the map to Kyoto for a trip now labelled Osaka.
      const row = await read(authed, state.experienceId, 'latitude, longitude');
      return row?.latitude === null && row?.longitude === null
        ? 'allow'
        : { verdict: 'deny', detail: `coordinates survived: ${JSON.stringify(row)}` };
    },
  },
  {
    name: 'edit-keeps-coordinates-when-the-location-is-unchanged',
    expect: 'allow',
    run: async ({ authed, state }) => {
      if (!state.experienceId) return 'skip';
      await authed.rpc('set_experience_coordinates', {
        p_experience_id: state.experienceId,
        p_latitude: 34.6937,
        p_longitude: 135.5023,
      });
      // Same location text, different dates: re-geocoding here would throw
      // away a good cache on every unrelated edit.
      await authed.rpc('update_experience', {
        p_experience_id: state.experienceId,
        p_location: 'Osaka, Japan',
        p_start_date: '2026-08-11',
        p_end_date: '2026-08-16',
      });
      const row = await read(authed, state.experienceId, 'latitude, longitude');
      return row?.latitude === 34.6937 && row?.longitude === 135.5023
        ? 'allow'
        : { verdict: 'deny', detail: `coordinates lost: ${JSON.stringify(row)}` };
    },
  },
  {
    name: 'edit-cannot-reassign-created-by-through-the-rpc',
    expect: 'allow',
    run: async ({ authed, userId, state }) => {
      if (!state.experienceId) return 'skip';
      // There is no parameter for it — this asserts the property the
      // whitelisting exists to guarantee, so a later signature change that
      // added one would fail here rather than silently widen the RPC.
      const row = await read(authed, state.experienceId, 'created_by, cover_photo_url');
      return row?.created_by === userId && row?.cover_photo_url === null
        ? 'allow'
        : { verdict: 'deny', detail: `ownership or cover moved: ${JSON.stringify(row)}` };
    },
  },

  // ---- cleanup -----------------------------------------------------------
  {
    name: 'edit-cleanup-probe-experience',
    expect: 'allow',
    run: async ({ authed, state }) => {
      if (!state.experienceId) return 'skip';
      return authed.from('experiences').delete().eq('id', state.experienceId).select('id');
    },
  },
];
