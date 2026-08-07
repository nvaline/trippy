// F-234: the insert ceiling on client_reports, and the reporting it must not
// have broken.
//
// The finding was that a caller holding only the publishable key could POST an
// array body and write unbounded durable rows into the shared Postgres — 25
// rows in one 351 ms request, measured — with no client role able to delete
// any of them. The fix is an AFTER ... FOR EACH STATEMENT trigger enforcing a
// global hourly ceiling.
//
// **The array probe is the one that matters.** A BEFORE ROW trigger — the
// obvious shape — cannot see rows inserted earlier in the same command, so
// every row of one long array reads the same pre-statement count and passes;
// it would leave the measured vector wide open while looking like a rate
// limit. This suite is what tells those two implementations apart, so it
// asserts the *statement* is refused whole, and then re-reads to prove nothing
// landed.
//
// It deliberately does NOT fill the hourly window to watch the ceiling bite on
// the 61st row. Doing so would block client_reports on dev for an hour and
// break `audit:probe:client-reports`, and the rejected-array probe already
// proves the bound is enforced against the count. A refused statement rolls
// back, so this suite leaves the window as it found it.
//
// Pairing rule from security-fixes.mjs: every denial sits next to the
// permission that makes the feature work at all. A suite proving only "the
// ceiling refuses things" would pass just as happily against a table nobody
// can write — which is F-180 regressing with all probes green.
//
// See scripts/audit-probe.mjs for the probe contract and the dev-only rules.

const CEILING = 60;

/** Bare inserts return no rows, which classify() reads as 'empty' — decide off the error instead. */
const asVerdict = ({ error }) => (error ? { verdict: 'deny', detail: error.message } : 'allow');

/** `n` well-formed report rows, tagged so they are identifiable in the table. */
const rows = (tag, n) =>
  Array.from({ length: n }, (_, i) => ({
    kind: 'error',
    message: `[ceiling probe] ${tag} ${i + 1}/${n}`,
    detail: 'F-234 suite — see audit/probes/suites/client-reports-ceiling.mjs',
  }));

export default [
  // ---- the permission the ceiling must not have broken ----
  {
    name: 'f234-single-report-still-accepted-anon',
    expect: 'allow',
    run: async ({ anon }) => asVerdict(await anon.from('client_reports').insert(rows('anon single', 1))),
  },
  {
    name: 'f234-single-report-still-accepted-authed',
    expect: 'allow',
    run: async ({ authed }) => asVerdict(await authed.from('client_reports').insert(rows('authed single', 1))),
  },
  {
    name: 'f234-small-batch-still-accepted',
    expect: 'allow',
    // A real session can emit several reports at once; the ceiling is a bound
    // on abuse, not a ban on batching.
    run: async ({ anon }) => asVerdict(await anon.from('client_reports').insert(rows('small batch', 5))),
  },

  // ---- the vector the finding measured ----
  {
    name: 'f234-oversized-array-refused-whole',
    expect: 'deny',
    // One statement carrying more rows than the ceiling permits. Under a
    // BEFORE ROW trigger this is ACCEPTED — which is the bug this probe exists
    // to catch.
    run: async ({ anon }) => asVerdict(await anon.from('client_reports').insert(rows('oversized', CEILING + 1))),
  },
  {
    name: 'f234-refused-array-left-nothing-behind',
    expect: 'deny',
    // The read-back that separates "refused" from "refused, but applied
    // anyway". The client cannot select from this table, so the count RPC is
    // the only lens — it answers a bare integer over the same window.
    run: async ({ anon }) => {
      const before = await anon.rpc('recent_client_report_count', { p_hours: 1 });
      if (before.error) {
        return { verdict: 'error', detail: `count before: ${before.error.message}` };
      }

      const attempt = await anon.from('client_reports').insert(rows('rollback check', CEILING + 1));
      if (!attempt.error) {
        return { verdict: 'allow', detail: 'oversized array was accepted' };
      }

      const after = await anon.rpc('recent_client_report_count', { p_hours: 1 });
      if (after.error) {
        return { verdict: 'error', detail: `count after: ${after.error.message}` };
      }

      return after.data === before.data
        ? { verdict: 'deny', detail: `count unchanged at ${after.data} across a refused ${CEILING + 1}-row insert` }
        : { verdict: 'allow', detail: `count moved ${before.data} → ${after.data} despite the error` };
    },
  },

  // ---- the table is still write-only for clients ----
  {
    name: 'f234-client-still-cannot-delete',
    expect: 'deny',
    // The DELETE grant added alongside the ceiling went to service_role, which
    // no client ever holds. If it leaked to authenticated, an attacker could
    // erase the evidence of their own flood.
    run: async ({ authed }) => {
      const { error } = await authed.from('client_reports').delete().like('message', '[ceiling probe]%');
      return error ? { verdict: 'deny', detail: error.message } : { verdict: 'allow', detail: 'delete accepted' };
    },
  },
  {
    name: 'f234-client-still-cannot-read',
    expect: 'deny',
    run: async ({ authed }) => {
      const { data, error } = await authed.from('client_reports').select('id, message').limit(1);
      if (error) {
        return { verdict: 'deny', detail: error.message };
      }
      return (data ?? []).length === 0
        ? { verdict: 'deny', detail: 'no rows returned' }
        : { verdict: 'allow', detail: `${data.length} row(s) readable` };
    },
  },
  {
    name: 'f234-count-rpc-still-answers',
    expect: 'allow',
    // The alerting path: the uptime workflow calls this with the publishable
    // key alone. If the ceiling work broke it, an error spike stops being
    // noticed.
    run: async ({ anon }) => {
      const { data, error } = await anon.rpc('recent_client_report_count', { p_hours: 24 });
      if (error) {
        return { verdict: 'deny', detail: error.message };
      }
      return typeof data === 'number'
        ? { verdict: 'allow', detail: `${data} reports in 24 h` }
        : { verdict: 'error', detail: `expected a number, got ${JSON.stringify(data)}` };
    },
  },
];
