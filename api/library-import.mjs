import {authorized,json} from '../lib/security.mjs';
import {sessionValid} from './session.mjs';
const platforms=new Set(['epic','gog']);
async function redis(command){
 const r=await fetch(process.env.KV_REST_API_URL,{method:'POST',headers:{Authorization:'Bearer '+process.env.KV_REST_API_TOKEN,'Content-Type':'application/json'},body:JSON.stringify(command),redirect:'error',signal:AbortSignal.timeout(10000)});
 if(!r.ok)throw Error();const d=await r.json();if(d.error)throw Error();return d.result;
}
export default {async fetch(request){
 const bearer=authorized(request);
 if(!bearer&&!sessionValid(request))return json({error:'unauthorized'},401);
 const platform=new URL(request.url).searchParams.get('provider');
 if(!platforms.has(platform))return json({error:'invalid_provider'},400);
 const key='xpa:owner:library:'+platform;
 try{
 if(request.method==='GET'){const v=await redis(['GET',key]);return json(v?JSON.parse(v):{games:[],updated:null})}
 if(request.method!=='POST')return json({error:'method_not_allowed'},405);
 if(!bearer&&request.headers.get('origin')!=='https://xplatform-achievements.vercel.app')return json({error:'forbidden'},403);
 const raw=await request.text();if(raw.length>2000000)return json({error:'snapshot_too_large'},413);
 const body=JSON.parse(raw);if(!Array.isArray(body.games)||body.games.length>10000)return json({error:'invalid_snapshot'},400);
 const ids=new Set(),games=[];
 for(const g of body.games){
 if(!g||typeof g.id!=='string'||!g.id.trim()||g.id.length>200||typeof g.name!=='string'||!g.name.trim()||g.name.length>500||ids.has(g.id))return json({error:'invalid_game'},400);
 ids.add(g.id);games.push({id:g.id,name:g.name,platform:platform==='epic'?'Epic Games':'GOG',total:null,unlocked:null,achievementCatalogPending:true});
 }
 const snapshot={games,updated:new Date().toISOString()};await redis(['SET',key,JSON.stringify(snapshot)]);return json({imported:games.length,updated:snapshot.updated});
 }catch{return json({error:'import_unavailable'},503)}
}};
