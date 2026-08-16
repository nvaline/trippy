// SECURITY PROBE (dev only): can a client reach push-sender's body and force
// a send? Call the deployed function directly as (a) an authenticated user
// and (b) with only the publishable/anon key. Both must be refused.
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
const REF='iyajwrexifaeqqnkepvy';
const FN=`https://${REF}.functions.supabase.co/push-sender`;
const DEV_URL=`https://${REF}.supabase.co`;
const PUB='sb_publishable_rEN6iJin-cezdCfn705_8A_Z5iXShzT';
const env={}; for(const l of readFileSync('.env.audit','utf8').split(/\r?\n/)){const m=l.match(/^\s*([A-Z_0-9]+)\s*=\s*(.*?)\s*$/); if(m) env[m[1]]=m[2].replace(/^["']|["']$/g,'');}
const c=createClient(DEV_URL,PUB,{auth:{persistSession:false}});
const {data}=await c.auth.signInWithPassword({email:env.DEV_USER_1_EMAIL,password:env.DEV_USER_1_PASSWORD});
const jwt=data.session.access_token;
async function call(label, bearer){
  const r=await fetch(FN,{method:'POST',headers:{'Content-Type':'application/json','Authorization':`Bearer ${bearer}`},body:JSON.stringify({notification_id:'00000000-0000-0000-0000-000000000000'})});
  console.log(`${label}: HTTP ${r.status} — ${(await r.text()).slice(0,120)}`);
}
await call('authenticated user JWT', jwt);
await call('publishable/anon key', PUB);
await c.auth.signOut();
