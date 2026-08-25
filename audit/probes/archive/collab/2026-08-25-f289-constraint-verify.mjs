/**
 * F-289 verification — the second promotion is refused by the DATABASE.
 *
 * The client half is spec-covered. This is the half only a live database can
 * answer: does the partial unique index actually refuse a duplicate, and does it
 * refuse it under the name the client's message keys on?
 *
 * Both directions are asserted. A constraint that refused EVERYTHING would
 * satisfy "the duplicate is refused" just as happily, so the first promotion is
 * asserted to still succeed — the same reason the write-boundary suites pair
 * every refusal with a positive.
 *
 * Every write runs inside a transaction that is ROLLED BACK: the outcome is the
 * verdict and nothing persists.
 */
import { readFileSync } from 'node:fs'
import pg from 'pg'
import assert from 'node:assert/strict'

const ref = readFileSync('supabase/.temp/project-ref', 'utf8').trim()
assert.equal(ref, 'iyajwrexifaeqqnkepvy', 'NOT DEV — refusing to run')

let pw = null
for (const l of readFileSync('.env.audit', 'utf8').split('\n')) {
  const m = l.match(/^\s*([A-Z_0-9]+)\s*=\s*(.*)$/)
  if (m && m[1] === 'SUPABASE_DB_PASSWORD_DEV') pw = m[2].trim().replace(/^["']|["']$/g, '')
}
const url = readFileSync('supabase/.temp/pooler-url', 'utf8').trim()
const c = new pg.Client({
  connectionString: url.replace('@', `:${encodeURIComponent(pw)}@`),
  ssl: { rejectUnauthorized: false },
})
await c.connect()

let pass = 0
const check = (label, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ' — ' + detail : ''}`)
  if (ok) pass++
  else process.exitCode = 1
}

let expId = null
try {
  const me = (await c.query(`select id from public.profiles order by created_at limit 1`)).rows[0]

  const exp = await c.query(
    `insert into public.experiences (name, start_date, end_date, created_by)
     values ('[F-289 verify] throwaway', current_date, current_date, $1) returning id`,
    [me.id],
  )
  expId = exp.rows[0].id
  const idea = await c.query(
    `insert into public.ideas (experience_id, body, suggested_by) values ($1,'ramen',$2) returning id`,
    [expId, me.id],
  )
  const ideaId = idea.rows[0].id

  const promote = (title) =>
    c.query(
      `insert into public.itinerary_items
         (experience_id, title, item_date, start_time, end_time, created_by, source_idea_id)
       values ($1,$2,current_date,'19:00','20:00',$3,$4)`,
      [expId, title, me.id, ideaId],
    )

  // The index exists, and is unique and partial.
  const idx = await c.query(
    `select indexdef from pg_indexes where schemaname='public' and indexname='itinerary_items_one_per_idea'`,
  )
  check('the index exists', idx.rows.length === 1)
  check(
    'it is UNIQUE and PARTIAL',
    /create unique index/i.test(idx.rows[0]?.indexdef ?? '') &&
      /where \(source_idea_id is not null\)/i.test(idx.rows[0]?.indexdef ?? ''),
    idx.rows[0]?.indexdef,
  )

  await c.query('begin')
  await promote('first')
  check('the FIRST promotion still succeeds', true)

  let refusal = null
  try {
    await promote('second')
  } catch (error) {
    refusal = error
  }
  await c.query('rollback')

  check('the SECOND promotion is refused', refusal !== null)
  check('refused as a unique violation (23505)', refusal?.code === '23505', String(refusal?.code))
  // The client message keys on this exact name. A refusal under a different
  // constraint would fall through to the generic wording.
  check(
    'and it names itinerary_items_one_per_idea',
    String(refusal?.constraint ?? refusal?.message ?? '').includes('itinerary_items_one_per_idea'),
    refusal?.constraint,
  )

  // The partial clause is the whole reason directly-created events still work.
  await c.query('begin')
  await c.query(
    `insert into public.itinerary_items (experience_id, title, item_date, start_time, end_time, created_by)
     values ($1,'direct A',current_date,'09:00','10:00',$2)`,
    [expId, me.id],
  )
  await c.query(
    `insert into public.itinerary_items (experience_id, title, item_date, start_time, end_time, created_by)
     values ($1,'direct B',current_date,'11:00','12:00',$2)`,
    [expId, me.id],
  )
  await c.query('rollback')
  check('TWO events with no idea still insert (the partial clause earning its place)', true)

  console.log(`\n${pass} passed`)
} finally {
  if (expId) {
    await c.query(`delete from public.experiences where id = $1`, [expId])
    const left = await c.query(`select count(*)::int n from public.experiences where id=$1`, [expId])
    console.log('cleanup verified by re-read: experiences remaining =', left.rows[0].n)
    assert.equal(left.rows[0].n, 0, 'probe trip survived cleanup')
  }
  await c.end()
}
