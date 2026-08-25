/**
 * F-289 pre-flight. READ-ONLY: counts existing duplicate promotions.
 *
 * The fix is a partial unique index on `itinerary_items (source_idea_id)`, and
 * `create unique index` FAILS if the data already violates it. On production
 * that failure would land mid-migration against real user data, so the count
 * has to be known BEFORE the migration is written, not discovered by it.
 *
 * Reads whichever project is linked; run it once per project.
 */
import { readFileSync } from 'node:fs'
import pg from 'pg'
import assert from 'node:assert/strict'

const REFS = { iyajwrexifaeqqnkepvy: 'DEV', mbbgexgpxcljjukjkgav: 'PRODUCTION' }
const ref = readFileSync('supabase/.temp/project-ref', 'utf8').trim()
const label = REFS[ref]
assert.ok(label, `unknown project ref ${ref}`)

const key = label === 'PRODUCTION' ? 'SUPABASE_DB_PASSWORD_PROD' : 'SUPABASE_DB_PASSWORD_DEV'
let pw = null
for (const l of readFileSync('.env.audit', 'utf8').split('\n')) {
  const m = l.match(/^\s*([A-Z_0-9]+)\s*=\s*(.*)$/)
  if (m && m[1] === key) pw = m[2].trim().replace(/^["']|["']$/g, '')
}
assert.ok(pw, `${key} missing from .env.audit`)

const url = readFileSync('supabase/.temp/pooler-url', 'utf8').trim()
const c = new pg.Client({
  connectionString: url.replace('@', `:${encodeURIComponent(pw)}@`),
  ssl: { rejectUnauthorized: false },
})
await c.connect()
try {
  const dupes = await c.query(`
    select source_idea_id, count(*)::int n
      from public.itinerary_items
     where source_idea_id is not null
     group by source_idea_id
    having count(*) > 1
     order by n desc
  `)
  const totals = await c.query(`
    select count(*)::int total,
           count(source_idea_id)::int promoted
      from public.itinerary_items
  `)

  console.log(`${label} (${ref})`)
  console.log(`  itinerary_items: ${totals.rows[0].total}, of which promoted from an idea: ${totals.rows[0].promoted}`)
  console.log(`  ideas with MORE THAN ONE item: ${dupes.rows.length}`)
  for (const r of dupes.rows) console.log(`    ${r.source_idea_id} -> ${r.n} items`)

  if (dupes.rows.length === 0) {
    console.log('\n  SAFE: `create unique index … where source_idea_id is not null` will succeed.')
  } else {
    console.log('\n  BLOCKED: the index cannot be created until these are reconciled.')
    console.log('  Reconciling means DELETING someone\'s calendar event — an owner decision, not a migration.')
    process.exitCode = 1
  }
} finally {
  await c.end()
}
