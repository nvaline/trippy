/**
 * How the invite loop is performing (F-247).
 *
 * Reads `funnel_counters`, which has RLS with zero policies — PostgREST serves
 * it to nobody, so this goes to the database directly, the same credential tier
 * as `db:check-live`. It cannot run in CI and does not need to.
 *
 * What it can tell you: how many invite links were opened, how many of those
 * were live, and how many became joins. What it cannot: anything about any
 * individual, because nothing identifying is ever recorded — no user id, no
 * session, no IP, not even a row per event. See the migration for why that is
 * a design constraint rather than an omission.
 */

import { readFileSync, existsSync } from 'node:fs';
import pg from 'pg';

const SECRETS_FILE = '.env.audit';
const DEV_REF = 'iyajwrexifaeqqnkepvy';
const PROD_REF = 'mbbgexgpxcljjukjkgav';

const PROJECTS = {
  dev: { ref: DEV_REF, host: 'aws-0-ca-central-1.pooler.supabase.com', key: 'SUPABASE_DB_PASSWORD_DEV' },
  production: { ref: PROD_REF, host: 'aws-1-us-west-2.pooler.supabase.com', key: 'SUPABASE_DB_PASSWORD_PROD' },
};

function secret(key) {
  if (process.env[key]) return process.env[key];
  if (!existsSync(SECRETS_FILE)) return null;
  // Either line ending: a CRLF line is invisible to /(.*)$/ and reports a
  // credential that is plainly present as missing.
  for (const line of readFileSync(SECRETS_FILE, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_0-9]+)\s*=\s*(.*?)\s*$/);
    if (m && m[1] === key) {
      const value = m[2].replace(/^["']|["']$/g, '');
      if (value) return value;
    }
  }
  return null;
}

const which = process.argv.includes('--production') ? 'production' : 'dev';
const project = PROJECTS[which];
const password = secret(project.key);

if (!password) {
  console.error(`funnel: no database password for ${which} — add ${project.key} to ${SECRETS_FILE}.`);
  process.exit(1);
}

const client = new pg.Client({
  host: project.host,
  port: 5432,
  user: `postgres.${project.ref}`,
  database: 'postgres',
  password,
  ssl: { rejectUnauthorized: false },
});

await client.connect();

try {
  const { rows } = await client.query(`
    select day, event, count
    from funnel_counters
    where day >= current_date - interval '30 days'
    order by day desc, event
  `);

  console.log(`invite funnel · ${which} (${project.ref}) · last 30 days\n`);

  if (rows.length === 0) {
    // Deliberately not "0%" or an empty table: no data and no activity are
    // different claims, and only one of them is true here.
    console.log('  no counts recorded yet.');
  } else {
    const byDay = new Map();
    for (const row of rows) {
      const day = row.day.toISOString().slice(0, 10);
      byDay.set(day, { ...(byDay.get(day) ?? {}), [row.event]: Number(row.count) });
    }

    console.log('  day          previews   live  expired  invalid   joins   join rate');
    let totals = { previews: 0, valid: 0, expired: 0, invalid: 0, joins: 0 };
    for (const [day, counts] of byDay) {
      const valid = counts.invite_preview_valid ?? 0;
      const expired = counts.invite_preview_expired ?? 0;
      const invalid = counts.invite_preview_invalid ?? 0;
      const joins = counts.invite_join ?? 0;
      const previews = valid + expired + invalid;
      // Against LIVE previews, not all of them: an expired link never had a
      // chance to convert, so counting it as a miss would blame the funnel for
      // something upstream of it.
      const rate = valid > 0 ? `${Math.round((joins / valid) * 100)}%` : '—';
      console.log(
        `  ${day}   ${String(previews).padStart(8)}${String(valid).padStart(7)}` +
          `${String(expired).padStart(9)}${String(invalid).padStart(9)}${String(joins).padStart(8)}` +
          `${rate.padStart(12)}`,
      );
      totals = {
        previews: totals.previews + previews,
        valid: totals.valid + valid,
        expired: totals.expired + expired,
        invalid: totals.invalid + invalid,
        joins: totals.joins + joins,
      };
    }

    const overall = totals.valid > 0 ? `${Math.round((totals.joins / totals.valid) * 100)}%` : '—';
    console.log(
      `\n  total      ${String(totals.previews).padStart(8)}${String(totals.valid).padStart(7)}` +
        `${String(totals.expired).padStart(9)}${String(totals.invalid).padStart(9)}` +
        `${String(totals.joins).padStart(8)}${overall.padStart(12)}`,
    );
    console.log('\n  join rate is joins over LIVE previews — an expired link never had a chance.');
  }
} finally {
  await client.end();
}
