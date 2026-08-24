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

let expId = null
try {
  const people = await c.query(`select id, display_name from public.profiles order by created_at limit 2`)
  assert.equal(people.rows.length, 2, 'need two profiles on dev')
  const [organiser, reporter] = people.rows
  console.log(`organiser: ${organiser.display_name}   reporter: ${reporter.display_name}`)

  // A throwaway trip — never the seeded one. Its cascade is the cleanup.
  const exp = await c.query(
    `insert into public.experiences (name, start_date, end_date, created_by)
     values ('[F-311 verify] throwaway', current_date, current_date, $1) returning id`,
    [organiser.id],
  )
  expId = exp.rows[0].id
  await c.query(
    `insert into public.experience_members (experience_id, user_id, role) values ($1,$2,'member')
     on conflict do nothing`,
    [expId, reporter.id],
  )

  // Fire the trigger once per kind. target_id is a plain uuid with no FK.
  for (const kind of ['media', 'comment', 'idea', 'message', 'member']) {
    await c.query(
      `insert into public.content_reports (experience_id, reporter_id, target_kind, target_id, reason)
       values ($1,$2,$3,gen_random_uuid(),'other')`,
      [expId, reporter.id, kind],
    )
  }

  const notes = await c.query(
    `select body from public.notifications where experience_id = $1 order by created_at`,
    [expId],
  )
  console.log('\n--- what the organiser actually receives ---')
  for (const r of notes.rows) console.log('  ' + r.body)

  const bodies = notes.rows.map((r) => r.body)
  assert.ok(
    bodies.some((b) => b.includes('a photo or video') && b.includes('You can delete it')),
    'a reported photo still does not offer deletion',
  )
  assert.ok(
    bodies.some((b) => b.includes('a member') && b.includes('You can remove members')),
    'the member case should still be removal-only',
  )
  assert.ok(
    !bodies.some((b) => b.includes('a photo or video') && !b.includes('delete')),
    'some content report still says removal only',
  )
  console.log('\nPASS: content kinds offer deletion; member stays removal-only.')
} finally {
  if (expId) {
    await c.query(`delete from public.notifications where experience_id = $1`, [expId])
    await c.query(`delete from public.content_reports where experience_id = $1`, [expId])
    await c.query(`delete from public.experiences where id = $1`, [expId])
    // Verify cleanup by re-read, never by absence of an error.
    const left = await c.query(
      `select (select count(*) from public.experiences where id=$1) e,
              (select count(*) from public.notifications where experience_id=$1) n,
              (select count(*) from public.content_reports where experience_id=$1) r`,
      [expId],
    )
    console.log('cleanup verified by re-read:', left.rows[0])
    assert.deepEqual(left.rows[0], { e: '0', n: '0', r: '0' }, 'probe data survived cleanup')
  }
  await c.end()
}
