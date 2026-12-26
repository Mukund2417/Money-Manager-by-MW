// Fail closed if the target Supabase API has not picked up the migration yet.
import { readFile } from 'node:fs/promises';
const config=await readFile(new URL('../site/js/config.js',import.meta.url),'utf8');
const value=name=>config.match(new RegExp(name+"\\s*:\\s*['\"]([^'\"]+)"))?.[1];
const base=value('supabaseUrl'),apikey=value('supabaseKey');
if(!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(base)||!apikey)throw Error('Public Supabase configuration is missing.');
const result=await fetch(base+'/rest/v1/rpc/finance_schema_version',{
 method:'POST',headers:{apikey,'Content-Type':'application/json'},body:'{}',signal:AbortSignal.timeout(15000)
});
if(!result.ok||await result.json()!==2){
 throw Error(`The finance records migration is unavailable (HTTP ${result.status}). Deployment stopped.`);
}
console.log('Supabase finance schema version 2 is live.');
