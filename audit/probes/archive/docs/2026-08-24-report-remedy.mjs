import { readFileSync } from 'node:fs';
import pg from 'pg';
const ref = readFileSync('supabase/.temp/project-ref','utf8').trim();
if (ref !== 'iyajwrexifaeqqnkepvy') { console.error('not dev'); process.exit(1); }
let pw=null;
for (const l of readFileSync('.env.audit','utf8').split('\n')) {
  const m=l.match(/^\s*([A-Z_0-9]+)\s*=\s*(.*)$/); if (m&&m[1]==='SUPABASE_DB_PASSWORD_DEV') pw=m[2].trim().replace(/^["']|["']$/g,'');
}
const url=readFileSync('supabase/.temp/pooler-url','utf8').trim();
const c=new pg.Client({connectionString:url.replace('@',`:${encodeURIComponent(pw)}@`),ssl:{rejectUnauthorized:false}});
await c.connect();
const r = await c.query(`select prosrc from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='notify_creator_of_report'`);
const src = r.rows[0].prosrc;
const i = src.indexOf('v_remedy :=');
console.log('--- LIVE v_remedy on dev ---');
console.log(src.slice(i, i + 260));
const d = await c.query(`select proname, prosrc from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='delete_comment'`);
console.log('\n--- delete_comment organiser branch present on dev? ---');
console.log(d.rows[0].prosrc.includes('is_experience_admin'));
await c.end();
