// One-shot evidence for the 2026-08-24 docs audit: executes the falsifiable
// claims made by comments in supabase/schema.sql against the DEV project.
// Read-only. Never run against production.
import { readFileSync } from 'node:fs';
import pg from 'pg';

const DEV_REF = 'iyajwrexifaeqqnkepvy';
const ref = readFileSync('supabase/.temp/project-ref', 'utf8').trim();
if (ref !== DEV_REF) { console.error(`refusing: linked to ${ref}, not dev`); process.exit(1); }

let pw = null;
for (const line of readFileSync('.env.audit', 'utf8').split('\n')) {
  const m = line.match(/^\s*([A-Z_0-9]+)\s*=\s*(.*)$/);
  if (m && m[1] === 'SUPABASE_DB_PASSWORD_DEV') pw = m[2].trim().replace(/^["']|["']$/g, '');
}
const url = readFileSync('supabase/.temp/pooler-url', 'utf8').trim();
const conn = url.replace('@', `:${encodeURIComponent(pw)}@`);

const client = new pg.Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
await client.connect();

const q = async (label, sql) => {
  const r = await client.query(sql);
  console.log(`\n=== ${label} ===`);
  console.table(r.rows);
};

await q('A. any UPDATE policy on experiences?', `
  select polname, polcmd from pg_policy where polrelid = 'public.experiences'::regclass order by polname`);

await q('B. functions executable by anon (public schema)', `
  select p.proname, pg_get_function_identity_arguments(p.oid) as args
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname='public' and has_function_privilege('anon', p.oid, 'EXECUTE')
  order by p.proname`);

await q('C. functions executable by PUBLIC role (no revoke declared)', `
  select p.proname, pg_get_function_identity_arguments(p.oid) as args
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname='public' and has_function_privilege('public', p.oid, 'EXECUTE')
  order by p.proname`);

await q('D. profiles column SELECT grants for authenticated', `
  select a.attname,
         has_column_privilege('authenticated','public.profiles',a.attname,'SELECT') as sel,
         has_column_privilege('authenticated','public.profiles',a.attname,'UPDATE') as upd
  from pg_attribute a
  where a.attrelid='public.profiles'::regclass and a.attnum>0 and not a.attisdropped
  order by a.attnum`);

await q('E. deleted_comments / deleted_chat_messages FK delete actions', `
  select c.conname, c.confdeltype, t.relname as child, rt.relname as parent
  from pg_constraint c join pg_class t on t.oid=c.conrelid join pg_class rt on rt.oid=c.confrelid
  where c.contype='f' and t.relname in ('deleted_comments','deleted_chat_messages')`);

await q('F. does profiles still have an FK to auth.users?', `
  select count(*)::int as fks_to_auth_users
  from pg_constraint c join pg_class t on t.oid=c.conrelid join pg_class rt on rt.oid=c.confrelid
  join pg_namespace rn on rn.oid=rt.relnamespace
  where c.contype='f' and t.relname='profiles' and rn.nspname='auth'`);

await q('G. is_*_experience_member helper grants', `
  select p.proname,
         has_function_privilege('anon',p.oid,'EXECUTE') as anon,
         has_function_privilege('authenticated',p.oid,'EXECUTE') as auth_role,
         has_function_privilege('public',p.oid,'EXECUTE') as pub
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname in
    ('is_experience_member','is_experience_admin','is_list_experience_member',
     'is_idea_experience_member','is_itinerary_item_experience_member',
     'display_name_from','normalize_search_email')
  order by p.proname`);

await q('H. media / ideas / comment delete organiser branches present?', `
  select polname, pg_get_expr(polqual, polrelid) as using_expr
  from pg_policy
  where polrelid in ('public.media'::regclass,'public.ideas'::regclass) and polcmd='d'`);

await q('I. tables in supabase_realtime publication', `
  select tablename from pg_publication_tables where pubname='supabase_realtime' order by tablename`);

await q('J. update_experience source: does it write name?', `
  select position('set location' in prosrc) > 0 as writes_location,
         position('name' in prosrc) > 0 as mentions_name
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname='update_experience'`);

await q('K. expenses / expense_splits policies', `
  select c.relname, p.polname, p.polcmd
  from pg_policy p join pg_class c on c.oid=p.polrelid
  where c.relname in ('expenses','expense_splits') order by c.relname, p.polname`);

await q('L. anon/authenticated table privileges on the "policyless" tables', `
  select table_name, grantee, string_agg(privilege_type, ',' order by privilege_type) as privs
  from information_schema.role_table_grants
  where table_schema='public' and grantee in ('anon','authenticated')
    and table_name in ('deleted_comments','deleted_chat_messages','experience_member_removals',
                       'storage_sweep_runs','backup_runs','funnel_counters','push_send_runs',
                       'receipt_scans','itinerary_feed_tokens','travel_seat_claims','travel_nudges',
                       'client_reports','content_reports','device_push_tokens','user_blocks')
  group by 1,2 order by 1,2`);

await client.end();
