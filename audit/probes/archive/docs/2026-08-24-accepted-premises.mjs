// Evidence for ACCEPTED.md premise checks (dev only, read-only).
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
const q=async(l,s)=>{const r=await c.query(s);console.log(`\n=== ${l} ===`);console.table(r.rows);};

await q('unpaginated-list ceilings: worst experience per table', `
  select 'expenses' t, max(n) worst from (select count(*) n from expenses group by experience_id) x
  union all select 'itinerary_items', max(n) from (select count(*) n from itinerary_items group by experience_id) y
  union all select 'ideas', max(n) from (select count(*) n from ideas group by experience_id) z`);

await q('travel_plans DELETE policy: does it require membership?', `
  select polname, polcmd, pg_get_expr(polqual, polrelid) as using_expr
  from pg_policy where polrelid='public.travel_plans'::regclass and polcmd in ('d','w')`);

await q('objects whose delete/update policy requires current membership (F-064 set)', `
  select c.relname, p.polname, p.polcmd,
         pg_get_expr(p.polqual,p.polrelid) like '%is_%experience_member%' as has_membership
  from pg_policy p join pg_class c on c.oid=p.polrelid
  where p.polcmd in ('d') and c.relname in
    ('media','comments','ideas','idea_votes','expenses','itinerary_items','itinerary_item_attendees',
     'reactions','chat_message_reactions','travel_plans','shopping_items','shopping_lists')
  order by c.relname`);

await c.end();
