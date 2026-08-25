/**
 * F-311, production read-back. READ-ONLY: one select against pg_proc, no writes.
 *
 * `db:check-live`'s scope is columns, policies and indexes — a function BODY is
 * outside it, and this migration changed nothing but a body. So "the migration
 * applied" is not evidence the text is right; only reading `prosrc` back is.
 * Same reasoning as the F-277 rollout, which read grants directly because
 * check-live could not see them either.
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
assert.ok(pw, 'SUPABASE_DB_PASSWORD_PROD missing from .env.audit')

const url = readFileSync('supabase/.temp/pooler-url', 'utf8').trim()
const c = new pg.Client({
  connectionString: url.replace('@', `:${encodeURIComponent(pw)}@`),
  ssl: { rejectUnauthorized: false },
})
await c.connect()
try {
  const { rows } = await c.query(
    `select prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = 'notify_creator_of_report'`,
  )
  assert.equal(rows.length, 1, 'function missing on production')
  const src = rows[0].prosrc
  const i = src.indexOf('v_remedy :=')
  console.log('--- LIVE v_remedy on PRODUCTION ---')
  console.log(src.slice(i, i + 190))

  assert.ok(src.includes("when 'member' then 'You can remove members from the trip.'"), 'member branch missing')
  assert.ok(src.includes("else 'You can delete it, or remove members from the trip.'"), 'content branch missing')
  assert.ok(!src.includes('no organiser moderation right in this schema'), 'the denial comment survived')

  // The revoke must survive create-or-replace (F-277).
  const g = await c.query(
    `select has_function_privilege('authenticated','public.notify_creator_of_report()','EXECUTE') a,
            has_function_privilege('anon','public.notify_creator_of_report()','EXECUTE') n`,
  )
  console.log('\nEXECUTE — authenticated:', g.rows[0].a, ' anon:', g.rows[0].n, '(both must be false, F-277)')
  assert.equal(g.rows[0].a, false)
  assert.equal(g.rows[0].n, false)

  console.log('\nPASS: production carries the corrected text, and the revoke survived.')
} finally {
  await c.end()
}
