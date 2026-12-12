import {json} from '../lib/security.mjs';
import {sessionValid} from './session.mjs';
async function redis(command){const r=await fetch(process.env.KV_REST_API_URL,{method:'POST',headers:{Authorization:'Bearer '+process.env.KV_REST_API_TOKEN,'Content-Type':'application/json'},body:JSON.stringify(command),redirect:'error',signal:AbortSignal.timeout(5000)});if(!r.ok)throw Error('cache');const d=await r.json();if(d.error)throw Error('cache');return d.result}
const key='xpa:owner:guide-state:v1';
function valid(k,v){return typeof k==='string'&&k.length<=500&&(k.startsWith('collection:')?(v===null||(v&&typeof v==='object'&&v.id===k.slice(11)&&typeof v.name==='string'&&v.name.length<=300&&Array.isArray(v.games)&&v.games.length<=10000&&v.games.every(g=>typeof g==='string'&&g.length<=500))):k==='xpa-guide-reader-page'?(v==='Guides'||v==='Playlist'):k.startsWith('star:')?typeof v==='boolean':k.startsWith('xpa-missable:')?(v===null||typeof v==='boolean'):k.startsWith('xpa-guide-pos:')?(Number.isFinite(v)&&v>=0)||(v&&typeof v==='object'&&v.version===2&&Number.isSafeInteger(v.offset)&&v.offset>=0&&typeof v.context==='string'&&v.context.length<=160&&Number.isFinite(v.inset)&&Math.abs(v.inset)<=1000):k==='xpa-active-guide'?(v===null||typeof v==='string'&&v.length<=200):false)}
export default {async fetch(request){
if(!sessionValid(request))return json({error:'unauthorized'},401);
try{if(request.method==='GET'){const raw=await redis(['HGETALL',key]);const entries={};for(let i=0;i<(raw||[]).length;i+=2)entries[raw[i]]=JSON.parse(raw[i+1]);return json({entries})}
if(request.method!=='POST')return json({error:'method_not_allowed'},405);
if(request.headers.get('origin')!=='https://xplatform-achievements.vercel.app')return json({error:'forbidden'},403);
const body=await request.text();if(body.length>100000)return json({error:'too_large'},413);const entries=Object.entries(JSON.parse(body).entries||{});if(entries.length>200||entries.some(([k,v])=>!valid(k,v)))return json({error:'invalid_entries'},400);
if(entries.length)await redis(['HSET',key,...entries.flatMap(([k,v])=>[k,JSON.stringify(v)])]);return json({ok:true})
}catch{return json({error:'guide_state_unavailable'},503)}
}};
