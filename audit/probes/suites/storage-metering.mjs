// Counting stored bytes, and the ceiling on them (F-258, F-173).
//
// Three functions read storage.objects, which no client can read directly, so
// each is security definer and its own predicate is the entire boundary — a
// definer function never passes through an RLS policy (F-193). That makes
// "attempt it" the only way to know what they permit.
//
// Two assertions here carry more weight than the rest:
//
//   * **The counter is checked against ground truth**, not merely for being a
//     number. A function returning a plausible constant would satisfy every
//     other assertion in this file; only comparing it to the actual object
//     sizes catches that.
//   * **The ceiling is proved by hitting it, in both directions.** A cap that
//     has never rejected anything is a cap nobody has tested — and one that
//     rejects everything would pass a one-sided test while breaking uploads for
//     everyone. So the probe puts a trip over the line, asserts the insert is
//     refused with a message naming the limit, then takes it back under and
//     asserts the same insert succeeds.
//
// Run: npm run audit:e2e:storage-metering

import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const DEV_PROJECT_REF = 'iyajwrexifaeqqnkepvy';
const DEV_URL = `https://${DEV_PROJECT_REF}.supabase.co`;
const DEV_PUBLISHABLE_KEY = 'sb_publishable_rEN6iJin-cezdCfn705_8A_Z5iXShzT';

if (process.env.SUPABASE_URL && !process.env.SUPABASE_URL.includes(DEV_PROJECT_REF)) {
  console.error('refusing to run: SUPABASE_URL is not dev.');
  process.exit(1);
}

const env = {};
for (const line of readFileSync('.env.audit', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z_0-9]+)\s*=\s*(.*?)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
}

let passed = 0;
let failed = 0;
function check(name, ok, detail = '') {
  if (ok) { passed++; console.log(`PASS  ${name}${detail ? ` — ${detail}` : ''}`); }
  else { failed++; console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`); }
}

async function signIn(n) {
  const email = env[`DEV_USER_${n}_EMAIL`];
  const password = env[`DEV_USER_${n}_PASSWORD`];
  const client = createClient(DEV_URL, DEV_PUBLISHABLE_KEY, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) { console.error(`${email}: ${error.message}`); process.exit(1); }
  return { client, id: data.user.id, email };
}

const NAME = '[storage] metering and ceiling';

async function main() {
  const u1 = await signIn(1);
  const u2 = await signIn(2);
  const anon = createClient(DEV_URL, DEV_PUBLISHABLE_KEY, { auth: { persistSession: false } });
  console.log(`u1=${u1.email} u2=${u2.email}\n`);

  const { data: exp, error: expErr } = await u1.client
    .from('experiences')
    .insert({ name: NAME, created_by: u1.id, start_date: '2026-09-01', end_date: '2026-09-05' })
    .select('id').single();
  if (expErr) throw new Error(`experience: ${expErr.message}`);
  const E = exp.id;

  /**
   * Removing an object needs the service role — the delete policy requires a
   * `media` row the object may not have, and SQL deletes are refused outright
   * by storage.protect_delete(). The sweeper exists for this exact reason.
   */
  const service = env.SUPABASE_SERVICE_ROLE_DEV
    ? createClient(DEV_URL, env.SUPABASE_SERVICE_ROLE_DEV, { auth: { persistSession: false } })
    : null;
  async function removeAsService(paths) {
    if (!service || paths.length === 0) return;
    await service.storage.from('media').remove(paths);
  }

  const uploaded = [];
  async function upload(bytes, label) {
    const path = `${E}/${crypto.randomUUID()}.bin`;
    const body = new Blob([new Uint8Array(bytes)], { type: 'image/jpeg' });
    const { error } = await u1.client.storage.from('media').upload(path, body, { contentType: 'image/jpeg' });
    if (error) throw new Error(`upload ${label}: ${error.message}`);
    uploaded.push(path);
    return path;
  }

  try {
    // ---- the counter, against ground truth --------------------------------
    {
      const before = await u1.client.rpc('experience_storage_bytes', { p_experience_id: E });
      check('a member can size their own trip', !before.error, before.error?.message ?? `${before.data} bytes`);
      check('…and an empty trip is 0, not null', before.data === 0, `${before.data}`);

      const SIZE = 51_200;
      await upload(SIZE, 'first');
      const after = await u1.client.rpc('experience_storage_bytes', { p_experience_id: E });

      // The assertion that catches a plausible constant.
      check('the count moves by exactly the bytes uploaded',
        after.data - before.data === SIZE,
        `${before.data} -> ${after.data} (expected +${SIZE}, got +${after.data - before.data})`);
    }

    // ---- who may ask ------------------------------------------------------
    {
      const { error } = await u2.client.rpc('experience_storage_bytes', { p_experience_id: E });
      check('a NON-MEMBER cannot size someone else\'s trip', !!error,
        error ? `refused: ${error.message}` : 'ANSWERED IT');
    }
    {
      const { error } = await anon.rpc('experience_storage_bytes', { p_experience_id: E });
      check('an anonymous caller cannot either', !!error,
        error ? `refused: ${error.code ?? ''} ${error.message}` : 'ANSWERED IT');
    }

    // ---- the operator-only functions --------------------------------------
    //
    // 42501 specifically, not merely an error: a function that exists but
    // returns nothing would satisfy a laxer assertion while the grant was
    // wide open. F-271 shipped three deny-probes that passed vacuously on
    // exactly that confusion, and F-276 was the same shape in privileges.
    for (const fn of ['project_storage_bytes', 'experience_storage_report']) {
      const { error } = await u1.client.rpc(fn);
      check(`${fn} is refused to a signed-in user with 42501`, error?.code === '42501',
        `code=${error?.code ?? 'none'} ${error?.message ?? 'ANSWERED IT'}`);
    }
    {
      const { error } = await anon.rpc('project_storage_bytes');
      check('…and to anon', !!error, error ? `refused: ${error.code ?? ''}` : 'ANSWERED IT');
    }

    // ---- the ceiling, proved by hitting it --------------------------------
    //
    // The cap is 500 MB and this does NOT upload 500 MB. The trigger sums
    // `metadata->>'size'` — the size storage *declares* for an object — so the
    // faithful way to put a trip over the line is to declare it, which is what
    // a direct insert into storage.objects does. It is the trigger's actual
    // input, unchanged.
    //
    // A probe that moved half a gigabyte over the wire would be a probe nobody
    // ever ran, and an unrun probe proves nothing at all. This one finishes in
    // seconds and exercises the same predicate.
    //
    // It needs a database connection rather than PostgREST because
    // storage.objects is not writable by any client — which is the same reason
    // the sweeper exists (F-266).
    //
    // Note the asymmetry, found by hitting it: the row can be INSERTED from
    // SQL but not DELETED from SQL — storage.protect_delete() raises 42501,
    // "This prevents accidental data loss from orphaned objects". So the
    // cleanup goes through the service role's storage API, which is the only
    // thing that can remove an object, and is exactly what the sweeper does.
    {
      const { Client } = await import('pg');
      const db = new Client({
        host: 'aws-0-ca-central-1.pooler.supabase.com',
        port: 5432,
        user: `postgres.${DEV_PROJECT_REF}`,
        password: env.SUPABASE_DB_PASSWORD_DEV,
        database: 'postgres',
        ssl: { rejectUnauthorized: false },
      });
      await db.connect();
      const fakeName = `${E}/${crypto.randomUUID()}.bin`;
      try {
        await db.query(
          `insert into storage.objects (bucket_id, name, owner, metadata)
           values ('media', $1, $2, jsonb_build_object('size', $3::bigint, 'mimetype', 'image/jpeg'))`,
          [fakeName, u1.id, 524_288_001],
        );

        const reported = await u1.client.rpc('experience_storage_bytes', { p_experience_id: E });
        check('the counter sees the trip over its limit', reported.data > 524_288_000,
          `${reported.data} bytes`);

        const { error } = await u1.client.from('media').insert({
          experience_id: E, uploaded_by: u1.id, storage_path: `${E}/${crypto.randomUUID()}.jpg`, media_type: 'photo',
        });
        check('an insert past the cap is REFUSED', !!error,
          error ? `refused: ${error.message}` : 'ACCEPTED IT');
        check('…and the refusal names the limit, so the client can say something true',
          /500 MB/.test(error?.message ?? ''), error?.message ?? 'no message');

        // Under the cap the same insert must work — a trigger that refuses
        // everything would satisfy the assertion above and break the product.
        await removeAsService([fakeName]);
        const belowPath = await upload(1_024, 'below-cap');
        const { error: okErr } = await u1.client.from('media').insert({
          experience_id: E, uploaded_by: u1.id, storage_path: belowPath, media_type: 'photo',
        });
        check('and an insert under the cap still succeeds', !okErr,
          okErr ? `BROKE UPLOADS: ${okErr.message}` : 'accepted');
      } finally {
        await removeAsService([fakeName]);
        await db.end();
      }
    }

  } finally {
    // Storage first: deleting the experience cascades the rows, and an object
    // whose media row is gone can only be removed by the service role (F-266).
    if (uploaded.length > 0) {
      await u1.client.storage.from('media').remove(uploaded);
      await removeAsService(uploaded);
    }
    const { data: gone } = await u1.client.from('experiences').delete().eq('id', E).select('id');
    check('cleanup: probe experience removed', (gone ?? []).length === 1 || gone === null, 'deleted');
  }

  console.log(`\n${passed} passed, ${failed} failed of ${passed + failed}`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
