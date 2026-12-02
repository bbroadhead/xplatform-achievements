import {authorized,json} from '../lib/security.mjs';
import {sessionValid} from './session.mjs';
import {loadCredentials,withProviderLock} from '../lib/vault.mjs';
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
 const body=JSON.parse(raw);
 if(platform==='epic'&&body.action==='cloud-import')return await withProviderLock('epic',async()=>{
 const credentials=await loadCredentials('epic');
 if(!credentials)return json({error:'not_connected'},409);
 if(credentials.expiresAt<=Date.now())return json({error:'renewal_required'},409);
 const records=[];let cursor='';const seen=new Set();
 for(let page=0;page<20;page++){
 const url=new URL('https://library-service.live.use1a.on.epicgames.com/library/api/public/items');
 url.searchParams.set('includeMetadata','true');if(cursor)url.searchParams.set('cursor',cursor);
 const response=await fetch(url,{headers:{Authorization:'Bearer '+credentials.accessToken,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(8000)});
 if(!response.ok)return json({error:'epic_library_unavailable'},502);
 const data=await response.json();if(!Array.isArray(data.records)||!data.responseMetadata)return json({error:'unexpected_library_response'},502);
 records.push(...data.records);cursor=data.responseMetadata.nextCursor;
 if(!cursor)break;if(seen.has(cursor)||page===19)return json({error:'incomplete_library'},502);seen.add(cursor);
 }
 const old=await redis(['GET',key]),previous=old?JSON.parse(old):{games:[]};
 const games=new Map(previous.games.map(g=>[g.id,g]));let recognized=0;
 for(const record of records){
 const id=record.appName, name=record.metadata?.title||record.title;
 if(typeof id!=='string'||!id||id.length>200||typeof name!=='string'||!name||name.length>500)continue;
 recognized++;if(!games.has(id))games.set(id,{id,name,platform:'Epic Games',namespace:record.namespace||null,total:null,unlocked:null,achievementCatalogPending:true});
 }
 if(records.length&&!recognized)return json({error:'library_metadata_unrecognized',records:records.length},502);
 const snapshot={games:[...games.values()],updated:new Date().toISOString(),source:'epic-cloud',records:records.length,recognized};
 await redis(['SET',key,JSON.stringify(snapshot)]);return json({imported:recognized,updated:snapshot.updated,records:records.length,total:snapshot.games.length});
 });
 if(!Array.isArray(body.games)||body.games.length>10000)return json({error:'invalid_snapshot'},400);
 const ids=new Set(),games=[];
 for(const g of body.games){
 if(!g||typeof g.id!=='string'||!g.id.trim()||g.id.length>200||typeof g.name!=='string'||!g.name.trim()||g.name.length>500||ids.has(g.id))return json({error:'invalid_game'},400);
 ids.add(g.id);games.push({id:g.id,name:g.name,platform:platform==='epic'?'Epic Games':'GOG',total:null,unlocked:null,achievementCatalogPending:true});
 }
 const snapshot={games,updated:new Date().toISOString()};await redis(['SET',key,JSON.stringify(snapshot)]);return json({imported:games.length,updated:snapshot.updated});
 }catch{return json({error:'import_unavailable'},503)}
}};
