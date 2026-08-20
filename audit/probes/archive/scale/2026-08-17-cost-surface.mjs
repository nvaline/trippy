// Read-only cost-surface measurement for the 2026-08-17 scale delta.
//
// Connects to BOTH projects through the session pooler with the DB password
// (read-only queries only — no writes, no service-role REST) and measures the
// current state of every growth surface: row counts, per-table on-disk size,
// storage bucket byte totals, and the specific tables the 2026-08-17 features
// added (receipt_scans, push_send_runs, device_push_tokens, funnel_counters).
//
// Nothing here writes. It is archive evidence for the report, not a suite.
//
// Usage: node audit/probes/archive/scale/2026-08-17-cost-surface.mjs

import pg from 'pg';
import { PROD, DEV, readSecret } from '../../../../scripts/backup-common.mjs';

async function withClient(project, fn) {
  const password = readSecret(project.passwordKey);
  if (!password) {
    console.log(`  [${project.name}] no password (${project.passwordKey}) — skipped`);
    return null;
  }
  const client = new pg.Client({
    host: project.host,
    port: 5432,
    user: project.user,
    database: 'postgres',
    password,
    ssl: { rejectUnauthorized: false },
  });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

async function measure(client) {
  // Row counts for every public base table + auth.users + storage.objects.
  const { rows: tableRows } = await client.query(
    `select table_name from information_schema.tables
      where table_schema = 'public' and table_type = 'BASE TABLE' order by table_name`,
  );
  const counts = {};
  for (const r of tableRows) {
    const { rows } = await client.query(`select count(*)::int n from "public"."${r.table_name}"`);
    counts[`public.${r.table_name}`] = rows[0].n;
  }
  for (const t of ['auth.users', 'storage.objects', 'storage.buckets']) {
    const [s, n] = t.split('.');
    const { rows } = await client.query(`select count(*)::int n from "${s}"."${n}"`);
    counts[t] = rows[0].n;
  }

  // On-disk size, whole DB and per public table (total incl. indexes/toast).
  const { rows: dbSize } = await client.query(`select pg_database_size(current_database())::bigint bytes`);
  const { rows: tableSizes } = await client.query(
    `select relname, pg_total_relation_size(c.oid)::bigint bytes
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r'
      order by pg_total_relation_size(c.oid) desc limit 12`,
  );

  // Storage bytes per bucket, from the object metadata Supabase records.
  const { rows: bucketBytes } = await client.query(
    `select bucket_id,
            count(*)::int objects,
            coalesce(sum((metadata->>'size')::bigint), 0)::bigint bytes,
            coalesce(max((metadata->>'size')::bigint), 0)::bigint max_file
       from storage.objects group by bucket_id order by bucket_id`,
  );

  // Push token registry + audit trail outcomes.
  let pushTokens = null, pushRuns = null, receiptScans = null, funnel = null;
  try {
    const { rows } = await client.query(`select count(*)::int n, count(distinct user_id)::int users from device_push_tokens`);
    pushTokens = rows[0];
  } catch { /* table may not exist on prod yet */ }
  try {
    const { rows } = await client.query(`select outcome, count(*)::int n from push_send_runs group by outcome order by n desc`);
    pushRuns = rows;
  } catch { /* not on prod */ }
  try {
    const { rows } = await client.query(`select count(*)::int n, count(distinct user_id)::int users, max(scanned_at) latest from receipt_scans`);
    receiptScans = rows[0];
  } catch { /* not on prod */ }
  try {
    const { rows } = await client.query(`select count(*)::int rows, count(distinct day) days, count(distinct event) events from funnel_counters`);
    funnel = rows[0];
  } catch { /* not present */ }

  return { counts, dbBytes: BigInt(dbSize[0].bytes), tableSizes, bucketBytes, pushTokens, pushRuns, receiptScans, funnel };
}

const fmt = (b) => {
  const n = Number(b);
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)} GB`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(2)} MB`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)} KB`;
  return `${n} B`;
};

for (const project of [DEV, PROD]) {
  console.log(`\n================ ${project.name} (${project.ref}) ================`);
  const m = await withClient(project, measure);
  if (!m) continue;

  console.log(`\nDB size: ${fmt(m.dbBytes)}`);
  console.log('\nRow counts (non-zero):');
  for (const [t, n] of Object.entries(m.counts).sort((a, b) => b[1] - a[1])) {
    if (n > 0) console.log(`  ${t.padEnd(38)} ${n}`);
  }

  console.log('\nLargest tables on disk (total incl. indexes):');
  for (const r of m.tableSizes) console.log(`  ${r.relname.padEnd(30)} ${fmt(r.bytes)}`);

  console.log('\nStorage buckets:');
  for (const r of m.bucketBytes) {
    console.log(`  ${String(r.bucket_id).padEnd(10)} objects=${r.objects}  total=${fmt(r.bytes)}  largest file=${fmt(r.max_file)}`);
  }

  console.log('\nNew-feature growth surfaces:');
  console.log(`  device_push_tokens: ${m.pushTokens ? `${m.pushTokens.n} rows / ${m.pushTokens.users} users` : 'absent'}`);
  console.log(`  push_send_runs:     ${m.pushRuns ? m.pushRuns.map((r) => `${r.outcome}=${r.n}`).join(' ') || '0' : 'absent'}`);
  console.log(`  receipt_scans:      ${m.receiptScans ? `${m.receiptScans.n} rows / ${m.receiptScans.users} users / latest=${m.receiptScans.latest ?? 'none'}` : 'absent'}`);
  console.log(`  funnel_counters:    ${m.funnel ? `${m.funnel.rows} rows / ${m.funnel.days} days / ${m.funnel.events} events` : 'absent'}`);
}
console.log('\ndone.');
