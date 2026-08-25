/**
 * F-170 verification — `migration_gap` over the wire, as `anon`.
 *
 * The whole point of this function is that `uptime.yml` can call it with the
 * publishable key and no credentials. Proving it works over a superuser psql
 * connection would prove nothing about that: the grant, the definer context and
 * PostgREST's own handling of a `text[]` argument are exactly what could be
 * wrong, and only an HTTP call as anon exercises them.
 *
 * READ-ONLY. Dev only.
 */
import { readFileSync, readdirSync } from 'node:fs'
import assert from 'node:assert/strict'

const ref = readFileSync('supabase/.temp/project-ref', 'utf8').trim()
assert.equal(ref, 'iyajwrexifaeqqnkepvy', 'NOT DEV — refusing to run')

const env = readFileSync('src/environments/environment.development.ts', 'utf8')
const key = /['"](sb_publishable_[A-Za-z0-9_-]+)['"]/.exec(env)?.[1]
assert.ok(key, 'publishable key not found in environment.development.ts')

const URL_ = `https://${ref}.supabase.co/rest/v1/rpc/migration_gap`

/** No Authorization header at all — this is the anonymous path. */
async function gap(versions) {
  const res = await fetch(URL_, {
    method: 'POST',
    headers: { apikey: key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_versions: versions }),
  })
  return { status: res.status, body: await res.text() }
}

const versions = readdirSync('supabase/migrations')
  .filter((f) => f.endsWith('.sql'))
  .map((f) => f.split('_')[0])

// The workflow's own patterns, copied verbatim from uptime.yml. The first
// version of this file approximated them with `includes('"missing":0')` and
// so passed while the workflow itself could never match — json_build_object
// emits `"missing" : 0`, with spaces. An approximation of the thing under
// test is not a test of it.
const OK_MISSING = /"missing"\s*:\s*0/
const OK_UNKNOWN = /"unknown"\s*:\s*0/
const workflowSaysOk = (body) => OK_MISSING.test(body) && OK_UNKNOWN.test(body)

let pass = 0
const check = (label, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ' — ' + detail : ''}`)
  if (ok) pass++
  else process.exitCode = 1
}

console.log(`${versions.length} migrations in this checkout\n`)

// 1. The real list: dev has just been pushed, so both counts are zero.
const exact = await gap(versions)
check('anon can call it at all (no Authorization header)', exact.status === 200, `HTTP ${exact.status}`)
check('the real list reports no gap', workflowSaysOk(exact.body), exact.body)

// 2. A version this database does not have — production-is-behind, the dangerous direction.
const behind = await gap([...versions, '29990101000000'])
check('a version it lacks is reported MISSING', /"missing"\s*:\s*1/.test(behind.body), behind.body)

// 3. A short list — the hand-applied-SQL direction.
const short = await gap(versions.slice(0, versions.length - 2))
check('versions it has but we did not name are UNKNOWN', /"unknown"\s*:\s*2/.test(short.body), short.body)

// 4. Both at once, so one cannot mask the other.
const both = await gap([...versions.slice(0, versions.length - 1), '29990101000000'])
check(
  'both directions are reported independently',
  /"missing"\s*:\s*1/.test(both.body) && /"unknown"\s*:\s*1/.test(both.body),
  both.body,
)

// 5. The cap. Anon-callable and O(n*m), so an unbounded array is a cost-DoS.
const huge = await gap(Array.from({ length: 1001 }, (_, i) => String(i)))
check('an oversized array is refused', huge.status >= 400, `HTTP ${huge.status}`)
check('and the refusal says why', huge.body.includes('too many versions'), huge.body.slice(0, 120))

// 6. The exact parsing the workflow does, against the exact response shape.
//    A green function that the workflow cannot read would be no alarm at all.
check('the workflow\'s substring test passes on the healthy response', workflowSaysOk(exact.body))
check('and fails on each unhealthy one', !workflowSaysOk(behind.body) && !workflowSaysOk(short.body))

console.log(`\n${pass} passed`)
