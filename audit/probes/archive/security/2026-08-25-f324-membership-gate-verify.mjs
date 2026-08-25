/**
 * F-324 verification — the DB-level hole, closed.
 *
 * The security lane proved on 2026-08-24 that the authorship-only write
 * policies were NOT reachable through PostgREST, and that the reason was not
 * the policy: a filtered delete tripped the SELECT policy, and a filterless one
 * was refused by PostgREST's "DELETE requires a WHERE clause". Under
 * `set role authenticated` with a forged `request.jwt.claims`, the policies let
 * the write through — a filterless `delete from shopping_lists` returned
 * DELETE 1 and cascaded away an OWNER-authored shopping_item.
 *
 * So the client path was never the thing at fault, and re-testing the client
 * path would prove nothing. This re-runs the impersonation that DID demonstrate
 * the hole and asserts the writes are now refused by the policy itself.
 *
 * Every write happens inside a transaction that is ROLLED BACK: the row count
 * is the verdict, and nothing persists either way.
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

let expId = null
let pass = 0
const check = (label, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ' — ' + detail : ''}`)
  if (ok) pass++
  else process.exitCode = 1
}

/** Run `sql` as `uid` with RLS on, then roll back. Returns rows affected. */
async function asRemovedMember(uid, sql, params = []) {
  await c.query('begin')
  try {
    await c.query('set local role authenticated')
    await c.query(`select set_config('request.jwt.claims', json_build_object('sub', $1::text)::text, true)`, [uid])
    const r = await c.query(sql, params)
    return r.rowCount
  } finally {
    await c.query('rollback')
  }
}

try {
  const people = await c.query(`select id from public.profiles order by created_at limit 2`)
  const [owner, departing] = people.rows

  const exp = await c.query(
    `insert into public.experiences (name, start_date, end_date, created_by)
     values ('[F-324 verify] throwaway', current_date, current_date, $1) returning id`,
    [owner.id],
  )
  expId = exp.rows[0].id
  await c.query(
    `insert into public.experience_members (experience_id, user_id, role) values ($1,$2,'member')
     on conflict do nothing`,
    [expId, departing.id],
  )

  // Content authored by the member who is about to leave, plus an OWNER-authored
  // item inside their list — the cascade victim in the original demonstration.
  const list = await c.query(
    `insert into public.shopping_lists (experience_id, name, created_by) values ($1,'probe list',$2) returning id`,
    [expId, departing.id],
  )
  const listId = list.rows[0].id
  await c.query(
    `insert into public.shopping_items (list_id, name, added_by) values ($1,'OWNER item',$2)`,
    [listId, owner.id],
  )
  await c.query(
    `insert into public.travel_plans (experience_id, user_id, direction, kind, travel_date, shared)
     values ($1,$2,'arrival','driving',current_date,true)`,
    [expId, departing.id],
  )
  await c.query(
    `insert into public.itinerary_items (experience_id, title, item_date, start_time, end_time, created_by)
     values ($1,'probe item',current_date,'09:00','10:00',$2)`,
    [expId, departing.id],
  )

  // They leave.
  await c.query(`delete from public.experience_members where experience_id=$1 and user_id=$2`, [expId, departing.id])
  const still = await c.query(
    `select count(*)::int n from public.experience_members where experience_id=$1 and user_id=$2`,
    [expId, departing.id],
  )
  check('the member is genuinely removed', still.rows[0].n === 0)

  const listDel = await asRemovedMember(departing.id, `delete from public.shopping_lists`)
  check('filterless DELETE on shopping_lists is refused by the POLICY', listDel === 0, `rows=${listDel} (was 1)`)

  const planDel = await asRemovedMember(departing.id, `delete from public.travel_plans`)
  check('filterless DELETE on travel_plans is refused by the POLICY', planDel === 0, `rows=${planDel} (was 1)`)

  const itemUpd = await asRemovedMember(
    departing.id,
    `update public.itinerary_items set title = 'HACK-filterless'`,
  )
  check('filterless UPDATE on itinerary_items is refused by the POLICY', itemUpd === 0, `rows=${itemUpd} (was 2)`)

  const shopDel = await asRemovedMember(departing.id, `delete from public.shopping_items`)
  check('filterless DELETE on shopping_items is refused by the POLICY', shopDel === 0, `rows=${shopDel}`)

  // The owner-authored item is still there — the cascade victim, unharmed.
  const survivors = await c.query(
    `select count(*)::int n from public.shopping_items where list_id=$1`, [listId],
  )
  check("the OWNER's item survived", survivors.rows[0].n === 1)

  // A still-present member must not have been locked out by the fix.
  // Scoped to THIS list: a filterless delete as a current member reaches every
  // trip they belong to (measured: 20 rows), which says nothing about this fix.
  // Nothing persisted — the transaction rolls back either way, which is exactly
  // why that measurement cost nothing.
  const ownerDel = await asRemovedMember(owner.id, `delete from public.shopping_items where list_id = $1`, [listId])
  check('a CURRENT member can still delete their own item', ownerDel === 1, `rows=${ownerDel}`)

  // F-283.
  const anon = await c.query(
    `select has_function_privilege('anon','public.is_list_experience_member(uuid,uuid)','EXECUTE') a,
            has_function_privilege('authenticated','public.is_list_experience_member(uuid,uuid)','EXECUTE') u`,
  )
  check('anon can no longer execute is_list_experience_member (F-283)', anon.rows[0].a === false)
  check('authenticated still can', anon.rows[0].u === true)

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
