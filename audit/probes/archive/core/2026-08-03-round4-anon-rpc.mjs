// Does `revoke execute … from public` actually stop the `anon` role?
//
// Every client-callable RPC in schema.sql carries the pair
//   revoke execute on function f(...) from public;
//   grant  execute on function f(...) to authenticated;
// and the schema's comments treat that as the thing keeping an unauthenticated
// caller out. Supabase, however, sets
//   alter default privileges in schema public grant all on functions
//     to postgres, anon, authenticated, service_role;
// so a function created by `postgres` in `public` gets an *explicit* EXECUTE
// grant to `anon` — which a revoke from PUBLIC does not touch.
//
// The tell is the error message. A real privilege denial reads
// "permission denied for function f". Anything else — the function's own
// RAISE text, or an empty result set — means the body ran as anon.
//
// Every probe here uses the anonymous client. Since the F-057 fix
// (20260803181440_revoke_anon_rpc_execute) this suite is a regression test:
// only a privilege denial counts as deny. A function's own RAISE text passing
// through here again would mean the anon revoke was lost — verdict 'allow',
// even though the caller was refused, because the wrong layer refused them.

const NIL = '00000000-0000-0000-0000-000000000000';

const call = (name, args) => ({
  name: `anon-rpc-${name}`,
  expect: 'deny',
  run: async ({ anon }) => {
    const { error, data } = await anon.rpc(name, args);
    if (error) {
      const privilege = /permission denied for function/i.test(error.message);
      return {
        verdict: privilege ? 'deny' : 'allow',
        detail: `${privilege ? 'PRIVILEGE' : 'BODY RAN'} — ${error.message}`,
      };
    }
    return {
      verdict: 'allow',
      detail: `BODY RAN, no error — returned ${JSON.stringify(data)}`,
    };
  },
});

export default [
  call('delete_comment', { p_comment_id: NIL }),
  call('create_expense', {
    p_experience_id: NIL,
    p_description: 'anon probe',
    p_amount: 1,
    p_expense_date: '2026-08-03',
    p_split_method: 'even',
    p_shares: [],
  }),
  call('mark_split_paid', { p_split_id: NIL }),
  call('join_experience_by_token', { p_token: 'anon-probe-token' }),
  call('set_experience_coordinates', { p_experience_id: NIL, p_latitude: 0, p_longitude: 0 }),
  call('accept_friend_request', { p_friendship_id: NIL }),
  {
    // search_users is the one with no RAISE to fall back on. It returns a
    // table, so a privilege denial and "ran but matched nothing" look alike
    // in the verdict — the detail is what separates them. Pre-F-057 this
    // expected 'empty': the body ran and was safe only because
    // `u.id <> auth.uid()` is NULL for an anon caller — an accident of SQL
    // null semantics, not a check. Post-fix it must be a real privilege
    // denial; 'empty' here again would mean the anon revoke regressed and the
    // accident is load-bearing once more.
    name: 'anon-rpc-search_users',
    expect: 'deny',
    run: async ({ anon }) => {
      const { data, error } = await anon.rpc('search_users', { p_query: 'audit@trippy.local' });
      if (error) {
        const privilege = /permission denied for function/i.test(error.message);
        return {
          verdict: privilege ? 'deny' : 'allow',
          detail: `${privilege ? 'PRIVILEGE' : 'BODY RAN'} — ${error.message}`,
        };
      }
      return data?.length
        ? { verdict: 'allow', detail: `BODY RAN and matched: ${JSON.stringify(data)}` }
        : { verdict: 'allow', detail: 'BODY RAN, no privilege error, matched nothing' };
    },
  },
];
