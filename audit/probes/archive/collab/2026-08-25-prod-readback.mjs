/**
 * Production read-back for the two migrations pushed 2026-08-25. READ-ONLY.
 *
 * `db:check-live`'s scope is columns, policies and INDEXES — so it sees F-289's
 * index but cannot see the shape of F-324's policy predicates or its grants.
 * "The migration applied" is not evidence either landed correctly, so both are
 * read directly, the same reasoning the F-277 rollout used.
 */
import { readFileSync } from 'node:fs'
import pg from 'pg'
import assert from 'node:assert/strict'

const REF = 'mbbgexgpxcljjukjkgav'
assert.equal(readFileSync('supabase/.temp/project-ref', 'utf8').trim(), REF, 'not linked to production')

let pw = null
for (const l of readFileSync('.env.audit', 'utf8').split('\n')) {
  const m = l.match(/^\s*([A-Z_0-9]+)\s*=\s*(.*)$/)
  if (m && m[1] === 'SUPABASE_DB_PASSWORD_PROD') pw = m[2].trim().replace(/^["']|["']$/g, '')
}
assert.ok(pw, 'SUPABASE_DB_PASSWORD_PROD missing')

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

try {
  // ---- F-289 ----
  const idx = await c.query(
    `select indexdef from pg_indexes where schemaname='public' and indexname='itinerary_items_one_per_idea'`,
  )
  check('F-289: the index exists', idx.rows.length === 1)
  check(
    'F-289: unique AND partial',
    /create unique index/i.test(idx.rows[0]?.indexdef ?? '') &&
      /where \(source_idea_id is not null\)/i.test(idx.rows[0]?.indexdef ?? ''),
  )

  // ---- F-324: the five policies must carry a membership predicate ----
  const wanted = [
    ['travel_plans', 'owners delete their own plan'],
    ['shopping_lists', 'creator can delete their shopping list'],
    ['shopping_lists', 'creator can rename their shopping list'],
    ['shopping_items', 'adder can delete their shopping item'],
    ['itinerary_items', 'creator can edit their itinerary item'],
  ]
  for (const [table, name] of wanted) {
    const { rows } = await c.query(
      `select qual, with_check from pg_policies where schemaname='public' and tablename=$1 and policyname=$2`,
      [table, name],
    )
    const body = `${rows[0]?.qual ?? ''} ${rows[0]?.with_check ?? ''}`
    check(
      `F-324: ${table} / "${name}" gates on membership`,
      rows.length === 1 && /is_(experience|list_experience)_member/.test(body),
      rows.length ? undefined : 'POLICY MISSING',
    )
  }

  // ---- F-283: the helper's revoke/grant pair ----
  const g = await c.query(
    `select has_function_privilege('anon','public.is_list_experience_member(uuid,uuid)','EXECUTE') a,
            has_function_privilege('authenticated','public.is_list_experience_member(uuid,uuid)','EXECUTE') u`,
  )
  check('F-283: anon cannot execute is_list_experience_member', g.rows[0].a === false)
  check('F-283: authenticated still can', g.rows[0].u === true)

  console.log(`\n${pass} passed`)
} finally {
  await c.end()
}
