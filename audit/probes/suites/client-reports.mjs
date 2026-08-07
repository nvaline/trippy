// F-180's database half: the client_reports table is write-only from the
// client's perspective, and the count RPC answers with nothing more than the
// publishable key.
//
// The pairing rule from security-fixes.mjs applies: every denial here sits
// next to the permission that makes the table usable at all. A suite that
// only proved "nobody can read it" would pass just as happily against a
// table nobody can write either — which would be F-180 regressing to
// "nothing leaves the device" with all probes green.
//
// Rows these probes insert are real rows in dev; they carry a [probe] prefix
// and the purge trigger clears them within 30 days.
//
// See scripts/audit-probe.mjs for the probe contract and the dev-only rules.

const FOREIGN_UUID = '00000000-0000-0000-0000-0000000000ff';

/** Bare inserts return no rows, which classify() reads as 'empty' — decide off the error instead. */
const asVerdict = ({ error }) => (error ? { verdict: 'deny', detail: error.message } : 'allow');

export default [
  // ---- the write path works for both roles the app reports from ----
  {
    name: 'f180-anon-can-file-report',
    expect: 'allow',
    run: async ({ anon }) =>
      asVerdict(
        await anon.from('client_reports').insert({
          kind: 'error',
          message: '[probe] pre-auth error report',
          detail: 'login page errors have no session; anon insert is the point',
        }),
      ),
  },
  {
    name: 'f180-authed-can-file-report',
    expect: 'allow',
    run: async ({ authed }) =>
      asVerdict(
        await authed.from('client_reports').insert({
          kind: 'csp',
          message: '[probe] authed csp report',
        }),
      ),
  },

  // ---- but the row cannot be pinned on someone else ----
  {
    name: 'f180-report-cannot-impersonate',
    expect: 'deny',
    run: async ({ authed }) =>
      authed.from('client_reports').insert({
        kind: 'error',
        message: '[probe] forged attribution',
        user_id: FOREIGN_UUID,
      }),
  },

  // ---- write-only means no reads, for anyone ----
  {
    name: 'f180-reports-unreadable-authed',
    expect: 'deny',
    run: async ({ authed }) => authed.from('client_reports').select('id').limit(1),
  },
  {
    name: 'f180-reports-unreadable-anon',
    expect: 'deny',
    run: async ({ anon }) => anon.from('client_reports').select('id').limit(1),
  },

  // ---- and no rewriting history: update/delete privileges are revoked, so
  // these fail loudly rather than filtering to zero rows (the PostgREST 204
  // trap the probe conventions warn about does not apply to a revoked
  // privilege, which is exactly why the revoke exists on top of RLS) ----
  {
    name: 'f180-reports-immutable',
    expect: 'deny',
    run: async ({ authed }) =>
      authed.from('client_reports').update({ message: '[probe] rewritten' }).eq('kind', 'error'),
  },
  {
    name: 'f180-reports-undeletable',
    expect: 'deny',
    run: async ({ authed }) => authed.from('client_reports').delete().eq('kind', 'error'),
  },

  // ---- the length and vocabulary constraints hold at the boundary ----
  {
    name: 'f180-oversize-message-rejected',
    expect: 'deny',
    run: async ({ authed }) =>
      authed.from('client_reports').insert({
        kind: 'error',
        message: `[probe] ${'x'.repeat(501)}`,
      }),
  },
  {
    name: 'f180-unknown-kind-rejected',
    expect: 'deny',
    run: async ({ authed }) =>
      authed.from('client_reports').insert({
        kind: 'telemetry',
        message: '[probe] kind outside the check constraint',
      }),
  },

  // ---- the monitoring read path: a bare integer, no credential beyond the
  // publishable key — this is what uptime.yml calls against production ----
  {
    name: 'f180-count-rpc-answers-anon',
    expect: 'allow',
    run: async ({ anon }) => {
      const { data, error } = await anon.rpc('recent_client_report_count', { p_hours: 24 });
      if (error) return { verdict: 'deny', detail: error.message };
      return typeof data === 'number' && data >= 1
        ? 'allow'
        : { verdict: 'empty', detail: `expected a count >= 1 (this suite just inserted), got ${JSON.stringify(data)}` };
    },
  },
];
